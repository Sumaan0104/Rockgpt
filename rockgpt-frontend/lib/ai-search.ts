// Shared Frontend Web Search, Model Routing, Caching & Vision+Search Helpers (mirrors backend services)

export type WebSource = {
  title: string;
  url: string;
  domain: string;
};

export type AiMode = "fast" | "think" | "deep";

const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE = 200;

type CacheEntry = {
  value: { answer: string; sources: WebSource[] };
  expiresAt: number;
};

const g = globalThis as unknown as { __rockgptSearchCache?: Map<string, CacheEntry> };
if (!g.__rockgptSearchCache) {
  g.__rockgptSearchCache = new Map();
}

export function getSearchCache(query: string, mode = "search"): CacheEntry["value"] | null {
  const key = `${mode}:${query.toLowerCase().trim().replace(/\s+/g, " ")}`;
  const entry = g.__rockgptSearchCache!.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    g.__rockgptSearchCache!.delete(key);
    return null;
  }
  return entry.value;
}

export function setSearchCache(query: string, value: CacheEntry["value"], mode = "search") {
  const key = `${mode}:${query.toLowerCase().trim().replace(/\s+/g, " ")}`;
  if (g.__rockgptSearchCache!.size >= MAX_CACHE) {
    const oldest = g.__rockgptSearchCache!.keys().next().value;
    if (oldest) g.__rockgptSearchCache!.delete(oldest);
  }
  g.__rockgptSearchCache!.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

const EXPLICIT_FRESH_REGEX =
  /\b(latest|today|yesterday|tonight|right now|currently|current|recent|recently|this week|this month|this year|last week|last month|2026|2027|breaking|news|headline|headlines|live score|scorecard|match result|points table|standings|weather|forecast|temperature|rain today|aqi|price of|current price|cost of|how much does|worth|stock price|share price|market cap|exchange rate|usd to inr|eur to usd|gbp to inr|btc|bitcoin|ethereum|crypto price|gold rate|silver rate|petrol price|diesel price|who is the current|who won|winner of|election|acquired|acquisition|merger|release date|released|latest version|current version|newest version|new version|changelog|release notes|lts version|near me|open now|schedule|ipo|fact check|fact-check|verify)\b/i;

const ENTITY_OFFICE_REGEX =
  /\b(who is the (?:pm|prime minister|president|ceo|cfo|cto|chief minister|cm|governor|coach|captain|chancellor|mayor|chairman|head) of)\b/i;

const FOLLOWUP_ANAPHORA_REGEX =
  /^(what about|how about|and what|and how|and who|its|their|his|her|it|is it|are they|did they|compare with|vs\.?|same for|latest on|what'?s the latest)\b|\b(it|its|they|their|that|this|he|his|she|her|the same)\b/i;

const NO_SEARCH_REGEX =
  /^(hi|hello|hey|hii+|namaste|kem cho|good morning|good evening|good afternoon|how are you|thanks|thank you|bye|who made you|who created you|who built you|tell me about yourself)\b/i;

const PURE_CODE_OR_MATH_REGEX =
  /\b(write a function|write code|implement|refactor|fix this error|debug this|time complexity|big o|sql query|regex for|leetcode|binary search|quicksort|merge sort|react component|next\.js|tailwind|css grid|flexbox|solve for x|derivative of|integral of|factorial|quadratic equation)\b/i;

const CREATIVE_OR_TIMELESS_REGEX =
  /\b(write a poem|write a story|essay on|translate|summarize this|explain photosynthesis|explain gravity|what is osmosis|meaning of life|birthday wish|caption for)\b/i;

export function rewriteFollowUpSearchQuery(query = "", messages: { role?: string; content?: string }[] = []): string {
  const q = String(query || "").trim();
  if (!q || !Array.isArray(messages) || messages.length < 2) return q;
  if (q.length > 105 || !FOLLOWUP_ANAPHORA_REGEX.test(q)) return q;
  const priorUsers = messages
    .slice(0, -1)
    .filter((m) => m?.role === "user")
    .map((m) => String(m?.content || "").trim())
    .filter((t) => t && !/\[Attached|\[PDF Document|\[Prior Attachment/i.test(t));
  const anchor = priorUsers[priorUsers.length - 1];
  if (!anchor) return q;
  const cleanAnchor = anchor.replace(/[?!.]+$/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
  return cleanAnchor ? `${cleanAnchor} — ${q}`.slice(0, 170) : q;
}

export function resolveSearchContext(
  query = "",
  messages: { role?: string; content?: string }[] = [],
  { explicitWebSearch = false, hasImages = false }: { explicitWebSearch?: boolean; hasImages?: boolean } = {}
): { useSearch: boolean; reason: string; toolChoice?: "required" | "auto"; searchQuery: string } {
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

export function shouldUseWebSearch(
  query = "",
  opts: { explicitWebSearch?: boolean; hasImages?: boolean } = {}
): { useSearch: boolean; reason: string; toolChoice?: "required" | "auto"; searchQuery: string } {
  return resolveSearchContext(query, [], opts);
}

export function isHardQuestion(query = "", historyLen = 0): boolean {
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
  if (historyLen >= 12 && q.length > 140) return true;
  return false;
}

export function selectGroqModels(query: string, mode: AiMode, useWebSearch: boolean, historyLen = 0): string[] {
  if (useWebSearch) {
    return mode === "deep"
      ? ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "openai/gpt-oss-safeguard-20b"]
      : ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "openai/gpt-oss-safeguard-20b"];
  }
  if (mode === "fast") {
    return ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b"];
  }
  if (mode === "deep" || isHardQuestion(query, historyLen)) {
    return ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"];
  }
  return ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b"];
}

export function trimHistoryWithSummary<T extends { role: string; content: string }>(
  messages: T[],
  maxRecent = 10,
  maxSummaryChars = 900
): T[] {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  if (messages.length <= maxRecent) {
    return messages.map((m, idx) =>
      idx === messages.length - 1 ? m : { ...m, content: String(m.content || "").slice(0, 2600) }
    );
  }
  const older = messages.slice(0, messages.length - maxRecent);
  const recent = messages.slice(-maxRecent);
  const lines: string[] = [];
  let len = 0;
  for (const m of older) {
    const t = String(m.content || "").replace(/\s+/g, " ").trim().slice(0, 140);
    if (!t) continue;
    const line = `${m.role === "assistant" ? "A" : "U"}: ${t}`;
    if (len + line.length > maxSummaryChars) break;
    lines.push(line);
    len += line.length + 1;
  }
  const trimmedRecent = recent.map((m, idx) =>
    idx === recent.length - 1 ? m : { ...m, content: String(m.content || "").slice(0, 2200) }
  );
  if (!lines.length) return trimmedRecent;
  return [
    {
      role: "system",
      content: `Earlier conversation summary (${older.length} prior turns):\n${lines.join("\n")}`,
    } as T,
    ...trimmedRecent,
  ];
}

export function extractDomain(urlStr = ""): string {
  try {
    return new URL(urlStr).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

export function extractSourcesFromExecutedTools(executedTools: any[]): WebSource[] {
  if (!Array.isArray(executedTools)) return [];
  const seen = new Set<string>();
  const sources: WebSource[] = [];
  for (const tool of executedTools) {
    const results = tool?.search_results?.results;
    if (Array.isArray(results)) {
      for (const r of results) {
        if (!r?.url || seen.has(r.url) || !/^https?:\/\//i.test(r.url)) continue;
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
      if (m?.[1] && !seen.has(m[1])) {
        seen.add(m[1]);
        const domain = extractDomain(m[1]);
        sources.push({ title: domain || "Source", url: m[1], domain });
      }
    }
  }
  return sources.slice(0, 8);
}

export function cleanCitationMarkers(text = ""): string {
  return String(text || "")
    .replace(/【\d*†?[^】]*】/g, "")
    .replace(/ +([.,;:!?])/g, "$1");
}

export function createCitationStripper() {
  let pending = "";
  return {
    push(chunk = ""): string {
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
    flush(): string {
      const rest = pending.replace(/【[^】]*】/g, "").replace(/【\d+†[^】]*$/g, "");
      pending = "";
      return rest;
    },
  };
}

const gCooldown = globalThis as unknown as { __rockgptCooldown?: Map<string, number> };
if (!gCooldown.__rockgptCooldown) {
  gCooldown.__rockgptCooldown = new Map();
}

export function markModelRateLimited(model: string, errMsg = "") {
  if (!model) return;
  const s = String(errMsg || "");
  let ms = 15_000;
  const m1 = s.match(/try again in\s+(\d+(?:\.\d+)?)ms/i);
  const m2 = s.match(/try again in\s+(\d+)m(\d+(?:\.\d+)?)s/i);
  const m3 = s.match(/try again in\s+(\d+(?:\.\d+)?)s/i);
  if (m1) ms = Math.min(120_000, Math.max(2000, Math.ceil(Number(m1[1]))));
  else if (m2) ms = Math.min(300_000, (Number(m2[1]) * 60 + Number(m2[2])) * 1000);
  else if (m3) ms = Math.min(180_000, Math.max(3000, Math.ceil(Number(m3[1]) * 1000)));
  gCooldown.__rockgptCooldown!.set(model, Date.now() + ms);
}

export function filterAvailableModels(models: string[]): string[] {
  const now = Date.now();
  const ready = models.filter((m) => (gCooldown.__rockgptCooldown!.get(m) || 0) <= now);
  return ready.length > 0 ? ready : models;
}

export function rankAndDeduplicateSources(sources: WebSource[] = []): WebSource[] {
  const seen = new Set<string>();
  const scored: { title: string; url: string; domain: string; _score: number }[] = [];
  const scoreDomain = (domain = "") => {
    const d = domain.toLowerCase();
    if (!d) return 0;
    if (/\.(gov|edu)(\.[a-z]{2})?$/i.test(d)) return 5;
    if (/(reuters\.com|apnews\.com|bbc\.com|github\.com|nodejs\.org|react\.dev|nextjs\.org|python\.org|developer\.mozilla\.org|rfc-editor\.org|arxiv\.org|nature\.com|science\.org|who\.int)/.test(d)) return 4;
    if (/(wikipedia\.org|coinbase\.com|frankfurter\.dev|open-meteo\.com|duckduckgo\.com)/.test(d)) return 3;
    if (/(pinterest|quora\.com)/.test(d)) return 1;
    return 2;
  };
  for (const s of sources) {
    if (!s?.url || seen.has(s.url) || !/^https?:\/\//i.test(s.url)) continue;
    seen.add(s.url);
    const domain = s.domain || extractDomain(s.url);
    scored.push({ title: String(s.title || domain).slice(0, 90), url: s.url, domain, _score: scoreDomain(domain) });
  }
  scored.sort((a, b) => b._score - a._score);
  return scored.slice(0, 8).map(({ title, url, domain }) => ({ title, url, domain }));
}

async function tryExternalSearchFallback(query: string, timeoutMs = 5500): Promise<{ ok: boolean; answer: string; sources: WebSource[] } | null> {
  const tavilyKey = process.env.TAVILY_API_KEY?.trim();
  if (tavilyKey) {
    try {
      const resp = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: tavilyKey, query, max_results: 5, include_answer: true }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (resp.ok) {
        const d = await resp.json();
        const sources: WebSource[] = (d.results || [])
          .filter((r: any) => r.url)
          .slice(0, 6)
          .map((r: any) => ({ title: r.title || extractDomain(r.url), url: r.url, domain: extractDomain(r.url) }));
        const answer = [d.answer || "", ...(d.results || []).slice(0, 4).map((r: any) => `- ${r.title}: ${String(r.content || "").slice(0, 240)}`)]
          .filter(Boolean)
          .join("\n");
        return { ok: true, answer, sources };
      }
    } catch {}
  }

  const braveKey = process.env.BRAVE_SEARCH_API_KEY?.trim();
  if (braveKey) {
    try {
      const resp = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=5`, {
        headers: { "X-Subscription-Token": braveKey, Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (resp.ok) {
        const d = await resp.json();
        const items = d.web?.results || [];
        const sources: WebSource[] = items.slice(0, 6).map((r: any) => ({ title: r.title, url: r.url, domain: extractDomain(r.url) }));
        const answer = items.slice(0, 4).map((r: any) => `- ${r.title}: ${r.description || ""}`).join("\n");
        return { ok: true, answer, sources };
      }
    } catch {}
  }

  const serperKey = process.env.SERPER_API_KEY?.trim();
  if (serperKey) {
    try {
      const resp = await fetch("https://google.serper.dev/search", {
        method: "POST",
        headers: { "X-API-KEY": serperKey, "Content-Type": "application/json" },
        body: JSON.stringify({ q: query, num: 5 }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (resp.ok) {
        const d = await resp.json();
        const items = d.organic || [];
        const sources: WebSource[] = items.slice(0, 6).map((r: any) => ({ title: r.title, url: r.link, domain: extractDomain(r.link) }));
        const answer = items.slice(0, 4).map((r: any) => `- ${r.title}: ${r.snippet || ""}`).join("\n");
        return { ok: true, answer, sources };
      }
    } catch {}
  }

  const cryptoMatch = query.match(/\b(bitcoin|btc|ethereum|eth|solana|sol)\b/i);
  if (cryptoMatch) {
    const symMap: Record<string, string> = { bitcoin: "BTC", btc: "BTC", ethereum: "ETH", eth: "ETH", solana: "SOL", sol: "SOL" };
    const slugMap: Record<string, string> = { BTC: "bitcoin", ETH: "ethereum", SOL: "solana" };
    const sym = symMap[cryptoMatch[1].toLowerCase()];
    const fiat = /\binr\b|rupee/i.test(query) ? "INR" : "USD";
    try {
      const cResp = await fetch(`https://api.coinbase.com/v2/prices/${sym}-${fiat}/spot`, {
        signal: AbortSignal.timeout(4000),
      });
      if (cResp.ok) {
        const cData = await cResp.json();
        const amt = cData?.data?.amount;
        if (amt) {
          return {
            ok: true,
            answer: `${sym} (${cryptoMatch[1]}) live Coinbase spot price: ${amt} ${fiat}`,
            sources: [
              {
                title: `${sym}-${fiat} Live Price — Coinbase`,
                url: `https://www.coinbase.com/price/${slugMap[sym]}`,
                domain: "coinbase.com",
              },
            ],
          };
        }
      }
    } catch {}
  }

  const fxMatch = query.match(/\b(usd|eur|inr|gbp|jpy|aud|cad|chf|cny|aed|sgd)\s+(?:to|in|vs)\s+(usd|eur|inr|gbp|jpy|aud|cad|chf|cny|aed|sgd)\b/i);
  if (fxMatch) {
    const from = fxMatch[1].toUpperCase();
    const to = fxMatch[2].toUpperCase();
    if (from !== to) {
      try {
        const fxResp = await fetch(`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=${to}`, {
          signal: AbortSignal.timeout(Math.max(timeoutMs, 5200)),
        });
        if (fxResp.ok) {
          const fx = await fxResp.json();
          const rate = fx?.rates?.[to];
          if (rate) {
            return {
              ok: true,
              answer: `Exchange rate (${fx.date || "latest ECB"}): 1 ${from} = ${rate} ${to}`,
              sources: [
                {
                  title: `ECB ${from}/${to} Reference Rate — Frankfurter`,
                  url: `https://api.frankfurter.dev/v1/latest?base=${from}&symbols=${to}`,
                  domain: "frankfurter.dev",
                },
              ],
            };
          }
        }
      } catch {}
      try {
        const erResp = await fetch(`https://open.er-api.com/v6/latest/${from}`, {
          signal: AbortSignal.timeout(Math.max(timeoutMs, 5200)),
        });
        if (erResp.ok) {
          const er = await erResp.json();
          const rate = er?.rates?.[to];
          if (rate) {
            return {
              ok: true,
              answer: `Exchange rate (ExchangeRate-API ${er.time_last_update_utc || "latest"}): 1 ${from} = ${rate} ${to}`,
              sources: [
                {
                  title: `${from}/${to} Exchange Rate — ExchangeRate-API`,
                  url: `https://open.er-api.com/v6/latest/${from}`,
                  domain: "open.er-api.com",
                },
              ],
            };
          }
        }
      } catch {}
    }
  }

  if (/\b(latest|current|newest|lts)\s+(?:version|release)\b/i.test(query)) {
    if (/\bnode\.?js\b/i.test(query)) {
      try {
        const nResp = await fetch("https://nodejs.org/dist/index.json", {
          headers: { "User-Agent": "RockGPT/5.0" },
          signal: AbortSignal.timeout(Math.max(timeoutMs, 5200)),
        });
        if (nResp.ok) {
          const dist = await nResp.json();
          if (Array.isArray(dist) && dist.length > 0) {
            const latest = dist[0];
            const lts = dist.find((r: any) => Boolean(r.lts));
            return {
              ok: true,
              answer: `Official Node.js releases: Latest LTS is ${lts?.version || "n/a"}${lts?.lts ? ` (${lts.lts})` : ""} (released ${lts?.date || ""}); Latest Current is ${latest.version} (released ${latest.date}).`,
              sources: [
                {
                  title: "Official Node.js Releases Index — nodejs.org",
                  url: "https://nodejs.org/en/about/previous-releases",
                  domain: "nodejs.org",
                },
              ],
            };
          }
        }
      } catch {}
    }
    const repoMap: [RegExp, string, string][] = [
      [/\bnode\.?js\b/i, "nodejs/node", "Node.js"],
      [/\bnext\.?js\b/i, "vercel/next.js", "Next.js"],
      [/\breact\b/i, "facebook/react", "React"],
      [/\btypescript\b/i, "microsoft/TypeScript", "TypeScript"],
      [/\bvite\b/i, "vitejs/vite", "Vite"],
      [/\btailwind/i, "tailwindlabs/tailwindcss", "Tailwind CSS"],
    ];
    for (const [re, repo, label] of repoMap) {
      if (re.test(query)) {
        try {
          const gResp = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
            headers: { "User-Agent": "RockGPT/5.0" },
            signal: AbortSignal.timeout(Math.max(timeoutMs, 5200)),
          });
          if (gResp.ok) {
            const rel = await gResp.json();
            if (rel?.tag_name) {
              return {
                ok: true,
                answer: `Latest official ${label} GitHub release: ${rel.tag_name} (published ${String(rel.published_at || "").slice(0, 10)})`,
                sources: [
                  {
                    title: `${label} ${rel.tag_name} Release — GitHub`,
                    url: rel.html_url || `https://github.com/${repo}/releases`,
                    domain: "github.com",
                  },
                ],
              };
            }
          }
        } catch {}
        break;
      }
    }
  }

  if (/\b(weather|forecast|temperature|rain today)\b/i.test(query)) {
    const cityMatch = query.match(/\b(?:in|at|for|of)\s+([A-Za-z][A-Za-z\s.-]{1,40}?)(?:\s+today|\s+now|\s+this\s+week|[?.!]|$)/i);
    const city = (cityMatch?.[1] || "Mumbai").trim().replace(/\s+/g, " ");
    try {
      const geoResp = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en`, {
        signal: AbortSignal.timeout(3200),
      });
      if (geoResp.ok) {
        const geo = await geoResp.json();
        const loc = geo?.results?.[0];
        if (loc) {
          const metResp = await fetch(
            `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m&timezone=auto`,
            { signal: AbortSignal.timeout(3200) }
          );
          if (metResp.ok) {
            const met = await metResp.json();
            const c = met?.current;
            if (c) {
              return {
                ok: true,
                answer: `Current weather in ${loc.name}${loc.country ? `, ${loc.country}` : ""}: ${c.temperature_2m}°C, feels like ${c.apparent_temperature}°C, humidity ${c.relative_humidity_2m}%, wind ${c.wind_speed_10m} km/h (as of ${c.time}).`,
                sources: [
                  {
                    title: `${loc.name} Weather Forecast — Open-Meteo`,
                    url: `https://open-meteo.com/`,
                    domain: "open-meteo.com",
                  },
                ],
              };
            }
          }
        }
      }
    } catch {}
    try {
      const wtResp = await fetch(`https://wttr.in/${encodeURIComponent(city)}?format=j1`, {
        headers: { "User-Agent": "RockGPT/5.0 (https://rockgpt-ten.vercel.app)" },
        signal: AbortSignal.timeout(4000),
      });
      if (wtResp.ok) {
        const w = await wtResp.json();
        const cur = w.current_condition?.[0];
        if (cur) {
          const desc = cur.weatherDesc?.[0]?.value || "Clear";
          const area = w.nearest_area?.[0]?.areaName?.[0]?.value || city;
          return {
            ok: true,
            answer: `Current weather in ${area}: ${cur.temp_C}°C (${cur.temp_F}°F), ${desc}, feels like ${cur.FeelsLikeC}°C, humidity ${cur.humidity}%, wind ${cur.windspeedKmph} km/h.`,
            sources: [{ title: `${area} Weather — wttr.in`, url: `https://wttr.in/${encodeURIComponent(city)}`, domain: "wttr.in" }],
          };
        }
      }
    } catch {}
  }

  if (!/\b(btc|bitcoin|ethereum|stock price|gold rate|weather|live score|exchange rate)\b/i.test(query) && !/\[(?:PDF Document|Attached File|Prior Attachment)/i.test(query)) {
    const cleanTopic = query
      .replace(/^(?:what|who|where|when|why|how|which)\s+(?:is|are|was|were|did|does|do)\s+(?:the\s+)?/i, "")
      .replace(/\b(current price|price today|price|cost|specs|review|accessories|care|notes)\b/gi, "")
      .replace(/[?!.]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleanTopic || cleanTopic.length < 3 || /^(what|who|where|when|why|how|which|is|the|this|that|it)$/i.test(cleanTopic)) {
      return null;
    }
    const candidates = [cleanTopic];
    const shortWords = cleanTopic.split(/\s+/).slice(0, 3).join(" ");
    if (shortWords && shortWords.length >= 4 && shortWords !== cleanTopic) candidates.push(shortWords);

    try {
      const ddgResp = await fetch(
        `https://api.duckduckgo.com/?q=${encodeURIComponent(cleanTopic)}&format=json&no_html=1&skip_disambig=1`,
        { headers: { "User-Agent": "RockGPT/5.0" }, signal: AbortSignal.timeout(3500) }
      );
      if (ddgResp.ok) {
        const ddg = await ddgResp.json();
        if (ddg?.AbstractText && ddg?.AbstractURL) {
          const domain = extractDomain(ddg.AbstractURL);
          return {
            ok: true,
            answer: `${ddg.Heading ? `${ddg.Heading}: ` : ""}${ddg.AbstractText}`,
            sources: [{ title: `${ddg.Heading || ddg.AbstractSource || domain}`, url: ddg.AbstractURL, domain }],
          };
        }
      }
    } catch {}

    for (const topic of candidates) {
      try {
        const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(topic)}&utf8=&format=json&srlimit=3`;
        const wResp = await fetch(wikiUrl, {
          headers: { "User-Agent": "RockGPT/5.0 (https://rockgpt-ten.vercel.app)" },
          signal: AbortSignal.timeout(3800),
        });
        if (wResp.ok) {
          const wData = await wResp.json();
          const hits = wData?.query?.search || [];
          if (hits.length > 0) {
            const topTitle = String(hits[0].title || "");
            let introExtract = "";
            if (topTitle) {
              try {
                const exResp = await fetch(
                  `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&titles=${encodeURIComponent(topTitle)}&format=json`,
                  { headers: { "User-Agent": "RockGPT/5.0" }, signal: AbortSignal.timeout(2500) }
                );
                if (exResp.ok) {
                  const exJson = await exResp.json();
                  const pagesObj = exJson?.query?.pages || {};
                  const firstPage = Object.values(pagesObj)[0] as any;
                  introExtract = String(firstPage?.extract || "").slice(0, 750);
                }
              } catch {}
            }
            const sources: WebSource[] = hits.slice(0, 3).map((h: any) => ({
              title: `${h.title} — Wikipedia`,
              url: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(h.title || "").replace(/\s+/g, "_"))}`,
              domain: "en.wikipedia.org",
            }));
            const answer = [
              introExtract ? `${topTitle}: ${introExtract}` : "",
              ...hits
                .slice(0, 3)
                .map((h: any) => `- ${h.title}: ${String(h.snippet || "").replace(/<[^>]+>/g, "")}`),
            ]
              .filter(Boolean)
              .join("\n");
            return { ok: true, answer, sources };
          }
        }
      } catch {}
    }
  }

  return null;
}

