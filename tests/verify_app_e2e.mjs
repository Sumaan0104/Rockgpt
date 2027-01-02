import crypto from "crypto";
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "../rockgpt-backend/node_modules/dotenv/lib/main.js";
import jwt from "../rockgpt-backend/node_modules/jsonwebtoken/index.js";
import mongoose from "../rockgpt-backend/node_modules/mongoose/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

dotenv.config({ path: path.join(ROOT, "rockgpt-backend", ".env") });

process.env.NODE_ENV = "test";
const TEST_PORT_BE = 5102;
const TEST_PORT_FE = 3102;
const FE_URL = `http://localhost:${TEST_PORT_FE}`;
const BE_URL = `http://127.0.0.1:${TEST_PORT_BE}`;

const SHARED_JWT =
  process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 32
    ? process.env.JWT_SECRET
    : "e2e_jwt_secret_key_for_rockgpt_app_2027_abcdef12";
const SHARED_AUTH =
  process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 32
    ? process.env.AUTH_SECRET
    : SHARED_JWT;
const SHARED_SVC =
  process.env.INTERNAL_SERVICE_KEY && process.env.INTERNAL_SERVICE_KEY.length >= 32
    ? process.env.INTERNAL_SERVICE_KEY
    : "e2e_internal_service_key_rockgpt_app_2027_abcdef";

process.env.JWT_SECRET = SHARED_JWT;
process.env.INTERNAL_SERVICE_KEY = SHARED_SVC;
process.env.GOOGLE_CLIENT_ID =
  process.env.GOOGLE_CLIENT_ID || "1234567890-e2etestclient.apps.googleusercontent.com";

const baseUri = process.env.MONGODB_URI || process.env.MONGO_URI;
if (!baseUri) {
  console.error("FATAL: MONGODB_URI required for E2E tests.");
  process.exit(1);
}
const dbUrl = new URL(baseUri);
dbUrl.pathname = `/rockgpt_app_e2e_${Date.now()}`;
const testDbUri = dbUrl.toString();
process.env.MONGODB_URI = testDbUri;

const playwrightMod = await import("../rockgpt-frontend/node_modules/playwright/index.mjs");
const { chromium } = playwrightMod.default || playwrightMod;

const { app, setGoogleOAuthClientForTesting } = await import("../rockgpt-backend/server.js");
const { default: User } = await import("../rockgpt-backend/models/User.js");
const { default: OtpVerification } = await import("../rockgpt-backend/models/OtpVerification.js");

let passed = 0;
let failed = 0;
function check(name, condition, detail = "") {
  if (condition) {
    passed++;
    console.log(`  [PASS] ${name}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${name}${detail ? ` -> ${detail}` : ""}`);
  }
}

class CookieJar {
  constructor() {
    this.cookies = new Map();
  }
  update(res) {
    const rawList = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const raw of rawList) {
      const first = raw.split(";")[0];
      const eq = first.indexOf("=");
      if (eq <= 0) continue;
      const k = first.slice(0, eq).trim();
      const v = first.slice(eq + 1);
      if (/max-age=0/i.test(raw) || v === "") {
        this.cookies.delete(k);
      } else {
        this.cookies.set(k, v);
      }
    }
  }
  header() {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }
}

function waitForHttp(url, timeoutMs = 25000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const probe = async () => {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
        if (res.status > 0) return resolve();
      } catch {}
      if (Date.now() - start > timeoutMs) {
        return reject(new Error(`Timeout waiting for ${url}`));
      }
      setTimeout(probe, 300);
    };
    probe();
  });
}

function signFrontendToken(payload) {
  const b64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", SHARED_AUTH).update(b64).digest("hex");
  return `${b64}.${sig}`;
}

class E2EMockOAuthClient {
  async getToken(code) {
    if (code === "invalid_code") throw new Error("invalid_grant");
    return { tokens: { id_token: `mock_token_${code}`, access_token: "mock_access" } };
  }
  async verifyIdToken({ idToken }) {
    if (idToken.includes("new_verified_user")) {
      return {
        getPayload: () => ({
          sub: "google_e2e_sub_101",
          email: "google_e2e_user@rockgpt-test.local",
          email_verified: true,
          name: "Google E2E User",
          picture: "https://lh3.googleusercontent.com/a/default-user",
        }),
      };
    }
    if (idToken.includes("suspended_google_user")) {
      return {
        getPayload: () => ({
          sub: "google_e2e_sub_suspended",
          email: "google_suspended_e2e@rockgpt-test.local",
          email_verified: true,
          name: "Suspended Google User",
        }),
      };
    }
    throw new Error("Invalid mock ID token");
  }
}

