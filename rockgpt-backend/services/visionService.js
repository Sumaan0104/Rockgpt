// Multi-Image Vision Extraction (Structured JSON) + Parallel Web Search + Grounded Synthesis
import { runParallelWebSearches } from "./searchService.js";

const VISION_JSON_INSTRUCTION = `Analyze ALL attached image(s) carefully and return STRICT JSON ONLY matching this exact schema:
{
  "image_type": "product|plant|animal|food|landmark|document|screenshot|error|other",
  "description": "detailed objective visual description of what is visible",
  "visible_text": "all readable OCR text, numbers, labels, code, or error messages verbatim",
  "identifiers": ["specific brand, model, product code, plant/animal species, dish name, landmark name, or error code"],
  "likely_intent": "what the user likely wants to know or solve",
  "search_queries": ["2 short, specific web search queries to verify facts, specs, prices, care, recipe, or fix"],
  "has_real_person_face": false,
  "is_ambiguous": false
}
Rules:
- image_type MUST strictly be one of the 9 exact strings: product, plant, animal, food, landmark, document, screenshot, error, other (even if the image is a graphic/illustration of that item).
- Never identify or guess the name of any private/real person from their face; if a person's face is visible, set has_real_person_face to true and describe clothing/setting/objects instead.
- Always extract ALL visible text accurately in visible_text.
- Always provide 2 concise factual search_queries whenever any product, plant, animal, food, landmark, error, or concept is identifiable. Return [] ONLY for purely private portraits or abstract scenes.`;

export function collectImagesFromMessages(messages = []) {
  const images = [];
  const seen = new Set();
  for (let i = Math.max(0, messages.length - 3); i < messages.length; i++) {
    const m = messages[i];
    if (!m) continue;
    if (Array.isArray(m.content)) {
      for (const p of m.content) {
        if (p?.type === "image_url" && p?.image_url?.url && !seen.has(p.image_url.url)) {
          seen.add(p.image_url.url);
          images.push(p.image_url.url);
        }
      }
    }
    if (Array.isArray(m.attachments)) {
      for (const a of m.attachments) {
        const u = a?.dataUrl || a?.url;
        if (u && typeof u === "string" && u.startsWith("data:image/") && !seen.has(u)) {
          seen.add(u);
          images.push(u);
        }
      }
    }
  }
  return images.slice(0, 6);
}

function buildGeminiImageParts(dataUrls = []) {
  const parts = [];
  for (const url of dataUrls) {
    const match = String(url || "").match(/^data:([^;]+);base64,(.+)$/);
    if (match) {
      parts.push({ inline_data: { mime_type: match[1], data: match[2] } });
    }
  }
  return parts;
}

/**
 * Step 1: Extract structured JSON description, OCR text, identifiers & search queries from image(s).
 */
