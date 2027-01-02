import express from "express";
import https from "https";
import OpenAI from "openai";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import Chat from "../models/Chat.js";
import Message from "../models/Message.js";
import User from "../models/User.js";
import RequestMetric from "../models/RequestMetric.js";
import { authMiddleware, isServiceKeyValid } from "../middleware/auth.js";
import { getRuntimeConfig } from "../admin/runtimeConfig.js";
import { estimateCostUsd } from "../admin/config.js";
import { chatRateLimiter, dailyUsageLimit } from "../middleware/limit.js";
import {
  buildSystemPrompt,
  hasPersonalOrSecurityConcern,
  SECURITY_CONCERN_REFUSAL,
} from "../prompts/systemPrompt.js";
import {
  cleanCitationMarkers,
  createCitationStripper,
  extractSourcesFromExecutedTools,
  filterAvailableModels,
  markModelRateLimited,
  resolveSearchContext,
  selectGroqModels,
  trimHistoryWithSummary,
} from "../services/aiRouter.js";
import {
  getCachedSearch,
  rankAndDeduplicateSources,
  runSingleWebSearch,
  setCachedSearch,
} from "../services/searchService.js";
import { inspectPdfAttachment, isPdfAttachment } from "../services/pdfService.js";
import { streamVisionWithSearch } from "../services/visionService.js";

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET;

const keepAliveAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 64,
  keepAliveMsecs: 30000,
});

const groq = new OpenAI({
  apiKey: process.env.GROQ_API_KEY,
  baseURL: "https://api.groq.com/openai/v1",
  maxRetries: 0,
  timeout: 12000,
  httpAgent: keepAliveAgent,
});

const ACTIVE_GEMINI_KEY = process.env.GEMINI_API_KEY;

