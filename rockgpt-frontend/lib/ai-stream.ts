import { generateStructuredResponse, type ModelMessage } from "./ai-knowledge";
import { getBackendUrl } from "./backend-auth";
import { buildRockGptSystemPrompt } from "./system-prompt";
import { inspectPdfAttachment, isPdfAttachment } from "./pdf";
import {
  cleanCitationMarkers,
  createCitationStripper,
  extractSourcesFromExecutedTools,
  filterAvailableModels,
  getSearchCache,
  markModelRateLimited,
  rankAndDeduplicateSources,
  resolveSearchContext,
  runParallelWebSearches,
  runSingleWebSearch,
  selectGroqModels,
  setSearchCache,
  trimHistoryWithSummary,
  type AiMode,
  type WebSource,
} from "./ai-search";

export type StreamAttachment = {
  name?: string;
  type?: string;
  size?: number;
  text?: string;
  historyText?: string;
  dataUrl?: string;
  url?: string;
  pdfInspected?: boolean;
  pdfMeta?: {
    totalPages: number;
    isLikelyScanned: boolean;
    needsMultimodal: boolean;
    nonWsChars: number;
    truncated: boolean;
    base64Data: string;
  };
};

export type { AiMode, WebSource, ModelMessage };

export function buildSystemPrompt(modeOrFast: AiMode | boolean = "fast", instructions = "", userQuery = "") {
  const mode: AiMode =
    typeof modeOrFast === "boolean" ? (modeOrFast ? "fast" : "think") : modeOrFast;
  return buildRockGptSystemPrompt({ mode, instructions, userQuery });
}

const INTERNAL_SERVICE_KEY = process.env.INTERNAL_SERVICE_KEY;
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

let cachedBackendToken: { token: string; expiresAt: number } | null = null;

