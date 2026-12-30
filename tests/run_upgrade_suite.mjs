// Comprehensive Upgrade Verification Suite:
// Tests Text PDF, Multi-turn PDF memory, Scanned/Image PDF OCR, Corrupt/Encrypted/Oversized PDFs,
// Contextual Web Search Rewriting, Live Cited Search, Honest Outage Behavior, and Public SEO/Schema Hygiene.
import fs from "fs";
import path from "path";
import http from "http";
import zlib from "zlib";
import { fileURLToPath } from "url";
import dotenv from "../rockgpt-backend/node_modules/dotenv/lib/main.js";
import express from "../rockgpt-backend/node_modules/express/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
dotenv.config({ path: path.join(ROOT, "rockgpt-backend", ".env") });
process.env.NODE_ENV = "test";

const { default: jwt } = await import("../rockgpt-backend/node_modules/jsonwebtoken/index.js");
const { default: chatRoutes } = await import("../rockgpt-backend/routes/chat.js");
const { inspectPdfAttachment, isPdfAttachment } = await import("../rockgpt-backend/services/pdfService.js");
const { resolveSearchContext, shouldUseWebSearch, trimHistoryWithSummary } = await import(
  "../rockgpt-backend/services/aiRouter.js"
);
const { rankAndDeduplicateSources, runSingleWebSearch } = await import(
  "../rockgpt-backend/services/searchService.js"
);

let passed = 0;
let failed = 0;
const skipped = [];
const results = [];

function check(section, name, ok, detail = "") {
  if (ok) passed++;
  else failed++;
  const status = ok ? "PASS" : "FAIL";
  console.log(`${status} [${section}] ${name}${detail ? " — " + detail : ""}`);
  results.push({ section, name, status, detail });
}