export async function analyzeImagesStructured(dataUrls = [], userQuestion = "", geminiKey = process.env.GEMINI_API_KEY) {
  if (!geminiKey || !dataUrls.length) return null;

  const imgParts = buildGeminiImageParts(dataUrls);
  if (!imgParts.length) return null;

  const promptText = userQuestion?.trim()
    ? `User's question: "${userQuestion.trim()}"\n\n${VISION_JSON_INSTRUCTION}`
    : VISION_JSON_INSTRUCTION;

  const models = ["gemini-flash-lite-latest", "gemini-flash-latest"];

  for (const modelName of models) {
    const maxAttempts = modelName === "gemini-flash-lite-latest" ? 3 : 2;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${geminiKey}`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": geminiKey,
            },
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: promptText }, ...imgParts] }],
              generationConfig: {
                temperature: 0.2,
                maxOutputTokens: 550,
                responseMimeType: "application/json",
              },
            }),
            signal: AbortSignal.timeout(15_000),
          }
        );

        if ((resp.status === 429 || resp.status === 503) && attempt + 1 < maxAttempts) {
          console.warn(`[Vision Step 1] ${modelName} hit ${resp.status}, retrying...`);
          await new Promise((r) => setTimeout(r, 2500 + attempt * 1500));
          continue;
        }
        if (!resp.ok) {
          console.warn(`[Vision Step 1] ${modelName} HTTP ${resp.status}`);
          break;
        }
        const data = await resp.json();
        let rawText = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
        rawText = rawText.replace(/^```(?:json)?\s*/i, "").replace(/```$/i, "").trim();
        if (!rawText) {
          console.warn(`[Vision Step 1] ${modelName} empty JSON text`);
          break;
        }

        const parsed = JSON.parse(rawText);
        return {
          image_type: parsed.image_type || "other",
          description: String(parsed.description || ""),
          visible_text: String(parsed.visible_text || ""),
          identifiers: Array.isArray(parsed.identifiers) ? parsed.identifiers.map(String) : [],
          likely_intent: String(parsed.likely_intent || ""),
          search_queries: Array.isArray(parsed.search_queries) ? parsed.search_queries.map(String).slice(0, 3) : [],
          has_real_person_face: Boolean(parsed.has_real_person_face),
          is_ambiguous: Boolean(parsed.is_ambiguous),
        };
      } catch (stepErr) {
        console.warn(`[Vision Step 1] ${modelName} error:`, stepErr?.message || stepErr);
        break;
      }
    }
  }

  return null;
}

/**
 * Full 3-step pipeline:
 * 1) Structured vision JSON extraction
 * 2) Parallel web search on extracted queries
 * 3) Stream final grounded multimodal synthesis with confidence level & sources
 */
export async function streamVisionWithSearch({
  messages,
  userQuestion = "",
  systemPrompt,
  fast = false,
  geminiKey = process.env.GEMINI_API_KEY,
  groqApiKey = process.env.GROQ_API_KEY,
  onStatus,
  onSources,
  onToken,
  signal,
}) {
  const images = collectImagesFromMessages(messages);
  if (!geminiKey || !images.length) return { ok: false, text: "", sources: [] };

  onStatus?.("Inspecting image...");
  const visionStartedAt = Date.now();
  const structured = await analyzeImagesStructured(images, userQuestion, geminiKey);
  const visionDurationMs = Date.now() - visionStartedAt;

  let searchResult = { ok: false, sources: [], contextText: "", durationMs: 0 };
  let queries = (structured?.search_queries || []).filter(Boolean).slice(0, 2);
  if (!queries.length && structured && !structured.has_real_person_face) {
    const fallbackQ = (
      structured.identifiers?.slice(0, 2).join(" ") ||
      structured.visible_text?.split("\n")[0] ||
      ""
    )
      .trim()
      .slice(0, 80);
    if (fallbackQ) queries = [fallbackQ];
  }

  if (queries.length > 0 && !signal?.aborted) {
    onStatus?.("Searching the web...");
    searchResult = await runParallelWebSearches(queries, { groqApiKey, timeoutMs: 8500 });
    if (searchResult.sources?.length) {
      onSources?.(searchResult.sources);
    }
  }

  // Build final multimodal Gemini contents with enriched grounded context
  const contents = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === "system") continue;
    const role = m.role === "assistant" ? "model" : "user";
    const parts = [];

    if (typeof m.content === "string" && m.content.trim()) {
      parts.push({ text: m.content });
    } else if (Array.isArray(m.content)) {
      for (const p of m.content) {
        if (p.type === "text" && p.text) parts.push({ text: p.text });
        else if (p.type === "image_url") {
          const match = (p.image_url?.url || "").match(/^data:([^;]+);base64,(.+)$/);
          if (match) parts.push({ inline_data: { mime_type: match[1], data: match[2] } });
        }
      }
    }

    if (Array.isArray(m.attachments)) {
      for (const a of m.attachments) {
        const u = a?.dataUrl || a?.url;
        if (u && typeof u === "string" && u.startsWith("data:image/")) {
          const match = u.match(/^data:([^;]+);base64,(.+)$/);
          if (match) parts.push({ inline_data: { mime_type: match[1], data: match[2] } });
        } else if (a?.text) {
          parts.push({ text: `Attachment [${a.name}]:\n${a.text}` });
        }
      }
    }

    if (parts.length) contents.push({ role, parts });
  }

  if (!contents.length) {
    contents.push({ role: "user", parts: [{ text: "Analyze the uploaded image(s)." }, ...buildGeminiImageParts(images)] });
  }

  const visionInstructionsBlock = [
    structured
      ? `STRUCTURED VISUAL INSPECTION (${visionDurationMs}ms):
- Type: ${structured.image_type}
- Description: ${structured.description}
- Visible Text (OCR): ${structured.visible_text || "None detected"}
- Identifiers: ${structured.identifiers.join(", ") || "None"}
- Likely User Intent: ${structured.likely_intent}
- Face Detected: ${structured.has_real_person_face ? "YES (STRICT RULE: Do NOT identify real people from their face; describe clothing/setting/visible details only.)" : "No"}
- Ambiguous: ${structured.is_ambiguous ? "YES (Give best guess clearly and ask ONE short clarifying question.)" : "No"}`
      : "",
    searchResult.ok && searchResult.contextText
      ? `LIVE WEB SEARCH RESULTS FOR THIS IMAGE (${searchResult.durationMs}ms):\n${searchResult.contextText}`
      : queries.length > 0 && !searchResult.ok
      ? "WEB SEARCH NOTE: Live search was unavailable — note briefly that live search couldn't run and answer using visual analysis + general knowledge."
      : "",
    `IMAGE RESPONSE REQUIREMENTS:
- ${userQuestion?.trim() ? "Answer the user's typed question FIRST." : "Provide a clear, structured identification and helpful next details."}
- Combine what is directly visible in the image(s) with the sourced facts.
- Never identify real people from their faces.
- Include a mandatory standalone line immediately after the opening identification formatted strictly as: **Confidence:** High (or Medium / Low).
- If the image is ambiguous, give your best guess and ask ONE short clarifying question.`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const fullSystemInstruction = `${systemPrompt}\n\n${visionInstructionsBlock}`;

  const modelsToTry = ["gemini-flash-lite-latest", "gemini-flash-latest"];
  let response = null;

  for (const modelName of modelsToTry) {
    if (signal?.aborted) break;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal?.aborted) break;
      try {
        const abortSignals = [AbortSignal.timeout(24_000)];
        if (signal) abortSignals.push(signal);
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:streamGenerateContent?alt=sse&key=${geminiKey}`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": geminiKey,
            },
            body: JSON.stringify({
              contents,
              system_instruction: { parts: [{ text: fullSystemInstruction }] },
              generationConfig: {
                temperature: fast ? 0.35 : 0.45,
                maxOutputTokens: fast ? 2560 : 4096,
              },
            }),
            signal: AbortSignal.any(abortSignals),
          }
        );
        if ((resp.status === 429 || resp.status === 503) && attempt === 0) {
          console.warn(`[Vision Step 3] ${modelName} hit ${resp.status}, retrying...`);
          await new Promise((r) => setTimeout(r, 2200));
          continue;
        }
        if (resp.ok && resp.body) {
          response = resp;
          break;
        }
        console.warn(`[Vision Step 3] ${modelName} HTTP ${resp.status}`);
        break;
      } catch (step3Err) {
        console.warn(`[Vision Step 3] ${modelName} error:`, step3Err?.message || step3Err);
        break;
      }
    }
    if (response?.body) break;
  }

  if (!response?.body) {
    // Fallback to Groq synthesis using the already-extracted structured visual inspection + search context
    if (groqApiKey && structured) {
      try {
        const gResp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${groqApiKey.trim()}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: "openai/gpt-oss-120b",
            messages: [
              { role: "system", content: fullSystemInstruction },
              {
                role: "user",
                content: userQuestion?.trim()
                  ? userQuestion.trim()
                  : "Identify and explain the uploaded image based on the structured visual inspection and search context.",
              },
            ],
            reasoning_format: "hidden",
            reasoning_effort: "low",
            temperature: 0.35,
            max_completion_tokens: 1800,
            stream: true,
          }),
          signal: signal ? AbortSignal.any([AbortSignal.timeout(12_000), signal]) : AbortSignal.timeout(12_000),
        });
        if (gResp.ok && gResp.body) {
          const reader = gResp.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          let fullText = "";
          while (true) {
            if (signal?.aborted) break;
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() || "";
            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed.startsWith("data:")) continue;
              const dataStr = trimmed.slice(5).trim();
              if (!dataStr || dataStr === "[DONE]") continue;
              try {
                const parsed = JSON.parse(dataStr);
                const tok = parsed.choices?.[0]?.delta?.content;
                if (tok) {
                  fullText += tok;
                  onToken?.(tok);
                }
              } catch {}
            }
          }
          if (fullText.trim()) {
            return {
              ok: true,
              text: fullText,
              sources: searchResult.sources || [],
              visionDurationMs,
              searchDurationMs: searchResult.durationMs,
            };
          }
        }
      } catch {}
    }
    return { ok: false, text: "", sources: searchResult.sources || [], visionDurationMs, searchDurationMs: searchResult.durationMs };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";

  try {
    while (true) {
      if (signal?.aborted) break;
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:") || trimmed.includes("[DONE]")) continue;
        try {
          const parsed = JSON.parse(trimmed.slice(5).trim());
          for (const pt of parsed.candidates?.[0]?.content?.parts || []) {
            if (pt.text) {
              fullText += pt.text;
              onToken?.(pt.text);
            }
          }
        } catch {}
      }
    }
  } catch (streamErr) {
    console.warn("[Vision Step 3] stream read interrupted:", streamErr?.message || streamErr);
  }

  return {
    ok: fullText.trim().length > 0,
    text: fullText,
    sources: searchResult.sources || [],
    visionDurationMs,
    searchDurationMs: searchResult.durationMs,
  };
}