export async function runSingleWebSearch(
  query: string,
  groqApiKey = process.env.GROQ_API_KEY,
  timeoutMs = 9500
): Promise<{ ok: boolean; answer: string; sources: WebSource[] }> {
  const cleanQ = String(query || "").trim();
  if (!cleanQ) return { ok: false, answer: "", sources: [] };

  const cached = getSearchCache(cleanQ, "single");
  if (cached) return { ok: true, ...cached };

  if (groqApiKey) {
    for (const model of filterAvailableModels(["openai/gpt-oss-20b", "openai/gpt-oss-120b", "openai/gpt-oss-safeguard-20b"])) {
      try {
        const resp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${groqApiKey.trim()}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            messages: [
              {
                role: "system",
                content:
                  "You are a fast web researcher. Search the web and return accurate, concise, up-to-date facts from search snippets (avoid opening huge pages unless strictly needed).",
              },
              { role: "user", content: cleanQ },
            ],
            tools: [{ type: "browser_search" }],
            tool_choice: "required",
            reasoning_effort: "low",
            reasoning_format: "hidden",
            temperature: 0.3,
            max_completion_tokens: 700,
            stream: false,
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (resp.status === 429) {
          const errText = await resp.text().catch(() => "");
          markModelRateLimited(model, errText);
          continue;
        }
        if (resp.ok) {
          const data = await resp.json();
          const msg = data.choices?.[0]?.message || {};
          const answer = cleanCitationMarkers(msg.content || "").trim();
          const sources = rankAndDeduplicateSources(extractSourcesFromExecutedTools(msg.executed_tools || []));
          if (answer || sources.length) {
            setSearchCache(cleanQ, { answer, sources }, "single");
            return { ok: true, answer, sources };
          }
        }
      } catch {}
    }
  }

  const ext = await tryExternalSearchFallback(cleanQ);
  if (ext?.ok) {
    setSearchCache(cleanQ, { answer: ext.answer, sources: ext.sources }, "single");
    return ext;
  }

  return { ok: false, answer: "", sources: [] };
}

export async function runParallelWebSearches(queries: string[], groqApiKey = process.env.GROQ_API_KEY) {
  const unique = Array.from(new Set(queries.map((q) => String(q || "").trim()).filter((q) => q.length >= 2))).slice(0, 3);
  if (!unique.length) return { ok: false, sources: [] as WebSource[], contextText: "" };

  const settled = await Promise.all(unique.map((q) => runSingleWebSearch(q, groqApiKey, 8500)));
  const seenUrls = new Set<string>();
  const sources: WebSource[] = [];
  const contextParts: string[] = [];

  for (let i = 0; i < settled.length; i++) {
    const r = settled[i];
    if (r.ok && r.answer) contextParts.push(`Query "${unique[i]}":\n${r.answer}`);
    for (const s of r.sources) {
      if (s.url && !seenUrls.has(s.url)) {
        seenUrls.add(s.url);
        sources.push(s);
      }
    }
  }

  return {
    ok: contextParts.length > 0 || sources.length > 0,
    sources: sources.slice(0, 8),
    contextText: contextParts.join("\n\n"),
  };
}
