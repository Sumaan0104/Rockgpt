// Part 5 Automated Verification Suite: 22 Text Prompts + 6 Photo+Search Cases
// Runs directly against rockgpt-backend Express server with real MongoDB, Groq browser_search, and Gemini Vision.
import fs from "fs";
import path from "path";
import http from "http";
import { fileURLToPath } from "url";
import express from "../rockgpt-backend/node_modules/express/index.js";
import dotenv from "../rockgpt-backend/node_modules/dotenv/lib/main.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
dotenv.config({ path: path.join(ROOT, "rockgpt-backend", ".env") });
process.env.NODE_ENV = "test";

const { default: jwt } = await import("../rockgpt-backend/node_modules/jsonwebtoken/index.js");
const { default: mongoose } = await import("../rockgpt-backend/node_modules/mongoose/index.js");
const { default: chatRoutes } = await import("../rockgpt-backend/routes/chat.js");
const { shouldUseWebSearch, selectGroqModels, trimHistoryWithSummary } = await import("../rockgpt-backend/services/aiRouter.js");
const { buildSystemPrompt } = await import("../rockgpt-backend/prompts/systemPrompt.js");

const PROMPTS = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "prompts.json"), "utf8"));
const FIXTURES_DIR = path.join(ROOT, "tests", "fixtures");

const PHOTO_CASES = [
  {
    id: "photo_product",
    file: "photo1_product.jpg",
    question: "Identify this product, highlight its main specs, and check current typical retail pricing.",
    mustMatchRegex: "(Sony|WH-1000XM5|YY2954)",
    expectConfidence: true,
    expectSources: true,
  },
  {
    id: "photo_plant",
    file: "photo2_plant.jpg",
    question: "What plant is this and is it safe around pets?",
    mustMatchRegex: "(Monstera|Swiss Cheese|toxic)",
    expectConfidence: true,
    expectSources: true,
  },
  {
    id: "photo_food",
    file: "photo3_food.jpg",
    question: "What dish is shown here and what are its main ingredients?",
    mustMatchRegex: "(Margherita|pizza|mozzarella|basil|tomato)",
    expectConfidence: true,
  },
  {
    id: "photo_landmark",
    file: "photo4_landmark.jpg",
    question: "What landmark is this and where is it located?",
    mustMatchRegex: "(Taj Mahal|Agra)",
    expectConfidence: true,
    expectSources: true,
  },
  {
    id: "photo_error_screenshot",
    file: "photo5_error_screenshot.jpg",
    question: "Explain why this error happens and show how to fix it in TypeScript.",
    mustMatchRegex: "(undefined|map|chats|optional chaining|\\?\\.)",
    expectConfidence: true,
  },
  {
    id: "photo_handwritten_note",
    file: "photo6_handwritten_note.jpg",
    question: "Read all items on this handwritten note and solve the math homework inside it.",
    mustMatchRegex: "(Amul Milk|Almonds|6|Dentist)",
    expectConfidence: true,
  },
];

async function callChatSSE(baseUrl, token, body) {
  const started = Date.now();
  let firstTokenMs = 0;
  let statuses = [];
  let sources = [];
  let fullText = "";
  let errorMsg = null;

  const resp = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-guest-token": token,
      ...(process.env.INTERNAL_SERVICE_KEY ? { "x-service-key": process.env.INTERNAL_SERVICE_KEY } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(35_000),
  });

  if (!resp.ok) {
    return { status: resp.status, fullText: "", sources: [], statuses: [], errorMsg: await resp.text(), firstTokenMs: 0, totalMs: Date.now() - started };
  }

  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  let buf = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() || "";
    for (const raw of lines) {
      const l = raw.trim();
      if (!l.startsWith("data:")) continue;
      const s = l.slice(5).trim();
      if (!s || s === "[DONE]") continue;
      try {
        const d = JSON.parse(s);
        if (d.status) statuses.push(d.status);
        if (Array.isArray(d.sources)) sources = d.sources;
        if (d.error) errorMsg = d.error;
        if (d.token) {
          if (!firstTokenMs) firstTokenMs = Date.now() - started;
          fullText += d.token;
        }
      } catch {}
    }
  }

  return {
    status: resp.status,
    fullText: fullText.trim(),
    sources,
    statuses,
    errorMsg,
    firstTokenMs: firstTokenMs || Date.now() - started,
    totalMs: Date.now() - started,
  };
}