async function streamGeminiChat(messages, systemPrompt, fast, res, externalSignal = null, onToken = null) {
  if (!ACTIVE_GEMINI_KEY) return false;

  const contents = [];
  for (const m of messages) {
    if (m.role === "system") continue;
    const role = m.role === "assistant" ? "model" : "user";
    const parts = [];

    if (typeof m.content === "string" && m.content.trim()) {
      parts.push({ text: m.content });
    } else if (Array.isArray(m.content)) {
      for (const p of m.content) {
        if (p.type === "text" && p.text) parts.push({ text: p.text });
        else if (p.type === "image_url") {
          const url = p.image_url?.url || "";
          const match = url.match(/^data:([^;]+);base64,(.+)$/);
          if (match) parts.push({ inline_data: { mime_type: match[1], data: match[2] } });
        }
      }
    }

    if (m.attachments && Array.isArray(m.attachments)) {
      for (const a of m.attachments) {
        if (a.dataUrl) {
          const match = a.dataUrl.match(/^data:([^;]+);base64,(.+)$/);
          if (match) parts.push({ inline_data: { mime_type: match[1], data: match[2] } });
        } else if (a.text) {
          parts.push({ text: `Attachment [${a.name}]:\n${a.text}` });
        }
      }
    }

    if (parts.length) contents.push({ role, parts });
  }

  if (!contents.length) {
    contents.push({ role: "user", parts: [{ text: "Hello" }] });
  }

  const payload = {
    contents,
    system_instruction: { parts: [{ text: systemPrompt }] },
    generationConfig: {
      temperature: fast ? 0.35 : 0.45,
      maxOutputTokens: fast ? 2560 : 6144,
    },
  };

  const modelsToTry = ["gemini-flash-lite-latest", "gemini-3-flash-preview", "gemini-flash-latest"];
  let response = null;

  for (const modelName of modelsToTry) {
    if (externalSignal?.aborted) break;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (externalSignal?.aborted) break;
      try {
        const abortSignals = [AbortSignal.timeout(22_000)];
        if (externalSignal) abortSignals.push(externalSignal);
        const combinedSignal = AbortSignal.any(abortSignals);

        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:streamGenerateContent?alt=sse&key=${ACTIVE_GEMINI_KEY}`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": ACTIVE_GEMINI_KEY,
            },
            body: JSON.stringify(payload),
            signal: combinedSignal,
          }
        );
        if ((resp.status === 429 || resp.status === 503) && attempt === 0) {
          await new Promise((r) => setTimeout(r, 2000));
          continue;
        }
        if (resp.ok) {
          response = resp;
          break;
        }
        break;
      } catch {
        break;
      }
    }
    if (response) break;
  }

  if (!response) return false;

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let tokensStreamed = 0;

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
        const parts = parsed.candidates?.[0]?.content?.parts || [];
        for (const pt of parts) {
          if (pt.text) {
            tokensStreamed++;
            onToken?.(pt.text);
            res.write(`data: ${JSON.stringify({ token: pt.text })}\n\n`);
          }
        }
      } catch {}
    }
  }

  return tokensStreamed > 0;
}

// ═══ POST /api/chat — Real SSE Stream with Web Search & Vision ═══
router.post("/", authMiddleware, chatRateLimiter, dailyUsageLimit, async (req, res) => {
  const reqStartedAt = Date.now();
  let authDoneAt = reqStartedAt;
  let dbSetupMs = 0;
  let searchMs = 0;
  let firstTokenAt = 0;

  let isClosed = false;
  const clientAbortController = new AbortController();
  req.on("close", () => {
    isClosed = true;
    clientAbortController.abort();
  });

  try {
    const { chatId, messages, fast, mode, webSearch, instructions } = req.body;
    if (!messages || !Array.isArray(messages) || !messages.length || messages.length > 60) {
      return res.status(400).json({ error: "messages array (1-60 entries) is required." });
    }

    const runtimeCfg = await getRuntimeConfig();
    if (runtimeCfg?.maintenanceMode) {
      return res.status(503).json({
        error: runtimeCfg.maintenanceMessage || "RockGPT is currently in maintenance mode.",
        maintenanceMode: true,
      });
    }

    const activeGroqClient =
      runtimeCfg?.groqApiKeyOverride && runtimeCfg.groqApiKeyOverride !== process.env.GROQ_API_KEY
        ? new OpenAI({
            apiKey: runtimeCfg.groqApiKeyOverride,
            baseURL: "https://api.groq.com/openai/v1",
            maxRetries: 0,
            timeout: 12000,
            httpAgent: keepAliveAgent,
          })
        : groq;
    const effectiveGeminiKey = runtimeCfg?.geminiApiKeyOverride || ACTIVE_GEMINI_KEY;

    // Backend enforcement: Authentication & Guest access check
    if (!req.user && !req.isService) {
      const serviceKey = req.headers["x-service-key"] || req.headers["x-internal-service"];
      if (serviceKey && isServiceKeyValid(serviceKey)) {
        req.isService = true;
        req.user = {
          _id: "service_user",
          email: "service@rockgpt.ai",
          name: "RockGPT User",
          plan: "pro",
        };
      }
    }

    if (!req.user && !req.isService) {
      const guestToken =
        req.headers["x-guest-token"] ||
        (req.headers.authorization && req.headers.authorization.startsWith("Bearer guest_")
          ? req.headers.authorization.slice(7)
          : null) ||
        (req.headers.authorization && req.headers.authorization.startsWith("Bearer ")
          ? req.headers.authorization.slice(7)
          : null) ||
        req.body?.guestToken;

      if (!guestToken) {
        return res.status(403).json({
          error: "Your guest access has ended. Log in or create an account to continue chatting with ROCKGPT.",
          guestExpired: true,
        });
      }

      try {
        const decoded = jwt.verify(guestToken, JWT_SECRET, { algorithms: ["HS256"] });
        if (decoded && (decoded.isGuest || decoded.id || decoded.email)) {
          if (!decoded.isGuest && (decoded.id || decoded.email)) {
            req.user = {
              _id: decoded.id || "verified_user",
              email: decoded.email || "user@rockgpt.ai",
              name: decoded.name || "User",
              plan: decoded.plan || "pro",
            };
          }
        } else {
          return res.status(403).json({
            error: "Your guest access has ended. Log in or create an account to continue chatting with ROCKGPT.",
            guestExpired: true,
          });
        }
      } catch {
        return res.status(403).json({
          error: "Your guest access has ended. Log in or create an account to continue chatting with ROCKGPT.",
          guestExpired: true,
        });
      }
    }

    authDoneAt = Date.now();
    const resolvedMode = ["fast", "think", "deep"].includes(mode) ? mode : fast ? "fast" : "think";
    let userCustomInstructions = typeof instructions === "string" ? instructions.trim() : "";
    let effectiveFast = resolvedMode === "fast";

    // Apply settings already attached by authMiddleware without waiting on a duplicate User.findById roundtrip
    if (req.user?.settings) {
      if (!userCustomInstructions && req.user.settings.instructions) {
        userCustomInstructions = String(req.user.settings.instructions).trim();
      }
      if (!mode && typeof req.user.settings.fast === "boolean") {
        effectiveFast = req.user.settings.fast;
      }
    }

    // Parallel DB work: inspect any PDF attachments + resolve/create chat concurrently
    const dbStart = Date.now();
    const trimmedInput = trimHistoryWithSummary(messages, { maxRecent: 10 });
    const lastMessage = trimmedInput[trimmedInput.length - 1];

    const lastUserTextPre =
      typeof lastMessage?.content === "string"
        ? lastMessage.content
        : Array.isArray(lastMessage?.content)
        ? lastMessage.content
            .filter((p) => p?.type === "text" && p?.text)
            .map((p) => p.text)
            .join("\n")
        : "";

    const pdfResults = [];
    const pdfErrors = [];
    if (lastMessage && Array.isArray(lastMessage.attachments)) {
      const pdfIndices = [];
      for (let idx = 0; idx < lastMessage.attachments.length; idx++) {
        if (isPdfAttachment(lastMessage.attachments[idx])) pdfIndices.push(idx);
      }
      if (pdfIndices.length > 0) {
        const inspected = await Promise.all(
          pdfIndices.map((idx) => inspectPdfAttachment(lastMessage.attachments[idx], lastUserTextPre))
        );
        for (let k = 0; k < pdfIndices.length; k++) {
          const origIdx = pdfIndices[k];
          const resPdf = inspected[k];
          if (!resPdf.ok) {
            pdfErrors.push(resPdf.error);
          } else {
            pdfResults.push(resPdf);
            lastMessage.attachments[origIdx] = {
              ...lastMessage.attachments[origIdx],
              text: resPdf.formattedText,
              historyText: resPdf.historyExcerpt,
              size: resPdf.byteSize,
              pdfMeta: {
                totalPages: resPdf.totalPages,
                isLikelyScanned: resPdf.isLikelyScanned,
                needsMultimodal: resPdf.needsMultimodal,
              },
            };
          }
        }
      }
    }

    const userObjectId =
      req.user && mongoose.Types.ObjectId.isValid(req.user._id)
        ? new mongoose.Types.ObjectId(req.user._id)
        : null;
    const validHintChatId =
      userObjectId && chatId && mongoose.Types.ObjectId.isValid(chatId) ? String(chatId) : null;
    if (validHintChatId) {
      res.setHeader("X-Chat-Id", validHintChatId);
    }

    let targetChat = null;
    let emittedChatId = false;

    const chatLookupPromise = userObjectId
      ? (async () => {
          if (validHintChatId) {
            const objId = new mongoose.Types.ObjectId(validHintChatId);
            const found = await Chat.findOne({ _id: objId, userId: userObjectId, deletedAt: null });
            if (found) return found;
          }
          if (lastMessage) {
            const titleText = (typeof lastMessage.content === "string" ? lastMessage.content : "New Conversation")
              .slice(0, 60)
              .trim();
            const now = new Date();
            return await Chat.create({
              userId: userObjectId,
              title: titleText || "New Chat",
              pinned: false,
              deletedAt: null,
              lastMessageAt: now,
              createdAt: now,
              updatedAt: now,
            });
          }
          return null;
        })().catch((e) => {
          console.warn("Parallel chat lookup warning:", e.message);
          return null;
        })
      : Promise.resolve(null);

    const userSavePromise =
      userObjectId && lastMessage && lastMessage.role === "user"
        ? chatLookupPromise
            .then(async (resolvedChat) => {
              if (!resolvedChat) return null;
              const saveNow = new Date();
              await Promise.all([
                Message.create({
                  chatId: resolvedChat._id,
                  conversationId: resolvedChat._id,
                  userId: userObjectId,
                  role: "user",
                  content: typeof lastMessage.content === "string" ? lastMessage.content : "",
                  attachments: (lastMessage.attachments || []).map((a) => {
                    const isPdf = isPdfAttachment(a);
                    const rawUrl = String(a.url || a.dataUrl || "");
                    return {
                      name: a.name || "",
                      type: a.type || "",
                      url: isPdf && rawUrl.startsWith("data:") ? "" : rawUrl,
                      text: a.historyText || (a.text ? String(a.text).slice(0, 8000) : ""),
                      size: Number(a.size) || 0,
                    };
                  }),
                  status: "complete",
                  createdAt: saveNow,
                }),
                Chat.updateOne({ _id: resolvedChat._id }, { $set: { lastMessageAt: saveNow, updatedAt: saveNow } }).catch(
                  () => {}
                ),
              ]);
              return resolvedChat;
            })
            .catch((e) => {
              console.warn("Async user msg save warning:", e.message);
              return null;
            })
        : chatLookupPromise;

    dbSetupMs = Date.now() - dbStart;

    // Set immediate SSE headers without stalling on MongoDB roundtrips
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    if (validHintChatId && !isClosed) {
      emittedChatId = true;
      res.write(`data: ${JSON.stringify({ chatId: validHintChatId })}\n\n`);
    }

    const lastUserText =
      typeof lastMessage?.content === "string"
        ? lastMessage.content
        : Array.isArray(lastMessage?.content)
        ? lastMessage.content
            .filter((p) => p?.type === "text" && p?.text)
            .map((p) => p.text)
            .join("\n")
        : "";

    let fullAssistantResponse = "";
    let collectedSources = [];

    if (pdfErrors.length > 0) {
      const errText = `**Unable to read PDF attachment:**\n${pdfErrors.map((e) => `- ${e}`).join("\n")}`;
      res.write(`data: ${JSON.stringify({ token: errText })}\n\n`);
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
      return;
    }

    if (hasPersonalOrSecurityConcern(lastUserText)) {
      fullAssistantResponse = SECURITY_CONCERN_REFUSAL;
      res.write(`data: ${JSON.stringify({ token: SECURITY_CONCERN_REFUSAL })}\n\n`);
      targetChat = await chatLookupPromise;
      if (targetChat && !emittedChatId && !isClosed) {
        emittedChatId = true;
        res.write(`data: ${JSON.stringify({ chatId: targetChat._id.toString() })}\n\n`);
      }
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
      return;
    }

    const hasImages = trimmedInput.some(
      (m) =>
        (m.attachments &&
          m.attachments.some((a) => {
            const u = a.dataUrl || a.url || "";
            return typeof u === "string" && u.startsWith("data:image/");
          })) ||
        (Array.isArray(m.content) && m.content.some((c) => c.type === "image_url"))
    );
    const hasMultimodalPdf = pdfResults.some((p) => p.ok && p.needsMultimodal && p.base64Data);
    const hasTextPdf = pdfResults.some((p) => p.ok);
    const hasMedia = hasImages || hasMultimodalPdf;

    const hasAttachmentText = /\[(?:PDF Document|Attached File|Prior Attachment)/i.test(lastUserText);
    const searchDecision = runtimeCfg?.features?.webSearch === false
      ? { useSearch: false, reason: "admin_disabled", searchQuery: lastUserText }
      : resolveSearchContext(lastUserText, trimmedInput, {
          explicitWebSearch: Boolean(webSearch),
          hasImages: hasMedia || hasTextPdf || hasAttachmentText,
        });
    const searchQuery = searchDecision.searchQuery || lastUserText;

    let systemPrompt = buildSystemPrompt({
      fast: effectiveFast,
      mode: resolvedMode,
      userQuery: lastUserText,
      instructions: userCustomInstructions,
      useWebSearch: searchDecision.useSearch,
      hasMedia,
      adminOverride: runtimeCfg?.systemPromptOverride || "",
    });

    let isAiSuccess = false;
    let handledByVision = false;
    let usedProvider = "groq";
    let usedModel = runtimeCfg?.model || "openai/gpt-oss-20b";
    let trackedTokensIn = 0;
    let trackedTokensOut = 0;
    let trackedErrorCode = "";

    const emitToken = (tok) => {
      if (!tok || isClosed) return;
      if (!firstTokenAt) firstTokenAt = Date.now();
      fullAssistantResponse += tok;
      res.write(`data: ${JSON.stringify({ token: tok })}\n\n`);
    };

    const emitStatus = (label) => {
      if (!label || isClosed) return;
      res.write(`data: ${JSON.stringify({ status: label })}\n\n`);
    };

    const emitSources = (srcs) => {
      if (!Array.isArray(srcs) || !srcs.length || isClosed) return;
      const seen = new Set(collectedSources.map((s) => s.url));
      const added = srcs.filter((s) => s?.url && !seen.has(s.url));
      if (!added.length) return;
      collectedSources = [...collectedSources, ...added].slice(0, 8);
      res.write(`data: ${JSON.stringify({ sources: collectedSources })}\n\n`);
    };

    // 1. MULTI-IMAGE VISION & MULTIMODAL/SCANNED PDF PATH
    let visionHonestError = "";
    const visionEnabled =
      (!hasImages || runtimeCfg?.features?.vision !== false) &&
      (!hasMultimodalPdf || runtimeCfg?.features?.pdf !== false);
    if (hasMedia && effectiveGeminiKey && visionEnabled) {
      usedProvider = "gemini";
      usedModel = "gemini-2.5-flash";
      const visionRes = await streamVisionWithSearch({
        messages: trimmedInput,
        userQuestion: lastUserText,
        systemPrompt,
        fast: effectiveFast,
        pdfAttachments: pdfResults,
        geminiKey: effectiveGeminiKey,
        groqApiKey: runtimeCfg?.groqApiKeyOverride || process.env.GROQ_API_KEY,
        onStatus: emitStatus,
        onSources: emitSources,
        onToken: emitToken,
        signal: clientAbortController.signal,
      });
      if (visionRes.searchDurationMs) searchMs += visionRes.searchDurationMs;
      if (visionRes.honestError) visionHonestError = visionRes.honestError;
      if (visionRes.ok) {
        handledByVision = true;
        isAiSuccess = true;
      }
    }

    // If a scanned PDF or image-only request failed visual inspection cleanly, do NOT fabricate an answer in Groq
    if (!handledByVision && (hasImages || pdfResults.some((p) => p.isLikelyScanned && p.nonWsChars < 50))) {
      const honestFallback =
        visionHonestError ||
        (hasImages
          ? "I couldn't inspect the uploaded image right now because the vision service is temporarily unavailable. Please try again in a moment."
          : "I couldn't inspect that scanned PDF right now because visual OCR is temporarily unavailable. Please try again in a moment or upload crisp page screenshots.");
      emitToken(honestFallback);
      handledByVision = true;
      isAiSuccess = true;
    }

    // 2. TEXT + PDF TEXT + REAL WEB SEARCH / GROQ STREAMING ENGINE
    if (!handledByVision) {
      if (hasTextPdf && !searchDecision.useSearch) {
        emitStatus("Reading PDF...");
      }
      // Check 10-minute cache first when web search is active
      if (searchDecision.useSearch && searchQuery) {
        const cached = getCachedSearch(searchQuery, `chat:${resolvedMode}`);
        if (cached && cached.answer) {
          emitStatus("Searching the web...");
          if (cached.sources?.length) emitSources(rankAndDeduplicateSources(cached.sources));
          const chunks = cached.answer.match(/.{1,24}/gs) || [cached.answer];
          for (const chunk of chunks) {
            if (isClosed) break;
            emitToken(chunk);
          }
          isAiSuccess = true;
        }
      }

      if (!isAiSuccess) {
        const adminConfiguredMax =
          typeof runtimeCfg?.maxTokens === "number" ? runtimeCfg.maxTokens : null;
        const adminConfiguredTemp =
          typeof runtimeCfg?.temperature === "number" ? runtimeCfg.temperature : null;

        let groqModels = selectGroqModels({
          query: searchQuery,
          messages: trimmedInput,
          mode: resolvedMode,
          useWebSearch: searchDecision.useSearch,
        });
        if (runtimeCfg?.model && resolvedMode === "fast") {
          groqModels = [runtimeCfg.model, ...groqModels.filter((m) => m !== runtimeCfg.model)];
        }

        const groqMessages = [
          { role: "system", content: systemPrompt },
          ...trimmedInput.map((m, idx) => {
            if (m.role === "system") return { role: "system", content: String(m.content || "") };
            const isLastMsgItem = idx === trimmedInput.length - 1;
            let text = "";
            if (typeof m.content === "string") text = m.content;
            else if (Array.isArray(m.content)) {
              text = m.content
                .filter((p) => p.type === "text" && p.text)
                .map((p) => p.text)
                .join("\n");
            }
            if (m.attachments && Array.isArray(m.attachments)) {
              for (const a of m.attachments) {
                if (a.text) {
                  const limit = isLastMsgItem ? 22_000 : 3000;
                  text += `\n\n[Attachment ${a.name}]:\n${String(a.text).slice(0, limit)}`;
                }
              }
            }
            return {
              role: m.role === "assistant" ? "assistant" : "user",
              content: text || "Hello",
            };
          }),
        ];

        const runGroqStream = async (useBrowserSearchTool, customMsgs = groqMessages) => {
          const baseNonSearch = Array.from(
            new Set([
              ...groqModels.filter((m) => m !== "openai/gpt-oss-safeguard-20b"),
              "qwen/qwen3.8-27b",
            ])
          );
          const modelsList = useBrowserSearchTool
            ? groqModels.filter((m) => m.includes("gpt-oss"))
            : baseNonSearch;
          const activeModels = filterAvailableModels(
            modelsList.length ? modelsList : ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b"]
          );

          if (useBrowserSearchTool) {
            emitStatus("Searching the web...");
          }

          const searchStart = Date.now();
          for (const model of activeModels) {
            if (isClosed || clientAbortController.signal.aborted) break;
            const groqAbortController = new AbortController();
            const onParentAbort = () => groqAbortController.abort();
            clientAbortController.signal.addEventListener("abort", onParentAbort, { once: true });

            try {
              const baseMsgsForModel =
                model === "openai/gpt-oss-safeguard-20b"
                  ? [
                      {
                        role: "system",
                        content: `You are RockGPT, created by Suman Mansuri (Rock). Today: ${new Date().toISOString().slice(0, 10)}. Answer accurately and concisely with web search facts.`,
                      },
                      ...customMsgs.slice(-2),
                    ]
                  : customMsgs;
              const msgsForModel =
                useBrowserSearchTool && searchQuery !== lastUserText && baseMsgsForModel.length > 1
                  ? baseMsgsForModel.map((msg, i) =>
                      i === baseMsgsForModel.length - 1 && msg.role === "user"
                        ? { ...msg, content: `${msg.content}\n\n[Resolved search topic: ${searchQuery}]` }
                        : msg
                    )
                  : baseMsgsForModel;
              const defaultMaxComp =
                model === "openai/gpt-oss-safeguard-20b"
                  ? 500
                  : model === "qwen/qwen3.8-27b"
                  ? 750
                  : effectiveFast
                  ? 2048
                  : resolvedMode === "deep"
                  ? 6144
                  : 4096;
              const callOpts = {
                model,
                max_completion_tokens:
                  adminConfiguredMax && model !== "openai/gpt-oss-safeguard-20b"
                    ? Math.min(adminConfiguredMax, 16384)
                    : defaultMaxComp,
                temperature:
                  useBrowserSearchTool
                    ? 0.3
                    : adminConfiguredTemp !== null
                    ? adminConfiguredTemp
                    : effectiveFast
                    ? 0.35
                    : resolvedMode === "deep"
                    ? 0.45
                    : 0.4,
                messages: msgsForModel,
                stream: true,
                stream_options: { include_usage: true },
              };
              if (model.includes("oss")) {
                callOpts.reasoning_format = "hidden";
                callOpts.reasoning_effort = useBrowserSearchTool
                  ? "low"
                  : resolvedMode === "deep"
                  ? "medium"
                  : "low";
              }
              if (useBrowserSearchTool) {
                callOpts.tools = [{ type: "browser_search" }];
                callOpts.tool_choice = searchDecision.toolChoice || "auto";
              }

              const timeoutLimit = useBrowserSearchTool ? 9500 : 7000;
              usedProvider = "groq";
              usedModel = model;
              const stream = await activeGroqClient.chat.completions.create(callOpts, {
                timeout: timeoutLimit,
                maxRetries: 0,
                signal: groqAbortController.signal,
              });

              let firstTokenReceived = false;
              const citStripper = useBrowserSearchTool ? createCitationStripper() : null;
              const firstTokenTimer = setTimeout(() => {
                if (!firstTokenReceived) {
                  groqAbortController.abort();
                }
              }, timeoutLimit);

              try {
                for await (const chunk of stream) {
                  if (chunk.usage) {
                    if (typeof chunk.usage.prompt_tokens === "number") {
                      trackedTokensIn = chunk.usage.prompt_tokens;
                    }
                    if (typeof chunk.usage.completion_tokens === "number") {
                      trackedTokensOut = chunk.usage.completion_tokens;
                    }
                  }
                  if (isClosed || clientAbortController.signal.aborted) break;
                  const delta = chunk.choices?.[0]?.delta;
                  if (delta?.executed_tools) {
                    const srcs = rankAndDeduplicateSources(extractSourcesFromExecutedTools(delta.executed_tools));
                    if (srcs.length) emitSources(srcs);
                  }
                  const rawTok = delta?.content || "";
                  if (rawTok) {
                    if (!firstTokenReceived) {
                      firstTokenReceived = true;
                      clearTimeout(firstTokenTimer);
                      if (useBrowserSearchTool) searchMs += Date.now() - searchStart;
                    }
                    const cleaned = citStripper ? citStripper.push(rawTok) : rawTok;
                    if (cleaned) {
                      isAiSuccess = true;
                      emitToken(cleaned);
                    }
                  }
                }
                if (citStripper && !isClosed && !clientAbortController.signal.aborted) {
                  const leftover = citStripper.flush();
                  if (leftover) {
                    isAiSuccess = true;
                    emitToken(leftover);
                  }
                }
              } finally {
                clearTimeout(firstTokenTimer);
                clientAbortController.signal.removeEventListener("abort", onParentAbort);
              }

              if (isAiSuccess) {
                if (useBrowserSearchTool && fullAssistantResponse.trim() && collectedSources.length > 0) {
                  setCachedSearch(
                    searchQuery,
                    { answer: fullAssistantResponse.trim(), sources: rankAndDeduplicateSources(collectedSources) },
                    `chat:${resolvedMode}`
                  );
                }
                return true;
              }
            } catch (e) {
              clientAbortController.signal.removeEventListener("abort", onParentAbort);
              if (e.name === "AbortError" && clientAbortController.signal.aborted) break;
              if (isAiSuccess) return true;
              if (e.status === 429 || /rate limit|429/i.test(e.message || "")) {
                markModelRateLimited(model, e.message);
              }
              console.warn(`Groq (${model}, search=${useBrowserSearchTool}) failed:`, e.message);
            }
          }
          if (useBrowserSearchTool && searchMs === 0) searchMs = Date.now() - searchStart;
          return isAiSuccess;
        };

        let streamed = await runGroqStream(searchDecision.useSearch);
        let activeSystemPrompt = systemPrompt;
        let fallbackSearchAnswer = "";

        // Fallback when web search timed out or failed: try REST search key -> normal answer with brief notice
        if (!streamed && !isAiSuccess && searchDecision.useSearch && !isClosed && !clientAbortController.signal.aborted) {
          const ext = await runSingleWebSearch(searchQuery, {
            groqApiKey: null,
            timeoutMs: 5500,
          });
          if (ext.ok && ext.answer) {
            if (ext.sources?.length) emitSources(rankAndDeduplicateSources(ext.sources));
            fallbackSearchAnswer = ext.answer;
            activeSystemPrompt = buildSystemPrompt({
              fast: effectiveFast,
              mode: resolvedMode,
              userQuery: lastUserText,
              instructions: userCustomInstructions,
              searchContext: ext.answer,
            });
            streamed = await runGroqStream(false, [{ role: "system", content: activeSystemPrompt }, ...groqMessages.slice(1)]);
          } else {
            emitToken("*Couldn't search live right now — answering from my knowledge.*\n\n");
            streamed = await runGroqStream(false);
          }
        }

        // Fallback to Gemini if Groq failed completely
        if (!isAiSuccess && effectiveGeminiKey && !isClosed && !clientAbortController.signal.aborted) {
          usedProvider = "gemini";
          usedModel = "gemini-2.5-flash";
          const geminiSuccess = await streamGeminiChat(
            trimmedInput,
            activeSystemPrompt,
            effectiveFast,
            res,
            clientAbortController.signal,
            (tok) => {
              if (!firstTokenAt) firstTokenAt = Date.now();
              fullAssistantResponse += tok;
            }
          );
          if (geminiSuccess) isAiSuccess = true;
        }

        if (!isAiSuccess && !isClosed && fallbackSearchAnswer) {
          isAiSuccess = true;
          emitToken(fallbackSearchAnswer);
        } else if (!isAiSuccess && !isClosed) {
          trackedErrorCode = "ai_providers_unavailable";
          const fallbackMsg = "I'm experiencing high neural traffic. Please tap 'Retry' or try again in a moment.";
          res.write(`data: ${JSON.stringify({ error: fallbackMsg })}\n\n`);
        }
      }
    }

    const totalMs = Date.now() - reqStartedAt;
    const firstTokenMs = firstTokenAt ? firstTokenAt - reqStartedAt : totalMs;
    const computedTokensIn =
      trackedTokensIn || Math.max(1, Math.ceil((lastUserText.length + systemPrompt.length) / 4));
    const computedTokensOut =
      trackedTokensOut || (fullAssistantResponse ? Math.max(1, Math.ceil(fullAssistantResponse.length / 4)) : 0);
    const computedCostUsd = estimateCostUsd(usedModel, computedTokensIn, computedTokensOut);
    const finalStatus =
      isClosed || clientAbortController.signal.aborted
        ? "stopped"
        : isAiSuccess
        ? "complete"
        : "error";

    // Persist assistant reply + RequestMetric in parallel
    targetChat = (await userSavePromise) || (await chatLookupPromise);
    if (targetChat && !emittedChatId && !isClosed) {
      emittedChatId = true;
      res.write(`data: ${JSON.stringify({ chatId: targetChat._id.toString() })}\n\n`);
    }
    const persistTasks = [];
    if (mongoose.connection.readyState === 1) {
      persistTasks.push(
        RequestMetric.create({
          userId: req.user?._id ? String(req.user._id) : "guest",
          chatId: targetChat ? String(targetChat._id) : "",
          provider: usedProvider,
          model: usedModel,
          mode: resolvedMode,
          tokensIn: computedTokensIn,
          tokensOut: computedTokensOut,
          estimatedCostUsd: computedCostUsd,
          latencyMs: totalMs,
          status: finalStatus === "complete" ? "ok" : finalStatus === "stopped" ? "stopped" : "error",
          errorCode: trackedErrorCode,
          createdAt: new Date(),
        }).catch(() => {})
      );
    }
    if (targetChat && fullAssistantResponse.trim()) {
      const now = new Date();
      persistTasks.push(
        Message.create({
          chatId: targetChat._id,
          conversationId: targetChat._id,
          userId: targetChat.userId,
          role: "assistant",
          content: fullAssistantResponse,
          sources: collectedSources,
          status: finalStatus,
          model: usedModel,
          tokensIn: computedTokensIn,
          tokensOut: computedTokensOut,
          estimatedCostUsd: computedCostUsd,
          createdAt: now,
        }).catch((err) => {
          console.warn("Failed to persist assistant reply:", err.message);
        }),
        Chat.updateOne({ _id: targetChat._id }, { $set: { lastMessageAt: now, updatedAt: now } }).catch(() => {})
      );
    }
    if (persistTasks.length) {
      await Promise.all(persistTasks);
    }

    console.log(
      `[CHAT TIMINGS] authMs=${authDoneAt - reqStartedAt} dbMs=${dbSetupMs} searchMs=${searchMs} firstTokenMs=${firstTokenMs} totalMs=${totalMs} mode=${resolvedMode} search=${searchDecision.useSearch} sources=${collectedSources.length} tokIn=${computedTokensIn} tokOut=${computedTokensOut}`
    );

    if (!isClosed) {
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    }
  } catch (err) {
    console.error("Chat streaming endpoint error:", err.message);
    if (!isClosed) {
      try {
        res.write(`data: ${JSON.stringify({ error: "The AI service is temporarily busy. Please try again." })}\n\n`);
        res.end();
      } catch {}
    }
  }
});

export default router;