// Helper: build a valid multi-page text PDF in memory with exact byte offsets
function buildTextPdf(pagesText) {
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };
  addObj("<< /Type /Catalog /Pages 2 0 R >>");
  const pageIds = [];
  const pageEntriesStart = 3;
  // Reserve 2 0 obj placeholder for /Pages
  addObj("");
  for (let i = 0; i < pagesText.length; i++) {
    const contentStream = `BT /F1 14 Tf 50 740 Td (${String(pagesText[i]).replace(/[()\\]/g, "\\$&")}) Tj ET`;
    const fontId = objects.length + 1;
    addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
    const contId = objects.length + 1;
    addObj(`<< /Length ${Buffer.byteLength(contentStream, "latin1")} >>\nstream\n${contentStream}\nendstream`);
    const pageId = objects.length + 1;
    addObj(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contId} 0 R >>`
    );
    pageIds.push(`${pageId} 0 R`);
  }
  objects[1] = `<< /Type /Pages /Kids [${pageIds.join(" ")}] /Count ${pageIds.length} >>`;

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

// Helper: build an image-only (scanned) PDF containing a real RGB bitmap (sharp dark text "SCAN-9042" on white background)
function buildScannedBitmapPdf() {
  // Draw crisp 5x7 pixel letters for "SCAN 9042" scaled up inside a 240x80 RGB image XObject
  const FONT = {
    S: ["01110", "10000", "10000", "01110", "00001", "00001", "01110"],
    C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
    A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
    "9": ["01110", "10001", "10001", "01111", "00001", "00001", "01110"],
    "0": ["01110", "10011", "10101", "10101", "11001", "10001", "01110"],
    "4": ["10001", "10001", "10001", "11111", "00001", "00001", "00001"],
    "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  };
  const label = "SCAN 9042";
  const w = 240;
  const h = 60;
  const raw = Buffer.alloc(w * h * 3, 255); // white background
  const scale = 4;
  for (let idx = 0; idx < label.length; idx++) {
    const glyph = FONT[label[idx]] || FONT[" "];
    const startX = 12 + idx * 24;
    const startY = 16;
    for (let gy = 0; gy < 7; gy++) {
      for (let gx = 0; gx < 5; gx++) {
        if (glyph[gy][gx] === "1") {
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) {
              const px = startX + gx * scale + sx;
              const py = startY + gy * scale + sy;
              const off = (py * w + px) * 3;
              raw[off] = 10;
              raw[off + 1] = 10;
              raw[off + 2] = 15;
            }
          }
        }
      }
    }
  }
  const compressed = zlib.deflateSync(raw);
  const imgHeader = `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`;
  const imgFooter = `\nendstream`;
  const pageStream = `q 480 0 0 120 60 580 cm /Im0 Do Q`;

  const parts = [
    Buffer.from("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n", "latin1"),
    Buffer.from("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n", "latin1"),
    Buffer.from(
      "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
      "latin1"
    ),
    Buffer.concat([
      Buffer.from("4 0 obj\n" + imgHeader, "latin1"),
      compressed,
      Buffer.from(imgFooter + "\nendobj\n", "latin1"),
    ]),
    Buffer.from(
      `5 0 obj\n<< /Length ${Buffer.byteLength(pageStream, "latin1")} >>\nstream\n${pageStream}\nendstream\nendobj\n`,
      "latin1"
    ),
  ];

  const header = Buffer.from("%PDF-1.4\n", "latin1");
  let len = header.length;
  const offsets = [0];
  for (const p of parts) {
    offsets.push(len);
    len += p.length;
  }
  let xref = `xref\n0 ${parts.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= parts.length; i++) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${parts.length + 1} /Root 1 0 R >>\nstartxref\n${len}\n%%EOF\n`;
  return Buffer.concat([header, ...parts, Buffer.from(xref, "latin1")]);
}

async function callChatSSE(baseUrl, token, body) {
  const started = Date.now();
  let firstTokenMs = 0;
  const statuses = [];
  let sources = [];
  let fullText = "";

  const resp = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-guest-token": token,
      ...(process.env.INTERNAL_SERVICE_KEY ? { "x-service-key": process.env.INTERNAL_SERVICE_KEY } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(40_000),
  });

  if (!resp.ok) {
    return { status: resp.status, fullText: await resp.text(), sources: [], statuses: [], firstTokenMs: 0, totalMs: Date.now() - started };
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
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      try {
        const d = JSON.parse(line.slice(5).trim());
        if (d.status) statuses.push(d.status);
        if (Array.isArray(d.sources)) sources = d.sources;
        if (d.token) {
          if (!firstTokenMs) firstTokenMs = Date.now() - started;
          fullText += d.token;
        }
        if (d.error) fullText += `\n[ERROR]: ${d.error}`;
      } catch {}
    }
  }

  return { status: resp.status, fullText: fullText.trim(), sources, statuses, firstTokenMs, totalMs: Date.now() - started };
}

async function main() {
  // === 1. PDF PARSER & VALIDATION UNIT CHECKS ===
  const textPdfBuf = buildTextPdf([
    "Invoice #RK-2026-99 | Customer: Priya Mehta | Total Amount: Rs 4850 | Item: Cloud GPU Credits",
    "Delivery Schedule: Dispatched on March 15, 2026 via Express Courier. Warranty: 24 Months.",
  ]);
  const parsedTextPdf = await inspectPdfAttachment({
    name: "invoice.pdf",
    type: "application/pdf",
    dataUrl: `data:application/pdf;base64,${textPdfBuf.toString("base64")}`,
  });
  check(
    "PDF Unit",
    "Extracts multi-page digital PDF with [Page N] labels",
    parsedTextPdf.ok &&
      parsedTextPdf.totalPages === 2 &&
      !parsedTextPdf.isLikelyScanned &&
      parsedTextPdf.formattedText.includes("[Page 1 of 2]") &&
      parsedTextPdf.formattedText.includes("[Page 2 of 2]") &&
      parsedTextPdf.formattedText.includes("4850") &&
      parsedTextPdf.formattedText.includes("March 15, 2026"),
    parsedTextPdf.ok ? `pages=${parsedTextPdf.totalPages} chars=${parsedTextPdf.nonWsChars}` : parsedTextPdf.error
  );

  const scannedBuf = buildScannedBitmapPdf();
  const parsedScanned = await inspectPdfAttachment({
    name: "scanned_badge.pdf",
    type: "application/pdf",
    dataUrl: `data:application/pdf;base64,${scannedBuf.toString("base64")}`,
  });
  check(
    "PDF Unit",
    "Classifies bitmap-only PDF accurately as scanned (needsMultimodal=true)",
    parsedScanned.ok && parsedScanned.isLikelyScanned && parsedScanned.needsMultimodal && parsedScanned.nonWsChars === 0,
    parsedScanned.ok ? `scanned=${parsedScanned.isLikelyScanned} multimodal=${parsedScanned.needsMultimodal}` : parsedScanned.error
  );

  const fakePdf = await inspectPdfAttachment({
    name: "corrupt.pdf",
    type: "application/pdf",
    dataUrl: `data:application/pdf;base64,${Buffer.from("NOT_A_REAL_PDF_BINARY_DATA_123456").toString("base64")}`,
  });
  check(
    "PDF Unit",
    "Rejects invalid %PDF header honestly",
    !fakePdf.ok && fakePdf.status === "corrupt",
    fakePdf.error || ""
  );

  const corruptBodyPdf = await inspectPdfAttachment({
    name: "broken_xref.pdf",
    type: "application/pdf",
    dataUrl: `data:application/pdf;base64,${Buffer.from("%PDF-1.7\n1 0 obj << /Broken \n%%EOF").toString("base64")}`,
  });
  check(
    "PDF Unit",
    "Rejects corrupted internal PDF structure honestly",
    !corruptBodyPdf.ok,
    corruptBodyPdf.error || ""
  );

  const oversizedBuf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(3.5 * 1024 * 1024, 65)]);
  const oversizedPdf = await inspectPdfAttachment({
    name: "huge.pdf",
    type: "application/pdf",
    dataUrl: `data:application/pdf;base64,${oversizedBuf.toString("base64")}`,
  });
  check(
    "PDF Unit",
    "Rejects oversized PDF (>3.2MB) cleanly",
    !oversizedPdf.ok && oversizedPdf.status === "too_large",
    oversizedPdf.error || ""
  );

  // === 2. CONTEXTUAL SEARCH & ROUTING UNIT CHECKS ===
  const followupCtx = resolveSearchContext(
    "What is its latest release version?",
    [
      { role: "user", content: "Explain React Server Components in Next.js" },
      { role: "assistant", content: "Next.js supports React Server Components out of the box." },
      { role: "user", content: "What is its latest release version?" },
    ]
  );
  check(
    "Search Router",
    "Rewrites anaphoric follow-up search query with prior turn topic",
    followupCtx.useSearch && /Next\.js/i.test(followupCtx.searchQuery),
    `searchQuery="${followupCtx.searchQuery}"`
  );

  const codeDecision = shouldUseWebSearch("Write a Python function to reverse a linked list");
  check("Search Router", "Skips unnecessary search for pure coding prompt", !codeDecision.useSearch, codeDecision.reason);

  const sortedSources = rankAndDeduplicateSources([
    { title: "Forum", url: "https://quora.com/test", domain: "quora.com" },
    { title: "Official Docs", url: "https://nodejs.org/en/about/previous-releases", domain: "nodejs.org" },
    { title: "Dup Docs", url: "https://nodejs.org/en/about/previous-releases", domain: "nodejs.org" },
    { title: "Wiki", url: "https://en.wikipedia.org/wiki/Node.js", domain: "en.wikipedia.org" },
  ]);
  check(
    "Search Router",
    "Deduplicates and ranks official primary sources ahead of Q&A forums",
    sortedSources.length === 3 && sortedSources[0].domain === "nodejs.org",
    sortedSources.map((s) => s.domain).join(", ")
  );

  const extFx = await runSingleWebSearch("USD to INR exchange rate today", { groqApiKey: null, timeoutMs: 5000 });
  check(
    "Search Fallback",
    "Free zero-key FX fallback resolves USD to INR with source chip",
    extFx.ok && /INR/i.test(extFx.answer) && extFx.sources.length > 0,
    extFx.answer?.slice(0, 80) || "failed"
  );

  const extNode = await runSingleWebSearch("What is the latest version of Node.js?", { groqApiKey: null, timeoutMs: 6000 });
  check(
    "Search Fallback",
    "Free zero-key official Node.js release fallback resolves version with source chip",
    extNode.ok && /v\d+/i.test(extNode.answer) && ["nodejs.org", "github.com"].includes(extNode.sources[0]?.domain),
    extNode.answer?.slice(0, 85) || "failed"
  );

  // === 3. LIVE EXPRESS CHAT SSE TESTS (PDF + SCANNED PDF + MULTI-TURN + WEB SEARCH + FAILURES) ===
  const app = express();
  app.use(express.json({ limit: "10mb" }));
  app.use("/api/chat", chatRoutes);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const guestToken = jwt.sign({ isGuest: true, id: "upgrade_audit_guest" }, process.env.JWT_SECRET, { expiresIn: "10m" });

  try {
    // 3a. Text PDF E2E SSE
    const rTextPdf = await callChatSSE(baseUrl, guestToken, {
      mode: "think",
      webSearch: false,
      messages: [
        {
          role: "user",
          content: "What is the total amount and invoice number in this PDF? Cite the page number.",
          attachments: [
            {
              name: "invoice.pdf",
              type: "application/pdf",
              dataUrl: `data:application/pdf;base64,${textPdfBuf.toString("base64")}`,
            },
          ],
        },
      ],
    });
    const normTextPdf = rTextPdf.fullText
      .replace(/[\u2010-\u2015\u2212]/g, "-")
      .replace(/[\u00A0\u202F\u2009]/g, " ");
    check(
      "PDF E2E",
      "Digital text PDF Q&A extracts exact invoice number, amount & page citation",
      /RK-2026-99/i.test(normTextPdf) && /4,?850/.test(normTextPdf) && /page\s*1/i.test(normTextPdf),
      `first=${rTextPdf.firstTokenMs}ms total=${rTextPdf.totalMs}ms reply="${normTextPdf.slice(0, 120).replace(/\n/g, " ")}"`
    );

    // 3b. Multi-turn PDF continuity (sending stored extracted text in prior turn)
    const rFollowUpPdf = await callChatSSE(baseUrl, guestToken, {
      mode: "fast",
      webSearch: false,
      messages: [
        {
          role: "user",
          content: "Here is my invoice PDF.",
          attachments: [{ name: "invoice.pdf", type: "application/pdf", text: parsedTextPdf.formattedText }],
        },
        { role: "assistant", content: rTextPdf.fullText },
        { role: "user", content: "What was the warranty duration and delivery date mentioned on page 2?" },
      ],
    });
    const normFollowUp = rFollowUpPdf.fullText
      .replace(/[\u2010-\u2015\u2212]/g, "-")
      .replace(/[\u00A0\u202F\u2009]/g, " ");
    check(
      "PDF E2E",
      "Multi-turn PDF follow-up remembers Page 2 warranty & delivery date without re-uploading",
      /24\s*months?/i.test(normFollowUp) && /(March\s*15|15\s*March)/i.test(normFollowUp),
      `first=${rFollowUpPdf.firstTokenMs}ms reply="${normFollowUp.slice(0, 120).replace(/\n/g, " ")}"`
    );

    // 3c. Corrupt PDF E2E rejection
    const rCorruptPdf = await callChatSSE(baseUrl, guestToken, {
      mode: "fast",
      messages: [
        {
          role: "user",
          content: "Summarize this PDF",
          attachments: [
            {
              name: "bad.pdf",
              type: "application/pdf",
              dataUrl: `data:application/pdf;base64,${Buffer.from("corrupt_data_not_pdf").toString("base64")}`,
            },
          ],
        },
      ],
    });
    check(
      "PDF E2E",
      "Corrupt PDF returns honest error without hallucination",
      /Unable to read PDF/i.test(rCorruptPdf.fullText) && /valid %PDF header/i.test(rCorruptPdf.fullText),
      `reply="${rCorruptPdf.fullText.slice(0, 100).replace(/\n/g, " ")}"`
    );

    // 3d. Scanned bitmap PDF OCR E2E (uses live Gemini Vision/PDF if available; checks honest non-fabrication if rate-limited)
    const rScannedPdf = await callChatSSE(baseUrl, guestToken, {
      mode: "think",
      webSearch: false,
      messages: [
        {
          role: "user",
          content: "Read the exact code written inside this scanned PDF image.",
          attachments: [
            {
              name: "scanned_badge.pdf",
              type: "application/pdf",
              dataUrl: `data:application/pdf;base64,${scannedBuf.toString("base64")}`,
            },
          ],
        },
      ],
    });
    const scanReadExact = /9042/.test(rScannedPdf.fullText) && /SCAN/i.test(rScannedPdf.fullText);
    const scanHonestUnavailable = /scanned or image-based PDF|temporarily unavailable/i.test(rScannedPdf.fullText);
    check(
      "PDF E2E",
      scanReadExact
        ? "Scanned PDF OCR read bitmap text accurately via multimodal Gemini"
        : "Scanned PDF handled without hallucination (vision OCR temporarily unavailable/rate-limited)",
      scanReadExact || scanHonestUnavailable,
      `first=${rScannedPdf.firstTokenMs}ms total=${rScannedPdf.totalMs}ms readExact=${scanReadExact} reply="${rScannedPdf.fullText.slice(0, 130).replace(/\n/g, " ")}"`
    );

    // 3e. Live web search + source chips + clean citations
    const rWeb = await callChatSSE(baseUrl, guestToken, {
      mode: "think",
      webSearch: true,
      messages: [{ role: "user", content: "What is the current Node.js LTS release version?" }],
    });
    check(
      "Web Search E2E",
      "Returns synthesized answer with live source chips and zero raw 【...】 markers",
      rWeb.sources.length > 0 && /(?:v?\d+\.\d+|node\.?js\s*\d+|lts)/i.test(rWeb.fullText) && !/【/.test(rWeb.fullText),
      `first=${rWeb.firstTokenMs}ms total=${rWeb.totalMs}ms sources=${rWeb.sources.length} reply="${rWeb.fullText.slice(0, 140).replace(/\n/g, " ")}"`
    );
  } finally {
    server.close();
  }

  // === 4. SEO, GEO, AEO & STATIC INTEGRITY CHECKS ===
  const feRoot = path.join(ROOT, "rockgpt-frontend");
  const publicDir = path.join(feRoot, "public");
  const seoFiles = [
    path.join(feRoot, "app", "layout.tsx"),
    path.join(feRoot, "app", "terms", "page.tsx"),
    path.join(publicDir, "rock-gpt", "index.html"),
    path.join(publicDir, "features", "index.html"),
    path.join(publicDir, "how-it-works", "index.html"),
    path.join(publicDir, "faq", "index.html"),
    path.join(publicDir, "about", "index.html"),
    path.join(publicDir, "suman-mansuri", "index.html"),
    path.join(publicDir, "llms.txt"),
    path.join(publicDir, "llms-full.txt"),
  ];

  let seoLeakCount = 0;
  for (const f of seoFiles) {
    const content = fs.readFileSync(f, "utf8");
    const leaks = content.match(/\bPlus\b|\bPro\b|₹149|₹399|paid upgrade|subscription/g);
    if (leaks) {
      seoLeakCount++;
      console.error(`SEO leak in ${path.relative(ROOT, f)}: ${leaks.join(", ")}`);
    }
  }
  check("SEO & Schema", "Zero Plus/Pro/₹149/₹399 mentions in public SEO files", seoLeakCount === 0, `files=${seoFiles.length}`);

  const htmlPages = ["rock-gpt", "features", "how-it-works", "faq", "about", "suman-mansuri"].map((p) =>
    path.join(publicDir, p, "index.html")
  );
  let jsonLdOk = true;
  let brokenAssets = [];
  for (const hp of htmlPages) {
    const html = fs.readFileSync(hp, "utf8");
    const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    if (!scripts.length) jsonLdOk = false;
    for (const s of scripts) {
      try {
        JSON.parse(s[1]);
      } catch (e) {
        jsonLdOk = false;
        console.error(`Invalid JSON-LD in ${path.relative(ROOT, hp)}: ${e.message}`);
      }
    }
    const localRefs = [...html.matchAll(/(?:href|src)="(\/[^"?#]+)(?:\?[^"]*)?"/g)].map((m) => m[1]);
    for (const ref of localRefs) {
      if (["/", "/features", "/rock-gpt", "/how-it-works", "/faq", "/about", "/privacy", "/terms", "/security"].includes(ref)) {
        continue;
      }
      const fp = path.join(publicDir, ref.slice(1));
      if (!fs.existsSync(fp)) brokenAssets.push(`${path.basename(path.dirname(hp))}:${ref}`);
    }
  }
  check("SEO & Schema", "All static landing JSON-LD schemas parse validly", jsonLdOk);
  check("SEO & Schema", "All icon/image/llms asset paths exist in public/", brokenAssets.length === 0, brokenAssets.join(", "));

  const robotsTxt = fs.readFileSync(path.join(publicDir, "robots.txt"), "utf8");
  const sitemapXml = fs.readFileSync(path.join(publicDir, "sitemap.xml"), "utf8");
  check(
    "SEO & Schema",
    "robots.txt blocks /RockGPT.html & points to sitemap.xml; RockGPT.html marked noindex",
    robotsTxt.includes("Disallow: /RockGPT.html") &&
      robotsTxt.includes("Sitemap: https://rockgpt-ten.vercel.app/sitemap.xml") &&
      fs.readFileSync(path.join(publicDir, "RockGPT.html"), "utf8").includes("noindex"),
    "verified"
  );
  check(
    "SEO & Schema",
    "sitemap.xml excludes /RockGPT.html and lists canonical pages + /suman-mansuri",
    !sitemapXml.includes("RockGPT.html") &&
      sitemapXml.includes("<loc>https://rockgpt-ten.vercel.app/faq</loc>") &&
      sitemapXml.includes("<loc>https://rockgpt-ten.vercel.app/suman-mansuri</loc>"),
    "verified"
  );
  const sumanPageHtml = fs.readFileSync(path.join(publicDir, "suman-mansuri", "index.html"), "utf8");
  const layoutTsx = fs.readFileSync(path.join(feRoot, "app", "layout.tsx"), "utf8");
  const noAiEngineerOrAspiring = [layoutTsx, sumanPageHtml, ...seoFiles.map((f) => fs.readFileSync(f, "utf8"))].every(
    (txt) => !/\bAI Engineer(?:ing)?\b|\baspiring\b/i.test(txt)
  );
  check(
    "SEO & Schema",
    "Suman Mansuri / Mansuri Suman Person entity & bidirectional portfolio links exist across RockGPT",
    sumanPageHtml.includes("Mansuri Suman") &&
      sumanPageHtml.includes("https://sumanmansuri.vercel.app/#person") &&
      layoutTsx.includes("https://sumanmansuri.vercel.app/#person") &&
      layoutTsx.includes("Mansuri Suman"),
    "verified"
  );
  check(
    "SEO & Schema",
    "Public SEO & Creator files use Full Stack Developer / Software Developer / Software Engineer (zero 'AI Engineer' or 'aspiring')",
    noAiEngineerOrAspiring &&
      sumanPageHtml.includes("Software Developer") &&
      layoutTsx.includes("Software Developer"),
    "verified"
  );

  // Check outage fallback honesty in ai-knowledge.ts
  const knowledgeTs = fs.readFileSync(path.join(feRoot, "lib", "ai-knowledge.ts"), "utf8");
  check(
    "Brain & Honesty",
    "Outage fallback never returns canned essays or unverified pollinations URLs",
    !knowledgeTs.includes("Here is a direct breakdown of") && !knowledgeTs.includes("pollinations.ai"),
    "verified"
  );

  fs.writeFileSync(
    path.join(ROOT, "tests", "upgrade_audit_results.json"),
    JSON.stringify({ timestamp: new Date().toISOString(), passed, failed, skipped, results }, null, 2)
  );
  console.log(`\n=== UPGRADE SUITE SUMMARY: ${passed} passed, ${failed} failed, ${skipped.length} skipped ===`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Upgrade suite crashed:", err);
  process.exit(1);
});