async function getBackendGuestToken(backendUrl: string): Promise<string | null> {
  if (cachedBackendToken && cachedBackendToken.expiresAt > Date.now()) {
    return cachedBackendToken.token;
  }
  try {
    const res = await fetch(`${backendUrl}/api/auth/guest-session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(3500),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.guestToken) {
        cachedBackendToken = {
          token: data.guestToken,
          expiresAt: Date.now() + ((data.expiresInSeconds || 150) - 20) * 1000,
        };
        return data.guestToken;
      }
    }
  } catch {}
  return null;
}

function createThinkStripper() {
  let inThink = false;
  let pending = "";
  return {
    push(chunk: string): string {
      pending += chunk;
      let out = "";
      while (pending.length > 0) {
        if (!inThink) {
          const idx = pending.indexOf("<think>");
          if (idx === -1) {
            const partial = pending.lastIndexOf("<");
            if (partial !== -1 && pending.length - partial < 8 && "<think>".startsWith(pending.slice(partial))) {
              out += pending.slice(0, partial);
              pending = pending.slice(partial);
              break;
            }
            out += pending;
            pending = "";
          } else {
            out += pending.slice(0, idx);
            pending = pending.slice(idx + 7);
            inThink = true;
          }
        } else {
          const endIdx = pending.indexOf("</think>");
          if (endIdx === -1) {
            if (pending.length > 10) pending = pending.slice(-8);
            break;
          } else {
            pending = pending.slice(endIdx + 8);
            inThink = false;
          }
        }
      }
      return out;
    },
    flush(): string {
      if (inThink) {
        pending = "";
        return "";
      }
      const rest = pending;
      pending = "";
      return rest;
    },
  };
}

const VISION_JSON_INSTRUCTION = `Analyze ALL attached image(s) carefully and return STRICT JSON ONLY matching this exact schema:
{
  "image_type": "product|plant|animal|food|landmark|document|screenshot|error|other",
  "description": "detailed objective visual description",
  "visible_text": "all readable OCR text, labels, code, or error messages verbatim",
  "identifiers": ["brand", "model", "species", "dish", "landmark", "error code"],
  "likely_intent": "what the user likely wants to know",
  "search_queries": ["2 concise web search queries to verify details"],
  "has_real_person_face": false,
  "is_ambiguous": false
}
Rules: Never identify private/real people from faces (set has_real_person_face: true and describe clothing/setting only). Extract all visible text. Leave search_queries empty [] only for purely private/abstract photos.`;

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
    const strField = (k: string) => {
      const m = rawText.match(new RegExp(`"${k}"\\s*:\\s*"([^"\\\\]*(?:\\\\.[^"\\\\]*)*)"?`));
      return m ? m[1].replace(/\\"/g, '"').replace(/\\n/g, " ") : "";
    };
    const arrField = (k: string) => {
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

async function extractVisionStructured(allImgs: string[], userQuestion: string) {
  if (!GEMINI_API_KEY || !allImgs.length) return null;
  const imgParts: any[] = [];
  for (const dataUrl of allImgs.slice(0, 6)) {
    const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (match) imgParts.push({ inline_data: { mime_type: match[1], data: match[2] } });
  }
  if (!imgParts.length) return null;

  const promptText = userQuestion.trim()
    ? `User's question: "${userQuestion.trim()}"\n\n${VISION_JSON_INSTRUCTION}`
    : VISION_JSON_INSTRUCTION;

  for (const gemModel of filterAvailableModels(GEMINI_STEP1_MODELS)) {
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${gemModel}:generateContent?key=${GEMINI_API_KEY}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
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
        markModelRateLimited(gemModel, errBody || "try again in 15s");
        continue;
      }
      if (resp.status === 503) {
        continue;
      }
      if (!resp.ok) continue;
      const d = await resp.json();
      let raw = (d.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || "").join("").trim();
      raw = raw.replace(/^```(?:json)?\s*/i, "").replace(/```$/i, "").trim();
      if (!raw) continue;
      const parsed = parseVisionJsonResilient(raw);
      if (!parsed) continue;
      return {
        image_type: String(parsed.image_type || "other"),
        description: String(parsed.description || ""),
        visible_text: String(parsed.visible_text || ""),
        identifiers: Array.isArray(parsed.identifiers) ? parsed.identifiers.map(String) : [],
        likely_intent: String(parsed.likely_intent || ""),
        search_queries: Array.isArray(parsed.search_queries) ? parsed.search_queries.map(String).slice(0, 3) : [],
        has_real_person_face: Boolean(parsed.has_real_person_face),
        is_ambiguous: Boolean(parsed.is_ambiguous),
      };
    } catch {}
  }
  return null;
}

export async function createChatStream({
  messages,
  projectName,
  user,
  chatId,
  fast = false,
  mode,
  webSearch = false,
  instructions = "",
  image,
  attachments = [],
  onStatus,
  onSources,
  onTiming,
}: {
  messages: ModelMessage[];
  projectName?: string | null;
  user?: {
    id: string;
    email: string;
    name: string;
    backend_token?: string | null;
  } | null;
  chatId?: string;
  fast?: boolean;
  mode?: AiMode;
  webSearch?: boolean;
  instructions?: string;
  image?: string;
  attachments?: StreamAttachment[];
  onStatus?: (label: string) => void;
  onSources?: (sources: WebSource[]) => void;
  onTiming?: (info: { searchMs?: number; firstTokenMs?: number; model?: string }) => void;
}) {
  const startedAt = Date.now();
  const resolvedMode: AiMode = mode ?? (fast ? "fast" : "think");
  const isFast = resolvedMode === "fast";
  const isDeep = resolvedMode === "deep";

  const rawUserPrompt =
    [...messages].reverse().find((m) => m.role === "user")?.content || "";

  const attTexts: string[] = [];
  const pdfErrors: string[] = [];
  const multimodalPdfs: NonNullable<StreamAttachment["pdfMeta"] & { name: string; formattedText: string }>[] = [];
  let hasAnyPdf = false;

  for (const a of attachments || []) {
    if (isPdfAttachment(a)) {
      hasAnyPdf = true;
      if (a.pdfInspected && a.pdfMeta) {
        if (a.text && a.text.trim()) {
          attTexts.push(a.text);
        }
        if (a.pdfMeta.needsMultimodal && a.pdfMeta.base64Data) {
          multimodalPdfs.push({
            ...a.pdfMeta,
            name: a.name || "document.pdf",
            formattedText: a.text || "",
          });
        }
      } else {
        const res = await inspectPdfAttachment(a, rawUserPrompt);
        if (!res.ok) {
          pdfErrors.push(res.error);
        } else {
          if (res.formattedText) attTexts.push(res.formattedText);
          if (res.needsMultimodal && res.base64Data) {
            multimodalPdfs.push({
              name: res.name,
              totalPages: res.totalPages,
              isLikelyScanned: res.isLikelyScanned,
              needsMultimodal: res.needsMultimodal,
              nonWsChars: res.nonWsChars,
              truncated: res.truncated,
              base64Data: res.base64Data,
              formattedText: res.formattedText,
            });
          }
        }
      }
      continue;
    }

    if (a?.text && a.text.trim()) {
      attTexts.push(`[Attached File: ${a.name || "document"}]\n\`\`\`\n${a.text.slice(0, 24_000)}\n\`\`\``);
    }
  }

  if (pdfErrors.length > 0) {
    return (async function* yieldPdfErrors() {
      yield `**Unable to read PDF attachment:**\n${pdfErrors.map((e) => `- ${e}`).join("\n")}`;
    })();
  }

  const allImgs: string[] = [];
  if (image && image.startsWith("data:image/")) allImgs.push(image);
  for (const a of attachments || []) {
    const u = a?.dataUrl || a?.url;
    if (u && typeof u === "string" && u.startsWith("data:image/") && !allImgs.includes(u)) {
      allImgs.push(u);
    }
  }
  const hasImage = allImgs.length > 0;
  const hasMultimodalMedia = hasImage || multimodalPdfs.length > 0;

  if (hasAnyPdf && !hasImage && !multimodalPdfs.length) {
    onStatus?.("Reading PDF...");
  }

  const trimmedHistory = trimHistoryWithSummary(messages, 10, 900);
  const augmentedMessages = trimmedHistory.map((m, idx) => {
    if (idx === trimmedHistory.length - 1 && m.role === "user" && attTexts.length > 0) {
      return {
        ...m,
        content: `${m.content || "Analyze the attached file(s)."}\n\n${attTexts.join("\n\n")}`,
      };
    }
    return m;
  });

  const lastUserQuery =
    augmentedMessages.filter((m) => m.role === "user").pop()?.content || "";
  const effectiveSearchQuery = rawUserPrompt.trim() || lastUserQuery;

  const searchDecision = resolveSearchContext(effectiveSearchQuery, messages, {
    explicitWebSearch: webSearch,
    hasImages: hasMultimodalMedia || hasAnyPdf,
  });
  const searchQuery = searchDecision.searchQuery || effectiveSearchQuery;

  const systemPrompt = buildRockGptSystemPrompt({
    mode: resolvedMode,
    instructions,
    userQuery: effectiveSearchQuery,
  });

  async function* fallbackGenerator() {
    const structuredReply = generateStructuredResponse(effectiveSearchQuery, augmentedMessages, projectName);
    const parts = structuredReply.split(/(\s+)/);
    for (let i = 0; i < parts.length; i++) {
      yield parts[i];
      if (parts[i].trim()) {
        await new Promise((r) => setTimeout(r, 6));
      }
    }
  }

  // 1. MULTI-IMAGE VISION & MULTIMODAL/SCANNED PDF PATH
  if (hasMultimodalMedia && GEMINI_API_KEY) {
    try {
      if (hasImage) {
        onStatus?.(multimodalPdfs.length ? "Inspecting media & PDF..." : "Inspecting image...");
      } else {
        const anyScanned = multimodalPdfs.some((p) => p.isLikelyScanned);
        onStatus?.(anyScanned ? "Inspecting scanned PDF..." : "Inspecting PDF layout...");
      }
      const structured = hasImage ? await extractVisionStructured(allImgs, rawUserPrompt || lastUserQuery) : null;

      let searchContext = "";
      let collectedSources: WebSource[] = [];
      let queries = (structured?.search_queries || []).filter(Boolean).slice(0, 2);
      if (!queries.length && structured && !structured.has_real_person_face) {
        const fq = (
          structured.identifiers?.slice(0, 2).join(" ") ||
          structured.visible_text?.split("\n")[0] ||
          ""
        )
          .trim()
          .slice(0, 80);
        if (fq) queries = [fq];
      }
      if (queries.length > 0) {
        onStatus?.("Searching the web...");
        const s0 = Date.now();
        const searchRes = await runParallelWebSearches(queries, GROQ_API_KEY);
        onTiming?.({ searchMs: Date.now() - s0 });
        if (searchRes.ok) {
          searchContext = searchRes.contextText;
          collectedSources = searchRes.sources;
          if (collectedSources.length) onSources?.(collectedSources);
        }
      }

      const pdfGuide = multimodalPdfs.length
        ? `PDF DOCUMENT INSPECTION RULES:
- Inspect each attached PDF page carefully (${multimodalPdfs.map((p) => `"${p.name}" (${p.totalPages} pages)`).join(", ")}).
- Cite specific page numbers like [Page 1] or "Page 2" whenever referencing content.
- Rely ONLY on what is visibly legible in the PDF pages or verified text layer.
- If a scanned page, handwriting, chart, or section is blurry, faded, cut off, or unreadable, say explicitly which page/part is unclear and NEVER guess or invent values.`
        : "";

      const visionGuide = [
        structured
          ? `STRUCTURED VISUAL INSPECTION:
- Type: ${structured.image_type}
- Description: ${structured.description}
- Visible Text (OCR): ${structured.visible_text || "None"}
- Identifiers: ${structured.identifiers.join(", ") || "None"}
- Likely Intent: ${structured.likely_intent}
- Face Detected: ${structured.has_real_person_face ? "YES (NEVER identify private individuals from faces; describe clothing/objects/setting only.)" : "No"}
- Ambiguous: ${structured.is_ambiguous ? "YES (Give best guess and ask ONE short clarifying question.)" : "No"}`
          : "",
        pdfGuide,
        searchContext
          ? `LIVE WEB SEARCH RESULTS FOR THIS IMAGE:\n${searchContext}`
          : queries.length > 0
          ? "WEB SEARCH NOTE: Live search could not run — note briefly and answer from visual observation + knowledge."
          : "",
        hasImage
          ? `IMAGE RESPONSE RULES:
- ${lastUserQuery.trim() ? "Answer the user's question first." : "Provide a clear identification and helpful context."}
- Combine visible facts from ALL attached image(s) with sourced facts.
- Never identify real people from faces.
- Include a mandatory standalone line immediately after the opening identification formatted strictly as: Confidence: High (or Medium / Low).`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n");

      const fullVisionSysPrompt = `${systemPrompt}\n\n${visionGuide}`;
      const contents = augmentedMessages
        .filter((m) => m.role !== "system")
        .map((m, idx, arr) => {
          const parts: any[] = [{ text: m.content || (m.role === "user" ? "Analyze the attached files." : "...") }];
          if (idx === arr.length - 1 && m.role === "user") {
            for (const dataUrl of allImgs.slice(0, 6)) {
              const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
              if (match) parts.push({ inline_data: { mime_type: match[1], data: match[2] } });
            }
            for (const pdf of multimodalPdfs.slice(0, 3)) {
              parts.push({ inline_data: { mime_type: "application/pdf", data: pdf.base64Data } });
            }
          }
          return { role: m.role === "assistant" ? "model" : "user", parts };
        });

      for (const gemModel of filterAvailableModels(GEMINI_VISION_MODELS)) {
        let resp: Response;
        try {
          resp = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${gemModel}:streamGenerateContent?alt=sse&key=${GEMINI_API_KEY}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                contents,
                system_instruction: { parts: [{ text: fullVisionSysPrompt }] },
                generationConfig: {
                  temperature: isFast ? 0.3 : 0.4,
                  maxOutputTokens: isFast ? 2560 : isDeep ? 6144 : 4096,
                },
              }),
              signal: AbortSignal.timeout(16_000),
            }
          );
        } catch {
          continue;
        }
        if (resp.status === 429) {
          const errBody = await resp.text().catch(() => "");
          markModelRateLimited(gemModel, errBody || "try again in 15s");
          continue;
        }
        if (resp.status === 503) {
          continue;
        }
        if (resp.ok && resp.body) {
          const reader = resp.body.getReader();
          const decoder = new TextDecoder();
          return (async function* streamGemini() {
            let buffer = "";
            let streamedAny = false;
            try {
              while (true) {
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
                        if (!streamedAny) onTiming?.({ firstTokenMs: Date.now() - startedAt, model: gemModel });
                        streamedAny = true;
                        yield pt.text;
                      }
                    }
                  } catch {}
                }
              }
            } catch {}
            if (!streamedAny) {
              const scannedErr = multimodalPdfs.some((p) => p.isLikelyScanned && p.nonWsChars < 50);
              if (scannedErr) {
                yield "Visual PDF inspection returned no readable output right now. Please retry in a moment or upload crisp screenshots of the relevant pages.";
              } else {
                yield* fallbackGenerator();
              }
            }
          })();
        }
      }

      // If Gemini streaming hit rate limits after Step 1 structured extraction OR readable text PDF exists, synthesize cleanly via Groq
      const hasReadableTextFallback = !hasImage && multimodalPdfs.some((p) => !p.isLikelyScanned && p.formattedText);
      if (GROQ_API_KEY && (structured || hasReadableTextFallback)) {
        const gResp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${GROQ_API_KEY.trim()}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: "openai/gpt-oss-120b",
            messages: [
              { role: "system", content: fullVisionSysPrompt },
              {
                role: "user",
                content: lastUserQuery.trim()
                  ? lastUserQuery.trim()
                  : "Identify and explain the uploaded files based on the extracted details.",
              },
            ],
            reasoning_format: "hidden",
            reasoning_effort: "low",
            temperature: 0.35,
            max_completion_tokens: 1800,
            stream: true,
          }),
          signal: AbortSignal.timeout(12_000),
        });
        if (gResp.ok && gResp.body) {
          const reader = gResp.body.getReader();
          const decoder = new TextDecoder();
          return (async function* streamGroqVisionSynth() {
            let buffer = "";
            while (true) {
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
                  const tok = parsed.choices?.[0]?.delta?.content;
                  if (tok) yield tok;
                } catch {}
              }
            }
          })();
        }
      }
    } catch (err) {
      console.warn("[Direct Vision/PDF Stream Warning]: Trying backend:", err);
    }
  }

  // Fallback backend vision/multimodal PDF if frontend lacks GEMINI_API_KEY or hit quota
  if (hasMultimodalMedia) {
    try {
      onStatus?.(hasImage ? "Inspecting image..." : "Inspecting PDF...");
      const backendUrl = await getBackendUrl();
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...(INTERNAL_SERVICE_KEY ? { "x-service-key": INTERNAL_SERVICE_KEY } : {}),
        "x-client-session": user?.id || (chatId ? `chat_${chatId}` : "anon_session"),
        ...(user?.id ? { "x-user-id": user.id } : {}),
        ...(user?.email ? { "x-user-email": user.email } : {}),
      };
      if (user?.backend_token) {
        headers["Authorization"] = `Bearer ${user.backend_token}`;
      } else {
        const guestToken = await getBackendGuestToken(backendUrl);
        if (guestToken) {
          headers["x-guest-token"] = guestToken;
          headers["Authorization"] = `Bearer ${guestToken}`;
        }
      }

      const backendMessages = augmentedMessages.map((m, idx) => {
        if (idx === augmentedMessages.length - 1 && m.role === "user") {
          const contentParts: any[] = [{ type: "text", text: m.content || "Analyze the attached files." }];
          for (const url of allImgs.slice(0, 6)) contentParts.push({ type: "image_url", image_url: { url } });
          return {
            role: "user",
            content: contentParts,
            attachments: (attachments || []).map((a) => ({
              name: a.name,
              type: a.type,
              dataUrl: a.dataUrl,
              text: a.text,
            })),
          };
        }
        return { role: m.role, content: m.content };
      });

      const resp = await fetch(`${backendUrl}/api/chat`, {
        method: "POST",
        headers,
        body: JSON.stringify({ chatId, messages: backendMessages, fast, mode: resolvedMode, webSearch }),
        signal: AbortSignal.timeout(20_000),
      });

      if (resp.ok && resp.body) {
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        return (async function* streamVisionBackend() {
          let buffer = "";
          let streamedAny = false;
          while (true) {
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
                if (parsed.status) onStatus?.(parsed.status);
                if (parsed.sources) onSources?.(parsed.sources);
                const tok = parsed.token ?? parsed.content;
                if (tok) {
                  streamedAny = true;
                  yield tok;
                }
              } catch {}
            }
          }
          if (!streamedAny) {
            if (hasImage || multimodalPdfs.some((p) => p.isLikelyScanned && p.nonWsChars < 50)) {
              yield "I couldn't inspect that visual upload right now because the vision/OCR service is temporarily busy. Please try again in a moment.";
            } else {
              yield* fallbackGenerator();
            }
          }
        })();
      }
    } catch (err) {
      console.warn("[Backend Vision/PDF Error]:", err);
    }

    if (hasImage || multimodalPdfs.some((p) => p.isLikelyScanned && p.nonWsChars < 50)) {
      return (async function* honestVisionUnavailable() {
        const scanned = multimodalPdfs.find((p) => p.isLikelyScanned);
        yield scanned
          ? `I detected ${scanned.totalPages} page(s) in "${scanned.name}", which appears to be a scanned or image-based PDF with no selectable text layer. Visual PDF inspection is temporarily unavailable right now — please retry in a moment or upload clear screenshots of the pages.`
          : "I couldn't inspect that image right now because the vision service is temporarily rate-limited or unavailable. Please try again in a moment.";
      })();
    }
  }

  // 2. PRIMARY ENGINE: Groq Streaming + Real Built-in browser_search + 10-Min Cache + Model Routing
  if (GROQ_API_KEY) {
    if (searchDecision.useSearch && searchQuery) {
      const cached = getSearchCache(searchQuery, `chat:${resolvedMode}`);
      if (cached && cached.answer) {
        onStatus?.("Searching the web...");
        if (cached.sources?.length) onSources?.(rankAndDeduplicateSources(cached.sources));
        onTiming?.({ searchMs: 0, firstTokenMs: Date.now() - startedAt, model: "cache" });
        return (async function* streamCached() {
          const chunks = cached.answer.match(/.{1,24}/gs) || [cached.answer];
          for (const ch of chunks) yield ch;
        })();
      }
    }

    const groqModels = selectGroqModels(searchQuery, resolvedMode, searchDecision.useSearch, messages.length);
    const groqMessages = [
      { role: "system", content: systemPrompt },
      ...augmentedMessages.map((m) => ({
        role: m.role === "system" ? "system" : m.role === "assistant" ? "assistant" : "user",
        content: m.content || "Hello",
      })),
    ];

    const attemptGroq = async (
      useBrowserSearch: boolean,
      customMessages = groqMessages
    ): Promise<AsyncGenerator<string, void, unknown> | null> => {
      const baseNonSearch = Array.from(
        new Set([
          ...groqModels.filter((m) => m !== "openai/gpt-oss-safeguard-20b"),
          "qwen/qwen3.8-27b",
        ])
      );
      const candidates = useBrowserSearch
        ? groqModels.filter((m) => m.includes("gpt-oss"))
        : baseNonSearch;
      const activeList = filterAvailableModels(
        candidates.length ? candidates : ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b"]
      );
      if (useBrowserSearch) onStatus?.("Searching the web...");

      for (const model of activeList) {
        const streamCtrl = new AbortController();
        const timeoutMs = useBrowserSearch ? 9_500 : 7_000;
        const connectTimer = setTimeout(() => streamCtrl.abort(), timeoutMs);
        const totalTimer = setTimeout(() => streamCtrl.abort(), 50_000);

        try {
          const baseMsgsForModel =
            model === "openai/gpt-oss-safeguard-20b"
              ? [
                  {
                    role: "system",
                    content: `You are RockGPT, created by Suman Mansuri (Rock). Today: ${new Date().toISOString().slice(0, 10)}. Answer accurately and concisely with web search facts.`,
                  },
                  ...customMessages.slice(-2),
                ]
              : customMessages;

          // If follow-up search query was contextualized, give the search tool explicit unambiguous context on the final turn
          const msgsForModel =
            useBrowserSearch && searchQuery !== effectiveSearchQuery && baseMsgsForModel.length > 1
              ? baseMsgsForModel.map((msg, i) =>
                  i === baseMsgsForModel.length - 1 && msg.role === "user"
                    ? { ...msg, content: `${msg.content}\n\n[Resolved search topic: ${searchQuery}]` }
                    : msg
                )
              : baseMsgsForModel;

          const body: Record<string, any> = {
            model,
            messages: msgsForModel,
            temperature: useBrowserSearch ? 0.3 : isFast ? 0.35 : isDeep ? 0.45 : 0.4,
            max_completion_tokens:
              model === "openai/gpt-oss-safeguard-20b"
                ? 500
                : model === "qwen/qwen3.8-27b"
                ? 750
                : isFast
                ? 2048
                : isDeep
                ? 6144
                : 4096,
            stream: true,
          };
          if (model.includes("oss")) {
            body.reasoning_format = "hidden";
            body.reasoning_effort = useBrowserSearch ? "low" : isDeep ? "medium" : "low";
          }
          if (useBrowserSearch) {
            body.tools = [{ type: "browser_search" }];
            body.tool_choice = searchDecision.toolChoice || "auto";
          }

          const groqResp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${GROQ_API_KEY.trim()}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(body),
            signal: streamCtrl.signal,
          });
          clearTimeout(connectTimer);

          if (groqResp.status === 429) {
            const errTxt = await groqResp.text().catch(() => "");
            markModelRateLimited(model, errTxt);
            clearTimeout(totalTimer);
            continue;
          }

          if (groqResp.ok && groqResp.body) {
            const reader = groqResp.body.getReader();
            const decoder = new TextDecoder();
            const stripper = createThinkStripper();
            const citStripper = useBrowserSearch ? createCitationStripper() : null;

            return (async function* streamFromGroq(): AsyncGenerator<string, void, unknown> {
              let buffer = "";
              let streamedAny = false;
              let fullCollected = "";
              const collectedSources: WebSource[] = [];
              const seenUrls = new Set<string>();
              let firstByteTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
                if (!streamedAny) streamCtrl.abort();
              }, timeoutMs);

              try {
                while (true) {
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
                      const deltaObj = parsed.choices?.[0]?.delta;
                      if (deltaObj?.executed_tools) {
                        const extracted = rankAndDeduplicateSources(
                          extractSourcesFromExecutedTools(deltaObj.executed_tools)
                        );
                        let added = false;
                        for (const s of extracted) {
                          if (!seenUrls.has(s.url)) {
                            seenUrls.add(s.url);
                            collectedSources.push(s);
                            added = true;
                          }
                        }
                        if (added) onSources?.(rankAndDeduplicateSources(collectedSources));
                      }
                      const rawDelta = deltaObj?.content;
                      if (rawDelta) {
                        const strippedThink = stripper.push(rawDelta);
                        const clean = citStripper
                          ? citStripper.push(strippedThink)
                          : strippedThink;
                        if (clean) {
                          if (!streamedAny) {
                            if (firstByteTimer) {
                              clearTimeout(firstByteTimer);
                              firstByteTimer = null;
                            }
                            onTiming?.({ firstTokenMs: Date.now() - startedAt, model });
                          }
                          streamedAny = true;
                          fullCollected += clean;
                          yield clean;
                        }
                      }
                    } catch {}
                  }
                }

                const flushed = `${stripper.flush()}${citStripper ? citStripper.flush() : ""}`;
                if (flushed) {
                  const cleanFlush = citStripper ? cleanCitationMarkers(flushed) : flushed;
                  if (cleanFlush) {
                    streamedAny = true;
                    fullCollected += cleanFlush;
                    yield cleanFlush;
                  }
                }
              } catch {} finally {
                if (firstByteTimer) clearTimeout(firstByteTimer);
                clearTimeout(totalTimer);
              }

              if (useBrowserSearch && fullCollected.trim() && collectedSources.length > 0) {
                setSearchCache(
                  searchQuery,
                  { answer: fullCollected.trim(), sources: rankAndDeduplicateSources(collectedSources) },
                  `chat:${resolvedMode}`
                );
              }

              if (!streamedAny) {
                if (useBrowserSearch) {
                  const ext = await runSingleWebSearch(searchQuery, undefined, 5500);
                  if (ext.ok && ext.answer) {
                    if (ext.sources.length) onSources?.(rankAndDeduplicateSources(ext.sources));
                    const enrichedPrompt = buildRockGptSystemPrompt({
                      mode: resolvedMode,
                      instructions,
                      userQuery: effectiveSearchQuery,
                      searchContext: ext.answer,
                    });
                    const enrichedStream = await attemptGroq(false, [
                      { role: "system", content: enrichedPrompt },
                      ...groqMessages.slice(1),
                    ]);
                    if (enrichedStream) {
                      yield* enrichedStream;
                      return;
                    }
                  }
                  const plainRetry = await attemptGroq(false);
                  if (plainRetry) {
                    yield "*Couldn't search live right now — answering from my knowledge.*\n\n";
                    yield* plainRetry;
                    return;
                  }
                }
                yield* fallbackGenerator();
              }
            })();
          }
          clearTimeout(totalTimer);
        } catch (groqErr) {
          clearTimeout(connectTimer);
          clearTimeout(totalTimer);
          console.warn(`[Groq (${model}, search=${useBrowserSearch}) Error]:`, groqErr);
        }
      }
      return null;
    };

    const primaryStream = await attemptGroq(searchDecision.useSearch);
    if (primaryStream) return primaryStream;

    // Fallback when Groq browser_search failed or timed out
    if (searchDecision.useSearch) {
      const ext = await runSingleWebSearch(searchQuery, undefined, 5500);
      if (ext.ok && ext.answer) {
        if (ext.sources.length) onSources?.(rankAndDeduplicateSources(ext.sources));
        const enrichedPrompt = buildRockGptSystemPrompt({
          mode: resolvedMode,
          instructions,
          userQuery: effectiveSearchQuery,
          searchContext: ext.answer,
        });
        const enrichedStream = await attemptGroq(false, [
          { role: "system", content: enrichedPrompt },
          ...groqMessages.slice(1),
        ]);
        if (enrichedStream) return enrichedStream;
      }

      const plainFallback = await attemptGroq(false);
      if (plainFallback) {
        return (async function* withNotice() {
          yield "*Couldn't search live right now — answering from my knowledge.*\n\n";
          yield* plainFallback;
        })();
      }
    }
  }

  // 3. SECONDARY ENGINE: Connected Express Backend Stream (/api/chat)
  try {
    const backendUrl = await getBackendUrl();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(INTERNAL_SERVICE_KEY ? { "x-service-key": INTERNAL_SERVICE_KEY } : {}),
      "x-client-session": user?.id || (chatId ? `chat_${chatId}` : "anon_session"),
      ...(user?.id ? { "x-user-id": user.id } : {}),
      ...(user?.email ? { "x-user-email": user.email } : {}),
    };

    if (user?.backend_token) {
      headers["Authorization"] = `Bearer ${user.backend_token}`;
    } else {
      const guestToken = await getBackendGuestToken(backendUrl);
      if (guestToken) {
        headers["x-guest-token"] = guestToken;
        headers["Authorization"] = `Bearer ${guestToken}`;
      }
    }

    const resp = await fetch(`${backendUrl}/api/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        chatId,
        fast,
        mode: resolvedMode,
        webSearch,
        messages: augmentedMessages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (resp.ok && resp.body) {
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();

      return (async function* streamFromBackend() {
        let buffer = "";
        let streamedAny = false;
        while (true) {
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
              if (parsed.status) onStatus?.(parsed.status);
              if (parsed.sources) onSources?.(parsed.sources);
              const tok = parsed.token ?? parsed.content;
              if (tok) {
                streamedAny = true;
                yield tok;
              }
            } catch {}
          }
        }
        if (!streamedAny) {
          yield* fallbackGenerator();
        }
      })();
    }
  } catch (err) {
    console.warn("[Connected Backend Stream Warning]: Falling back cleanly:", err);
  }

  return fallbackGenerator();
}
