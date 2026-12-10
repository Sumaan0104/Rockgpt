import { generateStructuredResponse, type ModelMessage } from "./ai-knowledge";
import { getBackendUrl } from "./backend-auth";
import { buildRockGptSystemPrompt } from "./system-prompt";
import {
  cleanCitationMarkers,
  createCitationStripper,
  extractSourcesFromExecutedTools,
  filterAvailableModels,
  getSearchCache,
  markModelRateLimited,
  runParallelWebSearches,
  runSingleWebSearch,
  selectGroqModels,
  setSearchCache,
  shouldUseWebSearch,
  trimHistoryWithSummary,
  type AiMode,
  type WebSource,
} from "./ai-search";

export type StreamAttachment = {
  name?: string;
  type?: string;
  text?: string;
  dataUrl?: string;
  url?: string;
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

  for (const gemModel of ["gemini-flash-lite-latest", "gemini-flash-latest"]) {
    const maxAttempts = gemModel === "gemini-flash-lite-latest" ? 3 : 2;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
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
                maxOutputTokens: 900,
                responseMimeType: "application/json",
              },
            }),
            signal: AbortSignal.timeout(15_000),
          }
        );
        if ((resp.status === 429 || resp.status === 503) && attempt + 1 < maxAttempts) {
          await new Promise((r) => setTimeout(r, 2500 + attempt * 1500));
          continue;
        }
        if (!resp.ok) break;
        const d = await resp.json();
        let raw = (d.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || "").join("").trim();
        raw = raw.replace(/^```(?:json)?\s*/i, "").replace(/```$/i, "").trim();
        if (!raw) break;
        const parsed = JSON.parse(raw);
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
      } catch {
        break;
      }
    }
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

  const attTexts: string[] = [];
  for (const a of attachments || []) {
    if (a?.text && a.text.trim()) {
      attTexts.push(`[Attached File: ${a.name || "document"}]\n\`\`\`\n${a.text.slice(0, 24_000)}\n\`\`\``);
    }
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

  const searchDecision = shouldUseWebSearch(lastUserQuery, {
    explicitWebSearch: webSearch,
    hasImages: hasImage,
  });

  const systemPrompt = buildRockGptSystemPrompt({
    mode: resolvedMode,
    instructions,
    userQuery: lastUserQuery,
  });

  async function* fallbackGenerator() {
    const structuredReply = generateStructuredResponse(lastUserQuery, augmentedMessages, projectName);
    const parts = structuredReply.split(/(\s+)/);
    for (let i = 0; i < parts.length; i++) {
      yield parts[i];
      if (parts[i].trim()) {
        await new Promise((r) => setTimeout(r, 6));
      }
    }
  }

  // 1. MULTI-IMAGE VISION + PARALLEL WEB SEARCH PATH
  if (hasImage && GEMINI_API_KEY) {
    try {
      onStatus?.("Inspecting image...");
      const structured = await extractVisionStructured(allImgs, lastUserQuery);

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
        searchContext
          ? `LIVE WEB SEARCH RESULTS FOR THIS IMAGE:\n${searchContext}`
          : queries.length > 0
          ? "WEB SEARCH NOTE: Live search could not run — note briefly and answer from visual observation + knowledge."
          : "",
        `IMAGE RESPONSE RULES:
- ${lastUserQuery.trim() ? "Answer the user's question first." : "Provide a clear identification and helpful context."}
- Combine visible facts from ALL attached image(s) with sourced facts.
- Never identify real people from faces.
- Include a mandatory standalone line immediately after the opening identification formatted strictly as: Confidence: High (or Medium / Low).`,
      ]
        .filter(Boolean)
        .join("\n\n");

      const fullVisionSysPrompt = `${systemPrompt}\n\n${visionGuide}`;
      const contents = augmentedMessages
        .filter((m) => m.role !== "system")
        .map((m, idx, arr) => {
          const parts: any[] = [{ text: m.content || (m.role === "user" ? "Analyze the attached image(s)." : "...") }];
          if (idx === arr.length - 1 && m.role === "user") {
            for (const dataUrl of allImgs.slice(0, 6)) {
              const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
              if (match) parts.push({ inline_data: { mime_type: match[1], data: match[2] } });
            }
          }
          return { role: m.role === "assistant" ? "model" : "user", parts };
        });

      for (const gemModel of ["gemini-flash-lite-latest", "gemini-flash-latest"]) {
        for (let attempt = 0; attempt < 2; attempt++) {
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
                    temperature: isFast ? 0.35 : 0.45,
                    maxOutputTokens: isFast ? 2560 : isDeep ? 6144 : 4096,
                  },
                }),
                signal: AbortSignal.timeout(24_000),
              }
            );
          } catch {
            break;
          }
          if ((resp.status === 429 || resp.status === 503) && attempt === 0) {
            await new Promise((r) => setTimeout(r, 2200));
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
              if (!streamedAny) yield* fallbackGenerator();
            })();
          }
          break;
        }
      }

      // If Gemini streaming hit rate limits after Step 1 structured extraction succeeded, synthesize via Groq cleanly
      if (GROQ_API_KEY && structured) {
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
                  : "Identify and explain the uploaded image based on the structured visual inspection and search context.",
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
      console.warn("[Direct Vision Stream Warning]: Trying backend:", err);
    }
  }

  // Fallback backend vision if frontend lacks GEMINI_API_KEY
  if (hasImage) {
    try {
      onStatus?.("Inspecting image...");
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
          const contentParts: any[] = [{ type: "text", text: m.content || "Describe and analyze this image." }];
          for (const url of allImgs.slice(0, 6)) contentParts.push({ type: "image_url", image_url: { url } });
          return { role: "user", content: contentParts };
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
          if (!streamedAny) yield* fallbackGenerator();
        })();
      }
    } catch (err) {
      console.warn("[Backend Vision Error]:", err);
    }
  }

  // 2. PRIMARY ENGINE: Groq Streaming + Real Built-in browser_search + 10-Min Cache + Model Routing
  if (GROQ_API_KEY) {
    if (searchDecision.useSearch && lastUserQuery) {
      const cached = getSearchCache(lastUserQuery, `chat:${resolvedMode}`);
      if (cached && cached.answer) {
        onStatus?.("Searching the web...");
        if (cached.sources?.length) onSources?.(cached.sources);
        onTiming?.({ searchMs: 0, firstTokenMs: Date.now() - startedAt, model: "cache" });
        return (async function* streamCached() {
          const chunks = cached.answer.match(/.{1,24}/gs) || [cached.answer];
          for (const ch of chunks) yield ch;
        })();
      }
    }

    const groqModels = selectGroqModels(lastUserQuery, resolvedMode, searchDecision.useSearch, messages.length);
    const groqMessages = [
      { role: "system", content: systemPrompt },
      ...augmentedMessages.map((m) => ({
        role: m.role === "system" ? "system" : m.role === "assistant" ? "assistant" : "user",
        content: m.content || "Hello",
      })),
    ];

    const attemptGroq = async (useBrowserSearch: boolean, customMessages = groqMessages) => {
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
        const timeoutMs = useBrowserSearch ? 11_500 : 8_000;
        const connectTimer = setTimeout(() => streamCtrl.abort(), timeoutMs);
        const totalTimer = setTimeout(() => streamCtrl.abort(), 50_000);

        try {
          const msgsForModel =
            model === "openai/gpt-oss-safeguard-20b"
              ? [
                  {
                    role: "system",
                    content: `You are RockGPT, created by Suman Mansuri (Rock). Today: ${new Date().toISOString().slice(0, 10)}. Answer accurately and concisely with web search facts.`,
                  },
                  ...customMessages.slice(-2),
                ]
              : customMessages;
          const body: Record<string, any> = {
            model,
            messages: msgsForModel,
            temperature: useBrowserSearch ? 0.35 : isFast ? 0.35 : isDeep ? 0.45 : 0.4,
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

            return (async function* streamFromGroq() {
              let buffer = "";
              let streamedAny = false;
              let fullCollected = "";
              const collectedSources: WebSource[] = [];
              const seenUrls = new Set<string>();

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
                        const extracted = extractSourcesFromExecutedTools(deltaObj.executed_tools);
                        let added = false;
                        for (const s of extracted) {
                          if (!seenUrls.has(s.url)) {
                            seenUrls.add(s.url);
                            collectedSources.push(s);
                            added = true;
                          }
                        }
                        if (added) onSources?.(collectedSources.slice(0, 8));
                      }
                      const rawDelta = deltaObj?.content;
                      if (rawDelta) {
                        const strippedThink = stripper.push(rawDelta);
                        const clean = citStripper
                          ? citStripper.push(strippedThink)
                          : strippedThink;
                        if (clean) {
                          if (!streamedAny) onTiming?.({ firstTokenMs: Date.now() - startedAt, model });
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
              } finally {
                clearTimeout(totalTimer);
              }

              if (useBrowserSearch && fullCollected.trim()) {
                setSearchCache(
                  lastUserQuery,
                  { answer: fullCollected.trim(), sources: collectedSources.slice(0, 8) },
                  `chat:${resolvedMode}`
                );
              }
              if (!streamedAny) {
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
      const ext = await runSingleWebSearch(lastUserQuery, undefined, 5500);
      if (ext.ok && ext.answer) {
        if (ext.sources.length) onSources?.(ext.sources);
        const enrichedPrompt = buildRockGptSystemPrompt({
          mode: resolvedMode,
          instructions,
          userQuery: lastUserQuery,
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
