// Real Web Search Service: Groq browser_search (primary) + 10-min Cache + Free Fallbacks (Tavily/Brave/Serper)
import {
  cleanCitationMarkers,
  extractDomain,
  extractSourcesFromExecutedTools,
  filterAvailableModels,
  markModelRateLimited,
} from "./aiRouter.js";

const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_CACHE_ENTRIES = 250;
const searchCache = new Map();

function normalizeCacheKey(query = "", mode = "search") {
  return `${mode}:${String(query || "").toLowerCase().trim().replace(/\s+/g, " ")}`;
}

export function getCachedSearch(query, mode = "search") {
  const key = normalizeCacheKey(query, mode);
  const entry = searchCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    searchCache.delete(key);
    return null;
  }
  return entry.value;
}

export function setCachedSearch(query, value, mode = "search") {
  const key = normalizeCacheKey(query, mode);
  if (searchCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = searchCache.keys().next().value;
    if (oldestKey) searchCache.delete(oldestKey);
  }
  searchCache.set(key, {
    value,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

/**
 * Fallback search REST helpers (only used if free API keys are present & Groq browser_search fails).
 */
async function tryExternalSearchFallback(query, timeoutMs = 6000) {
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
        const data = await resp.json();
        const sources = (data.results || [])
          .filter((r) => r.url)
          .slice(0, 6)
          .map((r) => ({ title: r.title || extractDomain(r.url), url: r.url, domain: extractDomain(r.url) }));
        const summary = [
          data.answer || "",
          ...(data.results || []).slice(0, 4).map((r) => `- ${r.title}: ${String(r.content || "").slice(0, 240)} (${r.url})`),
        ]
          .filter(Boolean)
          .join("\n");
        return { ok: true, answer: summary, sources, provider: "tavily" };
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
        const data = await resp.json();
        const items = data.web?.results || [];
        const sources = items.slice(0, 6).map((r) => ({ title: r.title, url: r.url, domain: extractDomain(r.url) }));
        const summary = items.slice(0, 4).map((r) => `- ${r.title}: ${r.description || ""} (${r.url})`).join("\n");
        return { ok: true, answer: summary, sources, provider: "brave" };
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
        const data = await resp.json();
        const items = data.organic || [];
        const sources = items.slice(0, 6).map((r) => ({ title: r.title, url: r.link, domain: extractDomain(r.link) }));
        const summary = items.slice(0, 4).map((r) => `- ${r.title}: ${r.snippet || ""} (${r.link})`).join("\n");
        return { ok: true, answer: summary, sources, provider: "serper" };
      }
    } catch {}
  }

  // Free zero-key live spot fallback for major crypto prices when search APIs are rate-limited
  const cryptoMatch = query.match(/\b(bitcoin|btc|ethereum|eth|solana|sol)\b/i);
  if (cryptoMatch) {
    const symMap = { bitcoin: "BTC", btc: "BTC", ethereum: "ETH", eth: "ETH", solana: "SOL", sol: "SOL" };
    const slugMap = { BTC: "bitcoin", ETH: "ethereum", SOL: "solana" };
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
            provider: "coinbase",
          };
        }
      }
    } catch {}
  }

  // Free zero-key live weather fallback when search APIs are rate-limited
  if (/\b(weather|forecast|temperature|rain today)\b/i.test(query)) {
    const cityMatch = query.match(/\b(?:in|at|for|of)\s+([A-Za-z][A-Za-z\s.-]{1,40}?)(?:\s+today|\s+now|\s+this\s+week|[?.!]|$)/i);
    const city = (cityMatch?.[1] || "Mumbai").trim().replace(/\s+/g, " ");
    try {
      const wtResp = await fetch(`https://wttr.in/${encodeURIComponent(city)}?format=j1`, {
        headers: { "User-Agent": "RockGPT/5.0 (https://rockgpt-ten.vercel.app)" },
        signal: AbortSignal.timeout(4500),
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
            provider: "wttr",
          };
        }
      }
    } catch {}
  }

  // Free zero-key fallback for entity / product / plant / landmark / concept lookups
  if (!/\b(btc|bitcoin|ethereum|stock price|gold rate|weather|live score|exchange rate)\b/i.test(query)) {
    const cleanTopic = query.replace(/\b(current price|price today|price|cost|specs|review|accessories|care|notes)\b/gi, "").replace(/\s+/g, " ").trim() || query;
    const candidates = [cleanTopic];
    const shortWords = cleanTopic.split(/\s+/).slice(0, 3).join(" ");
    if (shortWords && shortWords !== cleanTopic) candidates.push(shortWords);
    const shortTwo = cleanTopic.split(/\s+/).slice(0, 2).join(" ");
    if (shortTwo && !candidates.includes(shortTwo)) candidates.push(shortTwo);

    for (const topic of candidates) {
      try {
        const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(topic)}&utf8=&format=json&srlimit=3`;
        const wResp = await fetch(wikiUrl, {
          headers: { "User-Agent": "RockGPT/5.0 (https://rockgpt-ten.vercel.app)" },
          signal: AbortSignal.timeout(4000),
        });
        if (wResp.ok) {
          const wData = await wResp.json();
          const hits = wData?.query?.search || [];
          if (hits.length > 0) {
            const sources = hits.slice(0, 3).map((h) => {
              const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(String(h.title || "").replace(/\s+/g, "_"))}`;
              return { title: `${h.title} — Wikipedia`, url: pageUrl, domain: "en.wikipedia.org" };
            });
            const summary = hits
              .slice(0, 3)
              .map((h) => `- ${h.title}: ${String(h.snippet || "").replace(/<[^>]+>/g, "")}`)
              .join("\n");
            return { ok: true, answer: summary, sources, provider: "wikipedia" };
          }
        }
      } catch {}
    }
  }

  return null;
}

