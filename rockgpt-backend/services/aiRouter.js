// Smart Query Classifier, Model Router, History Trimmer & Citation Helpers

const EXPLICIT_FRESH_REGEX =
  /\b(latest|today|yesterday|tonight|right now|currently|current|recent|recently|this week|this month|this year|last week|last month|2026|2027|breaking|news|headline|headlines|live score|scorecard|match result|points table|standings|weather|forecast|temperature|rain today|aqi|price of|current price|cost of|how much does|worth|stock price|share price|market cap|exchange rate|usd to inr|eur to usd|gbp to inr|btc|bitcoin|ethereum|crypto price|gold rate|silver rate|petrol price|diesel price|who is the current|who won|winner of|election|acquired|acquisition|merger|release date|released|latest version|current version|newest version|new version|changelog|release notes|lts version|near me|open now|schedule|ipo|fact check|fact-check|verify)\b/i;

const ENTITY_OFFICE_REGEX =
  /\b(who is the (?:pm|prime minister|president|ceo|cfo|cto|chief minister|cm|governor|coach|captain|chancellor|mayor|chairman|head) of)\b/i;

const FOLLOWUP_ANAPHORA_REGEX =
  /^(what about|how about|and what|and how|and who|its|their|his|her|it|is it|are they|did they|compare with|vs\.?|same for|latest on|what'?s the latest)\b|\b(it|its|they|their|that|this|he|his|she|her|the same)\b/i;

const NO_SEARCH_REGEX =
  /^(hi|hello|hey|hii+|namaste|kem cho|good morning|good evening|good afternoon|how are you|thanks|thank you|bye|who made you|who created you|who built you|tell me about yourself)\b/i;

const PURE_CODE_OR_MATH_REGEX =
  /\b(write a function|write code|implement|refactor|fix this error|debug this|time complexity|big o|sql query|regex for|leetcode|binary search|quicksort|merge sort|React component|Next\.js|Tailwind|CSS grid|flexbox|solve for x|derivative of|integral of|factorial|quadratic equation)\b/i;

const CREATIVE_OR_TIMELESS_REGEX =
  /\b(write a poem|write a story|essay on|translate|summarize this|explain photosynthesis|explain gravity|what is osmosis|meaning of life|birthday wish|caption for)\b/i;

function extractMsgPlainText(m) {
  if (!m) return "";
  if (typeof m.content === "string") return m.content.trim();
  if (Array.isArray(m.content)) {
    return m.content
      .filter((p) => p?.type === "text" && p?.text)
      .map((p) => p.text)
      .join(" ")
      .trim();
  }
  return "";
}

/**
 * Rewrites short anaphoric follow-up questions ("What is its latest version?", "How much does it cost now?")
 * using the subject from prior turns so live search retrieves the actual entity.
 */
export function rewriteFollowUpSearchQuery(query = "", messages = []) {
  const q = String(query || "").trim();
  if (!q || !Array.isArray(messages) || messages.length < 2) return q;
  if (q.length > 105 || !FOLLOWUP_ANAPHORA_REGEX.test(q)) return q;

  const priorUsers = messages
    .slice(0, -1)
    .filter((m) => m?.role === "user")
    .map(extractMsgPlainText)
    .filter((t) => t && !/\[Attached|\[PDF Document|\[Prior Attachment/i.test(t));

  const anchor = priorUsers[priorUsers.length - 1];
  if (!anchor) return q;
  const cleanAnchor = anchor.replace(/[?!.]+$/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!cleanAnchor) return q;
  return `${cleanAnchor} — ${q}`.slice(0, 170);
}

/**
 * Context-aware classifier & search query resolver.
 */
export function resolveSearchContext(query = "", messages = [], { explicitWebSearch = false, hasImages = false } = {}) {
  const rawQ = String(query || "").trim();
  const hasEmbeddedAttachment = /\[(?:PDF Document|Attached File|Prior Attachment)/i.test(rawQ);
  const q = rawQ.split(/\n+\s*\[(?:PDF Document|Attached File|Prior Attachment)/i)[0].trim() || rawQ;
  const contextualQuery = rewriteFollowUpSearchQuery(q, messages);
  if (explicitWebSearch) {
    return { useSearch: true, reason: "manual", toolChoice: "required", searchQuery: contextualQuery || q };
  }
  if (!q || hasImages || hasEmbeddedAttachment) {
    return {
      useSearch: false,
      reason: hasImages || hasEmbeddedAttachment ? "handled_by_media" : "empty",
      searchQuery: q,
    };
  }
  if (NO_SEARCH_REGEX.test(q)) {
    return { useSearch: false, reason: "casual_or_identity", searchQuery: q };
  }
  if (/\bwhat(?:'s| is)\s+(?:the\s+)?(?:today'?s\s+date|date\s+today|current\s+time|day\s+today|time\s+right\s+now)\b/i.test(q)) {
    return { useSearch: false, reason: "injected_datetime", searchQuery: q };
  }
  if (EXPLICIT_FRESH_REGEX.test(q) || ENTITY_OFFICE_REGEX.test(q)) {
    return { useSearch: true, reason: "fresh_info", toolChoice: "required", searchQuery: contextualQuery || q };
  }
  // If follow-up continues a prior fresh-search topic with anaphora
  if (contextualQuery !== q && EXPLICIT_FRESH_REGEX.test(contextualQuery)) {
    return { useSearch: true, reason: "contextual_followup", toolChoice: "required", searchQuery: contextualQuery };
  }
  if (PURE_CODE_OR_MATH_REGEX.test(q) || CREATIVE_OR_TIMELESS_REGEX.test(q)) {
    return { useSearch: false, reason: "timeless_code_math_creative", searchQuery: q };
  }
  if (/^[\d\s+\-*/^().=%]+$/i.test(q)) {
    return { useSearch: false, reason: "pure_math", searchQuery: q };
  }
  return { useSearch: false, reason: "general_knowledge", searchQuery: q };
}

/**
 * Determines whether a prompt needs live web search.
 */
export function shouldUseWebSearch(query = "", { explicitWebSearch = false, hasImages = false } = {}) {
  return resolveSearchContext(query, [], { explicitWebSearch, hasImages });
}

/**
 * Detects complex coding, multi-step math, or deep architectural prompts for 120B routing.
 */
export function isHardQuestion(query = "", messages = []) {
  const q = String(query || "");
  if (q.length > 320) return true;
  if (/```[\s\S]{120,}/.test(q)) return true;
  if (
    /\b(architecture|distributed system|system design|proof|theorem|derive|optimize|concurrency|race condition|memory leak|multi-step|step by step derivation|full-stack|migration strategy|security audit|trade-?offs)\b/i.test(
      q
    )
  ) {
    return true;
  }
  if (Array.isArray(messages) && messages.length >= 12 && q.length > 140) return true;
  return false;
}

/**
 * Model router: Fast mode always prefers 20B; hard questions or Deep mode route to 120B.
 */
export function selectGroqModels({ query = "", messages = [], mode = "fast", useWebSearch = false } = {}) {
  const resolvedMode = mode === "deep" || mode === "think" || mode === "fast" ? mode : "fast";
  if (useWebSearch) {
    // Only GPT-OSS models support Groq's built-in browser_search tool
    if (resolvedMode === "deep") {
      return ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "openai/gpt-oss-safeguard-20b"];
    }
    return ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "openai/gpt-oss-safeguard-20b"];
  }

  if (resolvedMode === "fast") {
    return ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b"];
  }

  if (resolvedMode === "deep" || isHardQuestion(query, messages)) {
    return ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"];
  }

  return ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b"];
}

/**
 * Trims long chat history by summarizing older turns and keeping recent turns intact.
 */
export function trimHistoryWithSummary(messages = [], { maxRecent = 10, maxSummaryChars = 900 } = {}) {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  const extractText = (m) => {
    if (typeof m?.content === "string") return m.content.trim();
    if (Array.isArray(m?.content)) {
      return m.content
        .filter((p) => p?.type === "text" && p?.text)
        .map((p) => p.text)
        .join(" ")
        .trim();
    }
    return "";
  };

  if (messages.length <= maxRecent) {
    return messages.map((m, idx) => {
      const text = extractText(m);
      const isLast = idx === messages.length - 1;
      return {
        ...m,
        content: isLast ? m.content : text.slice(0, 2600),
      };
    });
  }

  const older = messages.slice(0, messages.length - maxRecent);
  const recent = messages.slice(-maxRecent);

  const summaryLines = [];
  let len = 0;
  for (const m of older) {
    const t = extractText(m).replace(/\s+/g, " ").slice(0, 140);
    if (!t) continue;
    const line = `${m.role === "assistant" ? "A" : "U"}: ${t}`;
    if (len + line.length > maxSummaryChars) break;
    summaryLines.push(line);
    len += line.length + 1;
  }

  const trimmedRecent = recent.map((m, idx) => {
    const isLast = idx === recent.length - 1;
    if (isLast) return m;
    const t = extractText(m);
    return { ...m, content: t.slice(0, 2200) };
  });

  if (!summaryLines.length) return trimmedRecent;

  return [
    {
      role: "system",
      content: `Earlier conversation summary (${older.length} prior turns):\n${summaryLines.join("\n")}`,
    },
    ...trimmedRecent,
  ];
}

export function extractDomain(urlStr = "") {
  try {
    return new URL(urlStr).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

/**
 * Extracts deduplicated { title, url, domain } source chips from Groq executed_tools payloads.
 */
export function extractSourcesFromExecutedTools(executedTools = []) {
  if (!Array.isArray(executedTools)) return [];
  const seen = new Set();
  const sources = [];

  for (const tool of executedTools) {
    const results = tool?.search_results?.results;
    if (Array.isArray(results)) {
      for (const r of results) {
        if (!r?.url || seen.has(r.url)) continue;
        if (!/^https?:\/\//i.test(r.url)) continue;
        seen.add(r.url);
        const domain = extractDomain(r.url);
        sources.push({
          title: String(r.title || domain || "Web Source").trim().slice(0, 90),
          url: r.url,
          domain,
        });
      }
    }
    if (tool?.name === "browser.open" && typeof tool?.output === "string") {
      const m = tool.output.match(/URL:\s*(https?:\/\/[^\s\n]+)/i);
      if (m && m[1] && !seen.has(m[1])) {
        seen.add(m[1]);
        const domain = extractDomain(m[1]);
        sources.push({
          title: domain || "Source",
          url: m[1],
          domain,
        });
      }
    }
  }

  return sources.slice(0, 8);
}

/**
 * Removes raw Exa/Groq bracket markers like 【1†L4-L9】 while keeping prose clean.
 */
export function cleanCitationMarkers(text = "") {
  return String(text || "")
    .replace(/【\d*†?[^】]*】/g, "")
    .replace(/ +([.,;:!?])/g, "$1");
}

/**
 * Stateful streaming filter that strips 【...】 markers even when split across multiple chunks.
 */
export function createCitationStripper() {
  let pending = "";
  return {
    push(chunk = "") {
      pending += String(chunk || "");
      let out = "";
      while (pending.length > 0) {
        const open = pending.indexOf("【");
        if (open === -1) {
          out += pending;
          pending = "";
          break;
        }
        if (open > 0) {
          out += pending.slice(0, open);
          pending = pending.slice(open);
        }
        const close = pending.indexOf("】");
        if (close !== -1) {
          pending = pending.slice(close + 1);
          continue;
        }
        if (pending.length > 64) {
          out += pending;
          pending = "";
        }
        break;
      }
      return out.replace(/【[^】]*】/g, "");
    },
    flush() {
      const rest = pending.replace(/【[^】]*】/g, "").replace(/【\d+†[^】]*$/g, "");
      pending = "";
      return rest;
    },
  };
}

// Track per-model 429 cooldowns so exhausted models are skipped in 0ms
const modelCooldownUntil = new Map();

export function parseRetryAfterMs(errMsg = "") {
  const s = String(errMsg || "");
  const msMatch = s.match(/try again in\s+(\d+(?:\.\d+)?)ms/i);
  if (msMatch) return Math.min(120_000, Math.max(2000, Math.ceil(Number(msMatch[1]))));
  const minSecMatch = s.match(/try again in\s+(\d+)m(\d+(?:\.\d+)?)s/i);
  if (minSecMatch) {
    return Math.min(300_000, (Number(minSecMatch[1]) * 60 + Number(minSecMatch[2])) * 1000);
  }
  const secMatch = s.match(/try again in\s+(\d+(?:\.\d+)?)s/i);
  if (secMatch) return Math.min(180_000, Math.max(3000, Math.ceil(Number(secMatch[1]) * 1000)));
  return 15_000;
}

export function markModelRateLimited(model, errMsg = "") {
  if (!model) return;
  const durationMs = parseRetryAfterMs(errMsg);
  modelCooldownUntil.set(model, Date.now() + durationMs);
}

export function filterAvailableModels(models = []) {
  const now = Date.now();
  const ready = models.filter((m) => (modelCooldownUntil.get(m) || 0) <= now);
  return ready.length > 0 ? ready : models;
}
