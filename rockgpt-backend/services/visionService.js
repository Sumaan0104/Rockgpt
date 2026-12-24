// Multi-Image Vision Extraction (Structured JSON) + Parallel Web Search + Grounded Synthesis
import { filterAvailableModels, markModelRateLimited } from "./aiRouter.js";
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

const GEMINI_STEP1_MODELS = [
  "gemini-3-flash-preview",
  "gemini-flash-lite-latest",
];

const GEMINI_VISION_MODELS = [
  "gemini-flash-lite-latest",
  "gemini-3-flash-preview",
  "gemini-flash-latest",
];

function parseVisionJsonResilient(rawText = "") {
  try {
    return JSON.parse(rawText);
  } catch {
    const strField = (k) => {
      const m = rawText.match(new RegExp(`"${k}"\\s*:\\s*"([^"\\\\]*(?:\\\\.[^"\\\\]*)*)"?`));
      return m ? m[1].replace(/\\"/g, '"').replace(/\\n/g, " ") : "";
    };
    const arrField = (k) => {
      const m = rawText.match(new RegExp(`"${k}"\\s*:\\s*\\[([^\\]]*)`));
      if (!m) return [];
      return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]).filter(Boolean);
    };
    const queries = arrField("search_queries");
    const desc = strField("description");
    if (!queries.length && !desc) return null;
    return {
      image_type: strField("image_type") || "other",
      description: desc,
      visible_text: strField("visible_text"),
      identifiers: arrField("identifiers"),
      likely_intent: strField("likely_intent"),
      search_queries: queries,
      has_real_person_face: /"has_real_person_face"\s*:\s*true/i.test(rawText),
      is_ambiguous: /"is_ambiguous"\s*:\s*true/i.test(rawText),
    };
  }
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

  const activeModels = filterAvailableModels(GEMINI_STEP1_MODELS);
  for (const modelName of activeModels) {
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
              maxOutputTokens: 2048,
              responseMimeType: "application/json",
            },
          }),
          signal: AbortSignal.timeout(9_500),
        }
      );

      if (resp.status === 429) {
        const errBody = await resp.text().catch(() => "");
        markModelRateLimited(modelName, errBody || "try again in 15s");
        console.warn(`[Vision Step 1] ${modelName} hit 429, rotating model...`);
        continue;
      }
      if (resp.status === 503) {
        console.warn(`[Vision Step 1] ${modelName} hit 503, rotating model...`);
        continue;
      }
      if (!resp.ok) {
        console.warn(`[Vision Step 1] ${modelName} HTTP ${resp.status}`);
        continue;
      }
      const data = await resp.json();
      let rawText = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
      rawText = rawText.replace(/^```(?:json)?\s*/i, "").replace(/```$/i, "").trim();
      if (!rawText) {
        console.warn(`[Vision Step 1] ${modelName} empty JSON text`);
        continue;
      }

      const parsed = parseVisionJsonResilient(rawText);
      if (!parsed) {
        console.warn(`[Vision Step 1] ${modelName} unparseable JSON text`);
        continue;
      }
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
  pdfAttachments = [],
  geminiKey = process.env.GEMINI_API_KEY,
  groqApiKey = process.env.GROQ_API_KEY,
  onStatus,
  onSources,
  onToken,
  signal,
}) {
  const images = collectImagesFromMessages(messages);
  const multimodalPdfs = (Array.isArray(pdfAttachments) ? pdfAttachments : []).filter(
    (p) => p && p.ok && p.base64Data && p.needsMultimodal
  );

  if (!geminiKey || (!images.length && !multimodalPdfs.length)) {
    return { ok: false, text: "", sources: [] };
  }

  const visionStartedAt = Date.now();
  let structured = null;
  let visionDurationMs = 0;

  if (images.length > 0) {
    onStatus?.(multimodalPdfs.length ? "Inspecting media & PDF..." : "Inspecting image...");
    structured = await analyzeImagesStructured(images, userQuestion, geminiKey);
    visionDurationMs = Date.now() - visionStartedAt;
  } else if (multimodalPdfs.length > 0) {
    const anyScanned = multimodalPdfs.some((p) => p.isLikelyScanned);
    onStatus?.(anyScanned ? "Inspecting scanned PDF..." : "Inspecting PDF layout...");
  }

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

  // Build final multimodal Gemini contents with images + scanned/visual PDFs
  const contents = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === "system") continue;
    const role = m.role === "assistant" ? "model" : "user";
    const parts = [];
    const isLastTurn = i === messages.length - 1;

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
        } else if (a?.text && !isLastTurn) {
          parts.push({ text: `[Prior Attachment ${a.name}]:\n${String(a.text).slice(0, 3000)}` });
        } else if (a?.text && isLastTurn && !(u && /^data:application\/pdf/i.test(u))) {
          parts.push({ text: `Attachment [${a.name}]:\n${String(a.text).slice(0, 18_000)}` });
        }
      }
    }

    if (isLastTurn && role === "user" && multimodalPdfs.length > 0) {
      for (const pdf of multimodalPdfs.slice(0, 3)) {
        parts.push({
          inline_data: { mime_type: "application/pdf", data: pdf.base64Data },
        });
        if (pdf.formattedText && pdf.nonWsChars >= 20) {
          parts.push({ text: `Extracted PDF text layer (${pdf.name}):\n${pdf.formattedText}` });
        }
      }
    }

    if (parts.length) contents.push({ role, parts });
  }

  if (!contents.length) {
    const fallbackParts = [{ text: userQuestion?.trim() || "Analyze the uploaded files carefully." }, ...buildGeminiImageParts(images)];
    for (const pdf of multimodalPdfs.slice(0, 3)) {
      fallbackParts.push({ inline_data: { mime_type: "application/pdf", data: pdf.base64Data } });
    }
    contents.push({ role: "user", parts: fallbackParts });
  }

  const pdfGuide =
    multimodalPdfs.length > 0
      ? `PDF DOCUMENT INSPECTION REQUIREMENTS:
- Inspect the attached PDF document page by page (${multimodalPdfs.map((p) => `"${p.name}" (${p.totalPages} pages)`).join(", ")}).
- Cite specific page numbers cleanly like [Page 1] or "On page 2..." wherever possible.
- Answer strictly from what is visibly legible in the PDF pages or verified text layer.
- If a scanned page, handwriting, chart, or figure is blurry, low-resolution, cut off, or illegible, state clearly which page/part cannot be read cleanly instead of guessing or fabricating values.`
      : "";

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
    pdfGuide,
    searchResult.ok && searchResult.contextText
      ? `LIVE WEB SEARCH RESULTS FOR THIS IMAGE (${searchResult.durationMs}ms):\n${searchResult.contextText}`
      : queries.length > 0 && !searchResult.ok
      ? "WEB SEARCH NOTE: Live search was unavailable — note briefly that live search couldn't run and answer using visual analysis + general knowledge."
      : "",
    images.length > 0
      ? `IMAGE RESPONSE REQUIREMENTS:
- ${userQuestion?.trim() ? "Answer the user's typed question FIRST." : "Provide a clear, structured identification and helpful next details."}
- Combine what is directly visible in the image(s) with the sourced facts.
- Never identify real people from their faces.
- Include a mandatory standalone line immediately after the opening identification formatted strictly as: **Confidence:** High (or Medium / Low).
- If the image is ambiguous, give your best guess and ask ONE short clarifying question.`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const fullSystemInstruction = `${systemPrompt}\n\n${visionInstructionsBlock}`;

  let response = null;

  for (const modelName of filterAvailableModels(GEMINI_VISION_MODELS)) {
    if (signal?.aborted) break;
    try {
      const abortSignals = [AbortSignal.timeout(16_000)];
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
              temperature: fast ? 0.3 : 0.4,
              maxOutputTokens: fast ? 2560 : 4096,
            },
          }),
          signal: AbortSignal.any(abortSignals),
        }
      );
      if (resp.status === 429) {
        const errBody = await resp.text().catch(() => "");
        markModelRateLimited(modelName, errBody || "try again in 15s");
        console.warn(`[Vision Step 3] ${modelName} hit 429, rotating model...`);
        continue;
      }
      if (resp.status === 503) {
        console.warn(`[Vision Step 3] ${modelName} hit 503, rotating model...`);
        continue;
      }
      if (resp.ok && resp.body) {
        response = resp;
        break;
      }
      console.warn(`[Vision Step 3] ${modelName} HTTP ${resp.status}`);
    } catch (step3Err) {
      console.warn(`[Vision Step 3] ${modelName} error:`, step3Err?.message || step3Err);
    }
  }

  if (!response?.body) {
    // Fallback to Groq synthesis ONLY if we have extracted visual inspection OR meaningful extracted PDF text
    const hasReadablePdfText = multimodalPdfs.some((p) => !p.isLikelyScanned && p.formattedText);
    if (groqApiKey && (structured || (hasReadablePdfText && !images.length))) {
      try {
        const pdfTextFallback = multimodalPdfs.map((p) => p.formattedText).filter(Boolean).join("\n\n");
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
                content: [
                  userQuestion?.trim() || "Analyze the uploaded files based on the extracted details.",
                  pdfTextFallback ? `\n\n${pdfTextFallback}` : "",
                ]
                  .filter(Boolean)
                  .join(""),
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

    const scannedNames = multimodalPdfs.filter((p) => p.isLikelyScanned).map((p) => `"${p.name}" (${p.totalPages}p)`);
    const honestError = scannedNames.length
      ? `I inspected ${scannedNames.join(", ")}, which appears to be a scanned or image-based PDF without a selectable text layer. Visual PDF reading is temporarily unavailable right now — please try again in a moment or upload crisp screenshots of the relevant pages.`
      : "I couldn't inspect that image right now because the vision service is temporarily rate-limited or unavailable. Please try again in a moment.";

    return {
      ok: false,
      honestError,
      text: "",
      sources: searchResult.sources || [],
      visionDurationMs,
      searchDurationMs: searchResult.durationMs,
    };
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