/**
 * Runs a fast, concise live search query via Groq browser_search (cached 10 minutes).
 */
export async function runSingleWebSearch(query, { groqApiKey = process.env.GROQ_API_KEY, timeoutMs = 10000 } = {}) {
  const cleanQ = String(query || "").trim();
  if (!cleanQ) return { ok: false, sources: [], answer: "" };

  const cached = getCachedSearch(cleanQ, "single");
  if (cached) {
    return { ...cached, cached: true, durationMs: 0 };
  }

  const startedAt = Date.now();
  if (groqApiKey) {
    const searchModels = filterAvailableModels([
      "openai/gpt-oss-20b",
      "openai/gpt-oss-120b",
      "openai/gpt-oss-safeguard-20b",
    ]);
    for (const model of searchModels) {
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
          const errBody = await resp.text().catch(() => "");
          markModelRateLimited(model, errBody);
          continue;
        }

        if (resp.ok) {
          const data = await resp.json();
          const msg = data.choices?.[0]?.message || {};
          const answer = cleanCitationMarkers(msg.content || "").trim();
          const sources = extractSourcesFromExecutedTools(msg.executed_tools || []);
          const result = {
            ok: Boolean(answer || sources.length),
            answer,
            sources,
            provider: `groq:${model}`,
            cached: false,
            durationMs: Date.now() - startedAt,
          };
          if (result.ok) {
            setCachedSearch(cleanQ, result, "single");
            return result;
          }
        }
      } catch {}
    }
  }

  const ext = await tryExternalSearchFallback(cleanQ, Math.min(timeoutMs, 6000));
  if (ext?.ok) {
    const result = { ...ext, cached: false, durationMs: Date.now() - startedAt };
    setCachedSearch(cleanQ, result, "single");
    return result;
  }

  return {
    ok: false,
    answer: "",
    sources: [],
    provider: "none",
    cached: false,
    durationMs: Date.now() - startedAt,
    fallbackNotice: "Couldn't search live right now — answering from my knowledge.",
  };
}

/**
 * Runs 2-3 search queries in parallel and aggregates context & deduplicated source chips.
 */
export async function runParallelWebSearches(queries = [], opts = {}) {
  const uniqueQueries = Array.from(
    new Set(
      (queries || [])
        .map((q) => String(q || "").trim())
        .filter((q) => q.length >= 2)
    )
  ).slice(0, 3);

  if (!uniqueQueries.length) {
    return { ok: false, results: [], sources: [], contextText: "", durationMs: 0 };
  }

  const startedAt = Date.now();
  const settled = await Promise.all(uniqueQueries.map((q) => runSingleWebSearch(q, opts)));

  const seenUrls = new Set();
  const sources = [];
  const contextParts = [];

  for (let i = 0; i < settled.length; i++) {
    const r = settled[i];
    if (r?.ok && r.answer) {
      contextParts.push(`Query "${uniqueQueries[i]}":\n${r.answer}`);
    }
    for (const s of r?.sources || []) {
      if (s?.url && !seenUrls.has(s.url)) {
        seenUrls.add(s.url);
        sources.push(s);
      }
    }
  }

  return {
    ok: contextParts.length > 0 || sources.length > 0,
    results: settled,
    sources: sources.slice(0, 8),
    contextText: contextParts.join("\n\n"),
    durationMs: Date.now() - startedAt,
  };
}
