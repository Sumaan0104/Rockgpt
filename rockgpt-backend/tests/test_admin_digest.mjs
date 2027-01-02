import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "../.env") });

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key-rockgpt-123456";
process.env.ADMIN_SECRET = process.env.ADMIN_SECRET || "2d88c438e89b1542f0424c76bd10264076b4a792d63f6580e8646c705ef7dd9f";

const { default: app } = await import("../server.js");
const { getPromptOfTheDay, buildDailyDigestHtml, DAILY_PROMPTS } = await import("../services/digestService.js");

let server;
let serverUrl;

function startTestServer() {
  return new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      serverUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
}

function stopTestServer() {
  return new Promise((resolve) => {
    if (server) server.close(resolve);
    else resolve();
  });
}

async function request(path, options = {}) {
  const url = `${serverUrl}${path}`;
  const res = await fetch(url, options);
  let body = null;
  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    body = await res.json().catch(() => null);
  } else if (contentType.includes("text/")) {
    body = await res.text().catch(() => null);
  }
  return { status: res.status, headers: res.headers, body };
}

let passedCount = 0;
let failedCount = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`  ✓ ${message}`);
    passedCount++;
  } else {
    console.error(`  ✗ FAIL: ${message}`);
    failedCount++;
  }
}

async function runTests() {
  console.log("════════════════════════════════════════════════════════════");
  console.log("  ROCKGPT ADMIN DAILY DIGEST SUITE");
  console.log("════════════════════════════════════════════════════════════\n");

  await startTestServer();

  try {
    // 1. Template & Rotation Unit Checks
    console.log("[1] Unit Tests: Prompt of the Day & HTML Builder");
    const defaultPrompt = getPromptOfTheDay();
    assert(
      typeof defaultPrompt === "string" && defaultPrompt.length > 10,
      `Prompt of the day is valid string: "${defaultPrompt.substring(0, 40)}..."`
    );

    const customPrompt = "Build a scalable real-time neural pipeline with WebSockets.";
    const overridden = getPromptOfTheDay(customPrompt);
    assert(overridden === customPrompt, "Custom prompt override correctly respected");

    const html = buildDailyDigestHtml({
      user: { name: "Alex" },
      promptOfTheDay: customPrompt,
      proTip: "Use connection pooling for Redis.",
      ctaUrl: "https://rockgpt-ten.vercel.app",
    });
    assert(html.includes("Hi Alex,"), "HTML contains personalized greeting");
    assert(html.includes(customPrompt), "HTML contains prompt of the day");
    assert(html.includes("Use connection pooling for Redis."), "HTML contains custom pro tip");
    assert(html.includes("https://rockgpt-ten.vercel.app"), "HTML contains proper CTA link");

    // 2. Security: Legacy /api/admin routes are retired & stealth /suman-admin returns 404
    console.log("\n[2] Security: Retired /api/admin & stealth /suman-admin return 404");
    const unauthRes = await request("/api/admin/send-daily-digest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ users: [{ email: "test@example.com" }] }),
    });
    assert(unauthRes.status === 404, "Retired /api/admin/send-daily-digest returns HTTP 404");

    const stealthRes = await request("/suman-admin/api/overview");
    assert(stealthRes.status === 404, "Unknown browser /suman-admin/api/overview returns HTTP 404");
  } finally {
    await stopTestServer();
    try {
      const mongoose = (await import("mongoose")).default;
      await mongoose.disconnect();
    } catch {}
  }

  console.log("\n════════════════════════════════════════════════════════════");
  console.log(`  RESULTS: ${passedCount} PASSED, ${failedCount} FAILED`);
  console.log("════════════════════════════════════════════════════════════");

  if (failedCount > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

runTests();