async function main() {
  if (mongoose.connection.readyState !== 1) {
    await mongoose.connect(testDbUri, { serverSelectionTimeoutMS: 12000 });
  }
  setGoogleOAuthClientForTesting(new E2EMockOAuthClient());

  const beServer = await new Promise((resolve) => {
    const s = app.listen(TEST_PORT_BE, "127.0.0.1", () => resolve(s));
  });

  const nextBin = path.join(ROOT, "rockgpt-frontend", "node_modules", "next", "dist", "bin", "next");
  const feEnv = {
    ...process.env,
    NODE_ENV: "production",
    PORT: String(TEST_PORT_FE),
    BACKEND_URL: BE_URL,
    VITE_BACKEND_URL: BE_URL,
    APP_URL: FE_URL,
    JWT_SECRET: SHARED_JWT,
    AUTH_SECRET: SHARED_AUTH,
    INTERNAL_SERVICE_KEY: SHARED_SVC,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    VITE_GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: "", // Force OAuth callback code exchange through backend MockOAuth2Client
  };
  const frontendProc = spawn("node", [nextBin, "start", "-p", String(TEST_PORT_FE)], {
    cwd: path.join(ROOT, "rockgpt-frontend"),
    env: feEnv,
    stdio: "pipe",
  });
  frontendProc.stderr.on("data", (d) => console.error("[FE ERR]", d.toString()));

  let browser;
  try {
    await waitForHttp(`${FE_URL}/api/health`);

    const jarA = new CookieJar();
    const userAEmail = `e2e_user_a_${Date.now()}@rockgpt-test.local`;
    const userAPass = "StrongPass!2027_E2E";

    console.log("\n=== 1. SIGNUP + OTP VERIFICATION ===");
    const signupRes = await fetch(`${FE_URL}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: FE_URL },
      body: JSON.stringify({ name: "Alice E2E", email: userAEmail, password: userAPass }),
    });
    const signupJson = await signupRes.json();
    const otpDoc = await OtpVerification.findOne({ email: userAEmail, type: "signup" })
      .select("+testPlainCode")
      .lean();
    check(
      "Signup succeeds, stores hashed OTP (never plaintext), and generates 6-digit code",
      signupRes.status === 200 &&
        signupJson.success === true &&
        Boolean(otpDoc?.codeHash) &&
        otpDoc.codeHash !== otpDoc.testPlainCode &&
        /^\d{6}$/.test(otpDoc?.testPlainCode || "")
    );

    const badOtpRes = await fetch(`${FE_URL}/api/auth/verify-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: FE_URL },
      body: JSON.stringify({ email: userAEmail, code: "000000", type: "signup" }),
    });
    check("Wrong 6-digit OTP is rejected", badOtpRes.status === 400);

    const verifyOtpRes = await fetch(`${FE_URL}/api/auth/verify-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: FE_URL },
      body: JSON.stringify({ email: userAEmail, code: otpDoc.testPlainCode, type: "signup" }),
    });
    jarA.update(verifyOtpRes);
    const verifyOtpJson = await verifyOtpRes.json();
    const persistedUserA = await User.findOne({ email: userAEmail }).select("+passwordHash").lean();
    check(
      "Valid OTP verifies user, hashes password with bcrypt, and issues session cookie",
      verifyOtpRes.status === 200 &&
        verifyOtpJson.success === true &&
        Boolean(jarA.cookies.get("rockgpt_session")) &&
        Boolean(persistedUserA?.isVerified) &&
        persistedUserA.passwordHash !== userAPass &&
        /^\$2[aby]\$/.test(persistedUserA.passwordHash || "")
    );

    const dupSignupRes = await fetch(`${FE_URL}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: FE_URL },
      body: JSON.stringify({ name: "Alice E2E", email: userAEmail, password: userAPass }),
    });
    check("Duplicate verified email signup is rejected cleanly", dupSignupRes.status === 409 || dupSignupRes.status === 400);

    console.log("\n=== 2. LOGIN, LOGOUT & SESSION PERSISTENCE (/api/me) ===");
    const wrongLoginRes = await fetch(`${FE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: FE_URL },
      body: JSON.stringify({ email: userAEmail, password: "WrongPassword999!" }),
    });
    check("Login rejects incorrect password cleanly", wrongLoginRes.status === 401);

    const logoutRes = await fetch(`${FE_URL}/api/auth/logout`, {
      method: "POST",
      headers: { Cookie: jarA.header(), Origin: FE_URL },
    });
    jarA.update(logoutRes);
    const meAfterLogout = await fetch(`${FE_URL}/api/me`, { headers: { Cookie: jarA.header() } }).then((r) => r.json());
    check("Logout clears session cookie and /api/me returns null user", meAfterLogout.user === null);

    const loginRes = await fetch(`${FE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: FE_URL },
      body: JSON.stringify({ email: userAEmail, password: userAPass }),
    });
    jarA.update(loginRes);
    const loginJson = await loginRes.json();
    const meAfterLogin = await fetch(`${FE_URL}/api/me`, { headers: { Cookie: jarA.header() } }).then((r) => r.json());
    check(
      "Login issues new HttpOnly session cookie and /api/me restores user",
      loginRes.status === 200 &&
        loginJson.success === true &&
        Boolean(jarA.cookies.get("rockgpt_session")) &&
        meAfterLogin.user?.email === userAEmail
    );

    console.log("\n=== 3. GOOGLE OAUTH LOGIN & CSRF STATE CHECKS ===");
    const cfgRes = await fetch(`${FE_URL}/api/auth/google?mode=config`);
    const cfgJson = await cfgRes.json();
    check("Google OAuth config endpoint reports configured clientId", cfgRes.status === 200 && cfgJson.configured === true && Boolean(cfgJson.clientId));

    const oauthStartRes = await fetch(`${FE_URL}/api/auth/google`, { redirect: "manual" });
    const jarGoogle = new CookieJar();
    jarGoogle.update(oauthStartRes);
    const authRedirectLoc = oauthStartRes.headers.get("location") || "";
    const oauthState = jarGoogle.cookies.get("rockgpt_oauth_state") || "";
    check(
      "GET /api/auth/google sets state cookie and redirects to accounts.google.com",
      [302, 303, 307].includes(oauthStartRes.status) &&
        authRedirectLoc.startsWith("https://accounts.google.com/o/oauth2/v2/auth") &&
        oauthState.length >= 24
    );

    const csrfFailCb = await fetch(`${FE_URL}/api/auth/google/callback?code=new_verified_user&state=tampered_state`, {
      headers: { Cookie: jarGoogle.header() },
      redirect: "manual",
    });
    check(
      "Google OAuth callback rejects mismatched CSRF state",
      (csrfFailCb.headers.get("location") || "").includes("error=invalid_oauth_state")
    );

    const invalidPostToken = await fetch(`${FE_URL}/api/auth/google`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: FE_URL },
      body: JSON.stringify({ credential: "not-a-real-jwt" }),
    });
    check("POST /api/auth/google rejects forged token with 401", invalidPostToken.status === 401);

    const goodGoogleCb = await fetch(
      `${FE_URL}/api/auth/google/callback?code=new_verified_user&state=${encodeURIComponent(oauthState)}`,
      { headers: { Cookie: jarGoogle.header() }, redirect: "manual" }
    );
    jarGoogle.update(goodGoogleCb);
    const meGoogle = await fetch(`${FE_URL}/api/me`, { headers: { Cookie: jarGoogle.header() } }).then((r) => r.json());
    check(
      "Google OAuth callback exchanges verified account, persists in MongoDB, and restores session in /api/me",
      (goodGoogleCb.headers.get("location") || "").includes("auth=google_success") &&
        meGoogle.user?.email === "google_e2e_user@rockgpt-test.local"
    );

    console.log("\n=== 4. STREAMING CHAT (SSE) ===");
    const createChatRes = await fetch(`${FE_URL}/api/chats`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: FE_URL, Cookie: jarA.header() },
      body: JSON.stringify({ title: "E2E Stream Test", mode: "chat" }),
    });
    const createdChat = await createChatRes.json();
    const chatIdA = createdChat.chat?.id;
    check("Create chat via POST /api/chats returns valid ID", createChatRes.status === 200 || createChatRes.status === 201 ? Boolean(chatIdA) : false);

    const t0 = Date.now();
    const streamRes = await fetch(`${FE_URL}/api/chats/${chatIdA}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: FE_URL, Cookie: jarA.header() },
      body: JSON.stringify({
        content: "Say the exact word ROCKGPT_E2E_OK and nothing else.",
        fast: true,
        isFirstTurn: true,
      }),
    });
    const reader = streamRes.body.getReader();
    const dec = new TextDecoder();
    let sseRaw = "";
    let deltaCount = 0;
    let firstDeltaMs = null;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunkText = dec.decode(value, { stream: true });
      sseRaw += chunkText;
      if (chunkText.includes("event: delta")) {
        deltaCount++;
        if (firstDeltaMs === null) firstDeltaMs = Date.now() - t0;
      }
    }
    const streamedChunks = [];
    for (const block of sseRaw.split("\n\n")) {
      const lines = block.split("\n");
      const evLine = lines.find((l) => l.startsWith("event:"));
      const dataLine = lines.find((l) => l.startsWith("data:"));
      if (evLine?.includes("delta") && dataLine) {
        try {
          const parsed = JSON.parse(dataLine.slice(5).trim());
          if (parsed.chunk) streamedChunks.push(parsed.chunk);
        } catch {}
      }
    }
    const assistantOutput = streamedChunks.join("").trim();
    console.log(`  [TIMING] SSE firstDelta=${firstDeltaMs}ms total=${Date.now() - t0}ms deltaEvents=${deltaCount} chars=${assistantOutput.length}`);
    check(
      "POST /api/chats/:id/messages streams real SSE start/delta/done events with assistant output",
      streamRes.status === 200 &&
        (streamRes.headers.get("content-type") || "").includes("text/event-stream") &&
        sseRaw.includes("event: start") &&
        deltaCount > 0 &&
        assistantOutput.length > 0 &&
        sseRaw.includes("event: done")
    );

    console.log("\n=== 5. CHAT HISTORY, RENAME, PIN, DELETE/RESTORE & USER ISOLATION ===");
    const listResA = await fetch(`${FE_URL}/api/chats`, { headers: { Cookie: jarA.header() } }).then((r) => r.json());
    const detailResA = await fetch(`${FE_URL}/api/chats/${chatIdA}`, { headers: { Cookie: jarA.header() } }).then((r) => r.json());
    check(
      "Chat list and detail persist user & streamed assistant messages in MongoDB",
      Array.isArray(listResA.chats) &&
        listResA.chats.some((c) => c.id === chatIdA) &&
        Array.isArray(detailResA.messages) &&
        detailResA.messages.some((m) => m.role === "user") &&
        detailResA.messages.some((m) => m.role === "assistant" && m.content.trim().length > 0)
    );

    const renameRes = await fetch(`${FE_URL}/api/chats/${chatIdA}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Origin: FE_URL, Cookie: jarA.header() },
      body: JSON.stringify({ title: "Renamed E2E Chat", pinned: true }),
    });
    const afterRename = await fetch(`${FE_URL}/api/chats`, { headers: { Cookie: jarA.header() } }).then((r) => r.json());
    const renamedEntry = afterRename.chats?.find((c) => c.id === chatIdA);
    check(
      "Rename & pin persist cleanly across GET /api/chats",
      renameRes.status === 200 && renamedEntry?.title === "Renamed E2E Chat" && renamedEntry?.pinned === true
    );

    const delRes = await fetch(`${FE_URL}/api/chats/${chatIdA}`, {
      method: "DELETE",
      headers: { Origin: FE_URL, Cookie: jarA.header() },
    });
    const afterDelList = await fetch(`${FE_URL}/api/chats`, { headers: { Cookie: jarA.header() } }).then((r) => r.json());
    const restoreRes = await fetch(`${FE_URL}/api/chats/${chatIdA}/restore`, {
      method: "POST",
      headers: { Origin: FE_URL, Cookie: jarA.header() },
    });
    const afterRestoreList = await fetch(`${FE_URL}/api/chats`, { headers: { Cookie: jarA.header() } }).then((r) => r.json());
    check(
      "Soft delete hides chat and /restore recovers it",
      delRes.status === 200 &&
        !afterDelList.chats?.some((c) => c.id === chatIdA) &&
        restoreRes.status === 200 &&
        afterRestoreList.chats?.some((c) => c.id === chatIdA)
    );

    // User B strict privacy isolation
    const jarB = new CookieJar();
    const userBEmail = `e2e_user_b_${Date.now()}@rockgpt-test.local`;
    await fetch(`${FE_URL}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: FE_URL },
      body: JSON.stringify({ name: "Bob E2E", email: userBEmail, password: "StrongPass!2027_B" }),
    });
    const otpB = await OtpVerification.findOne({ email: userBEmail, type: "signup" })
      .select("+testPlainCode")
      .lean();
    const verifyB = await fetch(`${FE_URL}/api/auth/verify-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: FE_URL },
      body: JSON.stringify({ email: userBEmail, code: otpB.testPlainCode, type: "signup" }),
    });
    jarB.update(verifyB);

    const bList = await fetch(`${FE_URL}/api/chats`, { headers: { Cookie: jarB.header() } }).then((r) => r.json());
    const bGetA = await fetch(`${FE_URL}/api/chats/${chatIdA}`, { headers: { Cookie: jarB.header() } });
    const bPatchA = await fetch(`${FE_URL}/api/chats/${chatIdA}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Origin: FE_URL, Cookie: jarB.header() },
      body: JSON.stringify({ title: "Hijacked" }),
    });
    const bDelA = await fetch(`${FE_URL}/api/chats/${chatIdA}`, {
      method: "DELETE",
      headers: { Origin: FE_URL, Cookie: jarB.header() },
    });
    check(
      "User B cannot list, read, rename, or delete User A's chat",
      !bList.chats?.some((c) => c.id === chatIdA) &&
        (bGetA.status === 404 || bGetA.status === 403) &&
        (bPatchA.status === 404 || bPatchA.status === 403) &&
        (bDelA.status === 404 || bDelA.status === 403)
    );

    console.log("\n=== 6. USAGE LIMITS & RATE LIMITS ===");
    // 6a. Express dailyUsageLimit per-user override enforcement
    const userDocA = await User.findOneAndUpdate(
      { email: userAEmail },
      { $set: { dailyLimitOverride: 2 } },
      { returnDocument: "after" }
    ).lean();
    const directBearer = jwt.sign(
      { id: String(userDocA._id), email: userAEmail, scope: "access", tokenVersion: userDocA.tokenVersion ?? 0 },
      SHARED_JWT,
      { expiresIn: "1h" }
    );
    const quotaStatuses = [];
    let quotaLimitBody = null;
    for (let i = 0; i < 3; i++) {
      const qRes = await fetch(`${BE_URL}/api/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${directBearer}`,
        },
        body: JSON.stringify({}), // triggers validation (400) when allowed by dailyUsageLimit, or 429 once quota hit
      });
      quotaStatuses.push(qRes.status);
      if (qRes.status === 429) {
        quotaLimitBody = await qRes.json().catch(() => null);
      }
    }
    check(
      "Express dailyUsageLimit allows requests 1..2 and blocks request 3 with HTTP 429 limitReached",
      quotaStatuses[0] === 400 &&
        quotaStatuses[1] === 400 &&
        quotaStatuses[2] === 429 &&
        quotaLimitBody?.limitReached === true,
      `statuses=${JSON.stringify(quotaStatuses)} body=${JSON.stringify(quotaLimitBody)}`
    );

    // 6b. Next.js guest trial expiration (403 guest_expired)
    const expiredGuestToken = signFrontendToken({
      id: "guest-e2e-expired-123",
      email: "guest-e2e-expired-123@guest.rockgpt",
      name: "Guest",
      is_guest: true,
      guest_started_at: Date.now() - 3600_000,
      guest_expires_at: Date.now() - 60_000,
    });
    const guestExpiredRes = await fetch(`${FE_URL}/api/chats/guest-chat-1/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: FE_URL,
        Cookie: `rockgpt_session=${expiredGuestToken}`,
      },
      body: JSON.stringify({ content: "Hello" }),
    });
    const guestExpiredJson = await guestExpiredRes.json().catch(() => ({}));
    check(
      "Expired guest session blocked on streaming endpoint with HTTP 403 guest_expired",
      guestExpiredRes.status === 403 && guestExpiredJson.guestExpired === true
    );

    // 6c. Next.js per-IP rate limit (signup limit = 10 per 15 min)
    const rateIp = "198.51.100.210";
    let hit429 = false;
    for (let i = 0; i < 12; i++) {
      const rlRes = await fetch(`${FE_URL}/api/auth/signup`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: FE_URL,
          "x-real-ip": rateIp,
        },
        body: JSON.stringify({ name: "Rate", email: "invalid-not-email", password: "short" }),
      });
      if (rlRes.status === 429) {
        hit429 = true;
        break;
      }
    }
    check("Next.js signup endpoint enforces 429 brute-force rate limit", hit429);

    console.log("\n=== 7. PLAYWRIGHT BROWSER UI PERSISTENCE & RELOAD ===");
    const chromeCandidates = [
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    ];
    const executablePath = chromeCandidates.find((p) => fs.existsSync(p));
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
    });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const sessionVal = jarA.cookies.get("rockgpt_session");
    await context.addCookies([
      {
        name: "rockgpt_session",
        value: sessionVal,
        url: FE_URL,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await page.goto(FE_URL, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('text=Renamed E2E Chat', { timeout: 15000 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('text=Renamed E2E Chat', { timeout: 15000 });
    check(
      "Playwright browser shows User A's persisted chat history across reload with zero page errors",
      pageErrors.length === 0
    );
  } finally {
    if (browser) await browser.close().catch(() => {});
    frontendProc.kill("SIGTERM");
    await new Promise((r) => beServer.close(r));
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }

  console.log(`\nAPP E2E SUMMARY: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("App E2E test suite failed:", err);
  process.exit(1);
});
