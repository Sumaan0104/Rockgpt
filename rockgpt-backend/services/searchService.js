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

export function rankAndDeduplicateSources(sources = []) {
  const seen = new Set();
  const scored = [];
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

/**
 * Fallback search REST helpers (Tavily/Brave/Serper + verified zero-key public APIs).
 */
async function tryExternalSearchFallback(query, timeoutMs = 5500) {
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

  // Free zero-key live currency exchange fallback (Frankfurter ECB -> Open ER-API backup)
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
              provider: "frankfurter",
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
              provider: "open-er-api",
            };
          }
        }
      } catch {}
    }
  }

  // Free zero-key official release fallback for popular dev tools when version is requested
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
            const lts = dist.find((r) => Boolean(r.lts));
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
              provider: "nodejs.org",
            };
          }
        }
      } catch {}
    }
    const repoMap = [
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
                provider: "github",
              };
            }
          }
        } catch {}
        break;
      }
    }
  }

  // Free zero-key live weather fallback (Open-Meteo primary -> wttr.in backup)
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
                provider: "open-meteo",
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
            provider: "wttr",
          };
        }
      }
    } catch {}
  }

  // Free zero-key fallback: DuckDuckGo Instant Answer + Wikipedia summary extract for verifiable factual lookups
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
            provider: "duckduckgo",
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
                  const firstPage = Object.values(pagesObj)[0];
                  introExtract = String(firstPage?.extract || "").slice(0, 750);
                }
              } catch {}
            }
            const sources = hits.slice(0, 3).map((h) => {
              const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(String(h.title || "").replace(/\s+/g, "_"))}`;
              return { title: `${h.title} — Wikipedia`, url: pageUrl, domain: "en.wikipedia.org" };
            });
            const summary = [
              introExtract ? `${topTitle}: ${introExtract}` : "",
              ...hits.slice(0, 3).map((h) => `- ${h.title}: ${String(h.snippet || "").replace(/<[^>]+>/g, "")}`),
            ]
              .filter(Boolean)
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
          const sources = rankAndDeduplicateSources(extractSourcesFromExecutedTools(msg.executed_tools || []));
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