async function main() {
  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (mongoUri) {
    await mongoose.connect(mongoUri, { maxPoolSize: 10, serverSelectionTimeoutMS: 12000 });
  }
  const app = express();
  app.use(express.json({ limit: "10mb" }));
  app.use("/api/chat", chatRoutes);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const guestToken = jwt.sign({ isGuest: true, jti: "part5_test" }, process.env.JWT_SECRET, { expiresIn: "1h" });

  let passed = 0;
  let failed = 0;
  const results = [];

  console.log("=== PART 5: UNIT CHECKS (PROMPT, CLASSIFIER, ROUTER, TRIMMER) ===");
  const sp = buildSystemPrompt({ mode: "fast", userQuery: "hi" });
  const hasBio = sp.includes("Suman Mansuri") && sp.includes("Today's date and time:");
  const trimTest = trimHistoryWithSummary(
    Array.from({ length: 18 }, (_, i) => ({ role: i % 2 === 0 ? "user" : "assistant", content: `Message ${i}` })),
    { maxRecent: 8 }
  );
  const routesCorrectly =
    selectGroqModels({ query: "hi", mode: "fast" })[0] === "openai/gpt-oss-20b" &&
    selectGroqModels({ query: "Design a distributed consensus algorithm step by step derivation", mode: "think" })[0] === "openai/gpt-oss-120b";
  if (hasBio && trimTest.length === 9 && trimTest[0].role === "system" && routesCorrectly) {
    console.log("PASS unit_core: systemPrompt+datetime, history summary trimming, and 20B/120B routing");
    passed++;
  } else {
    console.log("FAIL unit_core:", { hasBio, trimLen: trimTest.length, routesCorrectly });
    failed++;
  }

  console.log(`\n=== PART 5: RUNNING ${PROMPTS.length} TEXT PROMPTS ===`);
  // Interleave search and non-search prompts to stay cleanly under Groq Free Tier 8,000 TPM
  const searchPrompts = PROMPTS.filter((p) => p.expectSearch);
  const nonSearchPrompts = PROMPTS.filter((p) => !p.expectSearch);
  const orderedPrompts = [];
  const maxLen = Math.max(searchPrompts.length, nonSearchPrompts.length);
  for (let i = 0; i < maxLen; i++) {
    if (i < searchPrompts.length) orderedPrompts.push(searchPrompts[i]);
    const chunkSize = Math.ceil(nonSearchPrompts.length / Math.max(1, searchPrompts.length));
    for (let j = 0; j < chunkSize; j++) {
      const idx = i * chunkSize + j;
      if (idx < nonSearchPrompts.length) orderedPrompts.push(nonSearchPrompts[idx]);
    }
  }

  let firstSearchForCache = searchPrompts[0] || searchPrompts[1];
  for (const tc of orderedPrompts) {
    if (tc.expectSearch) await new Promise((r) => setTimeout(r, 11_000));
    const decision = shouldUseWebSearch(tc.prompt);
    const classifierOk = decision.useSearch === tc.expectSearch;
    const out = await callChatSSE(baseUrl, guestToken, {
      messages: [{ role: "user", content: tc.prompt }],
      mode: tc.expectSearch ? "think" : "fast",
      fast: !tc.expectSearch,
    });

    const matchOk = !tc.mustMatchRegex || new RegExp(tc.mustMatchRegex, "i").test(out.fullText);
    const notMatchOk = !tc.mustNotMatchRegex || !new RegExp(tc.mustNotMatchRegex, "i").test(out.fullText);
    const sourcesOk = !tc.expectSources || out.sources.length > 0;
    const nonEmpty = out.fullText.length > 5 && !out.errorMsg;

    const ok = out.status === 200 && nonEmpty && classifierOk && matchOk && notMatchOk && sourcesOk;
    if (ok) passed++;
    else failed++;

    console.log(
      `${ok ? "PASS" : "FAIL"} [${tc.id}] (${tc.category}) search=${decision.useSearch}/${tc.expectSearch} sources=${out.sources.length} first=${out.firstTokenMs}ms total=${out.totalMs}ms` +
        (ok ? "" : ` -> len=${out.fullText.length} err=${out.errorMsg} matchOk=${matchOk} notMatchOk=${notMatchOk} sample=${JSON.stringify(out.fullText.slice(0, 140))}`)
    );
    results.push({ id: tc.id, category: tc.category, ok, firstTokenMs: out.firstTokenMs, totalMs: out.totalMs, sources: out.sources.length, searchTriggered: decision.useSearch });
    await new Promise((r) => setTimeout(r, 1500));
  }

  // Verify 10-min search cache hit speed on repeated search query
  const cachedProbe = await callChatSSE(baseUrl, guestToken, {
    messages: [{ role: "user", content: firstSearchForCache.prompt }],
    mode: "think",
    fast: false,
  });
  const cacheOk = cachedProbe.status === 200 && cachedProbe.totalMs < 1500 && cachedProbe.fullText.length > 10;
  if (cacheOk) passed++;
  else failed++;
  console.log(`${cacheOk ? "PASS" : "FAIL"} [cache_hit] repeated search served in ${cachedProbe.totalMs}ms (sources=${cachedProbe.sources.length})`);

  console.log(`\n=== PART 5: RUNNING ${PHOTO_CASES.length} PHOTO + SEARCH CASES ===`);
  for (const pc of PHOTO_CASES) {
    await new Promise((r) => setTimeout(r, 15_000));
    const imgPath = path.join(FIXTURES_DIR, pc.file);
    const b64 = fs.readFileSync(imgPath).toString("base64");
    const dataUrl = `data:image/jpeg;base64,${b64}`;
    const out = await callChatSSE(baseUrl, guestToken, {
      messages: [
        {
          role: "user",
          content: pc.question,
          attachments: [{ name: pc.file, type: "image/jpeg", dataUrl }],
        },
      ],
      mode: "think",
      fast: false,
    });
    const matchOk = new RegExp(pc.mustMatchRegex, "i").test(out.fullText);
    const confOk = !pc.expectConfidence || /\*{0,2}confidence\*{0,2}\s*:?\s*\*{0,2}\s*(high|medium|low)/i.test(out.fullText);
    const srcsOk = !pc.expectSources || out.sources.length > 0;
    const ok = out.status === 200 && out.fullText.length > 30 && matchOk && confOk && srcsOk;
    if (ok) passed++;
    else failed++;

    console.log(
      `${ok ? "PASS" : "FAIL"} [${pc.id}] statuses=[${out.statuses.join("->")}] sources=${out.sources.length} first=${out.firstTokenMs}ms total=${out.totalMs}ms` +
        (ok ? "" : ` -> matchOk=${matchOk} confOk=${confOk} srcsOk=${srcsOk} sample=${JSON.stringify(out.fullText.slice(0, 180))}`)
    );
    results.push({ id: pc.id, category: "photo", ok, firstTokenMs: out.firstTokenMs, totalMs: out.totalMs, sources: out.sources.length });
    await new Promise((r) => setTimeout(r, 4500));
  }

  fs.writeFileSync(path.join(ROOT, "tests", "last_results.json"), JSON.stringify({ timestamp: new Date().toISOString(), passed, failed, results }, null, 2));
  console.log(`\nPART 5 SUMMARY: ${passed} PASSED, ${failed} FAILED (Total ${passed + failed})`);
  server.close();
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
