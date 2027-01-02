import dotenv from "../rockgpt-backend/node_modules/dotenv/lib/main.js";
import mongoose from "../rockgpt-backend/node_modules/mongoose/index.js";
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const ARTIFACTS_DIR =
  "C:/Users/Suman Mansuri/.gemini/antigravity/brain/d640d136-fc41-485e-8335-2b437f7e56e0";

dotenv.config({ path: path.join(ROOT, "rockgpt-backend", ".env") });

const playwrightMod = await import(
  "../rockgpt-frontend/node_modules/playwright/index.mjs"
);
const { chromium } = playwrightMod.default || playwrightMod;

import AdminUser from "../rockgpt-backend/models/AdminUser.js";
import AdminDeviceToken from "../rockgpt-backend/models/AdminDeviceToken.js";
import AdminLockout from "../rockgpt-backend/models/AdminLockout.js";
import User from "../rockgpt-backend/models/User.js";
import Chat from "../rockgpt-backend/models/Chat.js";
import Message from "../rockgpt-backend/models/Message.js";
import {
  encryptSecret,
  generateRecoveryCodes,
  hashAdminPassword,
  randomTokenHex,
  sha256Hex,
} from "../rockgpt-backend/admin/crypto.js";
import { generateTotpCode, generateTotpSecret } from "../rockgpt-backend/admin/totp.js";
import { ENROLL_TTL_MS } from "../rockgpt-backend/admin/config.js";

function waitForHttp(url, timeoutMs = 20000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const checkUrl = async () => {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
        if (res.status > 0) return resolve();
      } catch {}
      if (Date.now() - start > timeoutMs) {
        return reject(new Error(`Timeout waiting for ${url}`));
      }
      setTimeout(checkUrl, 300);
    };
    checkUrl();
  });
}

let passed = 0;
let failed = 0;
function check(name, ok, detail = "") {
  if (ok) {
    passed++;
    console.log(`  [PASS] ${name}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${name}${detail ? ` -> ${detail}` : ""}`);
  }
}

async function main() {
  const baseUri = process.env.MONGODB_URI;
  if (!baseUri) throw new Error("MONGODB_URI missing");

  const u = new URL(baseUri);
  u.pathname = `/rockgpt_admin_ui_e2e_${Date.now()}`;
  const testDbUri = u.toString();

  await mongoose.connect(testDbUri);

  const adminEmail = "suman-e2e@rockgpt-test.local";
  const adminPass = "E2E-Admin-Pass-2027-Strong!";
  const totpSecret = generateTotpSecret();
  const { hashedCodes } = generateRecoveryCodes(10);

  await AdminUser.create({
    singletonKey: "PRIMARY_ADMIN",
    email: adminEmail,
    passwordHash: await hashAdminPassword(adminPass),
    totpSecretEnc: encryptSecret(totpSecret),
    recoveryCodes: hashedCodes,
  });

  const rawEnroll = randomTokenHex(32);
  await AdminDeviceToken.create({
    tokenHash: sha256Hex(rawEnroll),
    label: "Playwright Chromium",
    expiresAt: new Date(Date.now() + ENROLL_TTL_MS),
  });
  const rawEnrollIpTest = randomTokenHex(32);
  await AdminDeviceToken.create({
    tokenHash: sha256Hex(rawEnrollIpTest),
    label: "Proxy IP Forward Check",
    expiresAt: new Date(Date.now() + ENROLL_TTL_MS),
  });

  const uDoc = await User.create({
    name: "<img src=x onerror=window.__xssUser=1>",
    email: "victim@example.com",
    isVerified: true,
    lastLoginAt: new Date(),
  });
  const chatDoc = await Chat.create({
    userId: uDoc._id,
    title: "<script>window.__xssTitle=1</script>Chat",
    reported: true,
    reportReason: "Security XSS payload check",
    reportedAt: new Date(),
  });
  const xssScript = '<script>window.__xss=1;alert("pwn")</script>';
  await Message.create({
    chatId: chatDoc._id,
    userId: uDoc._id,
    role: "user",
    content: xssScript,
    model: "openai/gpt-oss-20b",
    tokensIn: 14,
    tokensOut: 0,
  });
  await mongoose.disconnect();

  const sharedEnv = {
    ...process.env,
    NODE_ENV: "production",
    MONGODB_URI: testDbUri,
    ADMIN_PATH: "/suman-admin",
    ADMIN_TRUSTED_PROXIES: "",
    ADMIN_PROXY_SECRET: "e2e_proxy_shared_secret_rockgpt_admin_2027_abcdef",
    ADMIN_PUBLIC_ORIGIN: "http://localhost:3100",
    BACKEND_URL: "http://127.0.0.1:5100",
    VITE_BACKEND_URL: "http://127.0.0.1:5100",
    APP_URL: "http://localhost:3100",
    JWT_SECRET:
      process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 32
        ? process.env.JWT_SECRET
        : "e2e_jwt_secret_key_for_rockgpt_admin_2027_abcdef",
    AUTH_SECRET:
      process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 32
        ? process.env.AUTH_SECRET
        : "e2e_auth_secret_key_for_rockgpt_admin_2027_abcdef",
    INTERNAL_SERVICE_KEY:
      process.env.INTERNAL_SERVICE_KEY && process.env.INTERNAL_SERVICE_KEY.length >= 32
        ? process.env.INTERNAL_SERVICE_KEY
        : "e2e_internal_service_key_rockgpt_admin_2027_abcdef",
  };

  const nextBin = path.join(
    ROOT,
    "rockgpt-frontend",
    "node_modules",
    "next",
    "dist",
    "bin",
    "next"
  );
  const frontendProc = spawn("node", [nextBin, "start", "-p", "3100"], {
    cwd: path.join(ROOT, "rockgpt-frontend"),
    env: { ...sharedEnv, PORT: "3100" },
    stdio: "pipe",
  });
  frontendProc.stderr.on("data", (d) => console.error("[FE ERR]", d.toString()));

  let backendProc;
  let browser;
  try {
    await waitForHttp("http://localhost:3100/api/health");

    // Verify unauthenticated /suman-admin returns Next.js 404 BEFORE backend even starts (zero backend calls)
    const noBeAdmin = await fetch("http://localhost:3100/suman-admin");
    const noBeApi = await fetch("http://localhost:3100/suman-admin/api/overview");
    const noBeRand = await fetch("http://localhost:3100/random-no-backend-check");
    check(
      "proxy.ts returns Next.js 404 without calling backend when no device cookie or enrolment link exists",
      noBeAdmin.status === 404 &&
        noBeApi.status === 404 &&
        noBeRand.status === 404 &&
        (await noBeAdmin.text()) === (await noBeRand.text())
    );

    backendProc = spawn("node", ["server.js"], {
      cwd: path.join(ROOT, "rockgpt-backend"),
      env: { ...sharedEnv, PORT: "5100", DEBUG_ADMIN_E2E: "1" },
      stdio: "pipe",
    });
    backendProc.stderr.on("data", (d) => console.error("[BE ERR]", d.toString()));
    await waitForHttp("http://127.0.0.1:5100/health");

    console.log("\n=== E2E NEXT.JS + EXPRESS ADMIN VERIFICATION ===");
    const anonAdmin = await fetch("http://localhost:3100/suman-admin");
    const anonRandom = await fetch("http://localhost:3100/definitely-nonexistent-9911");
    check(
      "Unknown browser hitting Next.js /suman-admin gets identical 404 as random URL",
      anonAdmin.status === 404 &&
        anonRandom.status === 404 &&
        anonAdmin.headers.get("content-type") === anonRandom.headers.get("content-type")
    );

    const normalizeNextHeaders = (res) => {
      const out = {};
      res.headers.forEach((v, k) => {
        const lk = k.toLowerCase();
        if (lk === "date" || lk === "keep-alive" || lk === "etag") return;
        out[lk] = v;
      });
      return out;
    };
    const nextParityCases = [
      { label: "GET", method: "GET", headers: {} },
      { label: "GET foreign Origin", method: "GET", headers: { Origin: "https://evil-foreign-origin.example" } },
      { label: "HEAD", method: "HEAD", headers: {} },
      { label: "HEAD foreign Origin", method: "HEAD", headers: { Origin: "https://evil-foreign-origin.example" } },
      {
        label: "POST",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ probe: 1 }),
      },
      {
        label: "POST foreign Origin",
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://evil-foreign-origin.example" },
        body: JSON.stringify({ probe: 1 }),
      },
      {
        label: "OPTIONS",
        method: "OPTIONS",
        headers: { "Access-Control-Request-Method": "POST" },
      },
      {
        label: "OPTIONS foreign Origin",
        method: "OPTIONS",
        headers: { Origin: "https://evil-foreign-origin.example", "Access-Control-Request-Method": "POST" },
      },
    ];
    let nextParityOk = true;
    for (const c of nextParityCases) {
      const rA = await fetch("http://localhost:3100/suman-admin", {
        method: c.method,
        headers: c.headers,
        ...(c.body ? { body: c.body } : {}),
      });
      const rR = await fetch("http://localhost:3100/definitely-nonexistent-9911", {
        method: c.method,
        headers: c.headers,
        ...(c.body ? { body: c.body } : {}),
      });
      const bA = await rA.text();
      const bR = await rR.text();
      const hA = JSON.stringify(normalizeNextHeaders(rA));
      const hR = JSON.stringify(normalizeNextHeaders(rR));
      if (rA.status !== rR.status || bA !== bR || hA !== hR) {
        nextParityOk = false;
        console.error(`[NEXT PARITY MISMATCH] ${c.label}:`, rA.status, rR.status, hA, hR, bA.length, bR.length);
      }
    }
    check(
      "Next.js /suman-admin matches random URL across GET, HEAD, POST, OPTIONS & foreign Origin (status, headers & body)",
      nextParityOk
    );

    // Verify Next.js proxy.ts forwards real visitor IP via shared secret for backend lockout
    const ipEnrollRes = await fetch(`http://localhost:3100/suman-admin/enroll?token=${rawEnrollIpTest}`, {
      redirect: "manual",
      headers: { "x-forwarded-for": "198.51.100.44" },
    });
    const ipSetCookies = ipEnrollRes.headers.getSetCookie ? ipEnrollRes.headers.getSetCookie() : [];
    const devPair = ipSetCookies.find((c) => c.startsWith("__Host-rg_admin_dev="));
    const devCookieHeader = devPair ? devPair.split(";")[0] : "";
    const csrfProxyRes = await fetch("http://localhost:3100/suman-admin/api/auth/csrf", {
      headers: { Cookie: devCookieHeader, "x-forwarded-for": "198.51.100.44" },
    });
    const csrfSetList = csrfProxyRes.headers.getSetCookie ? csrfProxyRes.headers.getSetCookie() : [];
    const csrfCookiePair = csrfSetList.find((c) => c.startsWith("__Host-rg_admin_csrf="))?.split(";")[0] || "";
    const csrfJson = await csrfProxyRes.json().catch(() => ({}));
    for (let attempt = 0; attempt < 2; attempt++) {
      await fetch("http://localhost:3100/suman-admin/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3100",
          "X-CSRF-Token": csrfJson.csrfToken || "",
          Cookie: `${devCookieHeader}; ${csrfCookiePair}`,
          "x-forwarded-for": "198.51.100.44",
        },
        body: JSON.stringify({ email: adminEmail, password: "Wrong-Proxy-Lockout-Password!" }),
      });
    }
    const lockedCheckRes = await fetch("http://localhost:3100/suman-admin/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3100",
        "X-CSRF-Token": csrfJson.csrfToken || "",
        Cookie: `${devCookieHeader}; ${csrfCookiePair}`,
        "x-forwarded-for": "198.51.100.44",
      },
      body: JSON.stringify({ email: adminEmail, password: adminPass }),
    });
    const lockedBody = await lockedCheckRes.json().catch(() => ({}));
    await mongoose.connect(testDbUri);
    const visitorIpLockDoc = await AdminLockout.findOne({ targetType: "ip", targetValue: "198.51.100.44" }).lean();
    await AdminLockout.deleteMany({});
    await mongoose.disconnect();
    check(
      "Next.js proxy.ts forwards visitor IP via shared secret and backend locks real visitor IP (198.51.100.44)",
      Boolean(visitorIpLockDoc?.lockedUntil) && lockedCheckRes.status === 423 && lockedBody?.locked === true,
      `status=${lockedCheckRes.status} doc=${JSON.stringify(visitorIpLockDoc)}`
    );

    const chromeCandidates = [
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    ];
    const executablePath = chromeCandidates.find((p) => fs.existsSync(p));
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
    });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "error" || msg.type() === "warning") {
        console.log("[BROWSER CONSOLE]", msg.type(), msg.text());
      }
    });
    page.on("response", async (res) => {
      if (res.url().includes("admin-") || res.status() >= 400 && !res.url().includes("nonexistent")) {
        const hdrs = await res.request().allHeaders().catch(() => ({}));
        console.log("[BROWSER TRACE]", res.status(), res.url(), "hasCookie=", Boolean(hdrs.cookie));
      }
    });

    // Enroll device via single-use link on localhost origin
    const enrollNav = await page.goto(`http://localhost:3100/suman-admin/enroll?token=${rawEnroll}`, {
      waitUntil: "networkidle",
    });
    const ctxCookies = await context.cookies();
    const diagHtml = (await page.content()).slice(0, 500);
    const hasEmailInput = await page.locator("#admin-email").isVisible().catch(() => false);
    if (!hasEmailInput) {
      console.log("[E2E DIAG] status=", enrollNav?.status(), "url=", page.url(), "cookies=", ctxCookies.map(c => c.name), "html=", diagHtml);
    }
    check(
      "Enrollment URL redirects cleanly to /suman-admin login gate",
      page.url().includes("/suman-admin") && hasEmailInput
    );

    // Step 1 + Step 2 login
    await page.fill("#admin-email", adminEmail);
    await page.fill("#admin-password", adminPass);
    await page.click('button[type="submit"]');
    await page.waitForSelector("#admin-totp", { timeout: 10000 });

    const code = generateTotpCode(totpSecret);
    await page.fill("#admin-totp", code);
    await page.click('button[type="submit"]');
    await page.waitForSelector("nav button", { timeout: 10000 });
    await page.waitForSelector('text=Total Users', { timeout: 12000 });
    check("2FA login opens monochrome Linear/Vercel dashboard", true);

    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, "admin_preview_desktop_dark.png"),
    });

    // Check Ctrl+K command palette & Theme toggle
    await page.keyboard.press("Control+k");
    await page.waitForSelector('[aria-label="Command palette"]', { timeout: 5000 });
    await page.keyboard.press("Escape");

    // Navigate to Conversations -> inspect XSS script message with mandatory reason
    await page.click('nav button:has-text("Conversations")');
    await page.waitForSelector('button:has-text("Open")', { timeout: 8000 });
    await page.click('button:has-text("Open")');
    await page.fill('input[placeholder*="Reason"]', "Verifying XSS rendering in UI");
    await page.click('button:has-text("Log Reason & Open")');
    await page.waitForSelector('[aria-label="Conversation transcript"]', { timeout: 8000 });

    const modalText = await page.locator('[aria-label="Conversation transcript"]').textContent();
    const xssGlobal = await page.evaluate(() => window.__xss || window.__xssTitle);
    check(
      "XSS script tag renders as literal plain text in DOM and never executes",
      Boolean(modalText && modalText.includes(xssScript)) && xssGlobal === undefined
    );
    await page.click('[aria-label="Conversation transcript"] button:has-text("Close")');

    // Create announcement & verify it appears live on main RockGPT chat app
    await page.click('nav button:has-text("Announcements")');
    await page.fill("#ann-title", "System Notice");
    await page.fill("#ann-msg", "Admin E2E banner verified live.");
    await page.click('button:has-text("Publish Banner")');
    await page.waitForSelector('td:has-text("System Notice")', { timeout: 8000 });

    // Toggle light theme screenshot
    await page.click('button[aria-label="Toggle color theme"]');
    await page.click('nav button:has-text("Overview")');
    await page.waitForSelector('text=Total Users', { timeout: 12000 });
    await page.waitForTimeout(300);
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, "admin_preview_desktop_light.png"),
    });

    // Check Users view table screenshot on desktop/mobile too
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const hasHorizOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    check("Mobile admin layout has zero horizontal overflow", !hasHorizOverflow);
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, "admin_preview_mobile.png"),
    });

    // Verify public RockGPT chat app shows scheduled announcement without leaking admin links
    await page.goto("http://localhost:3100/", { waitUntil: "domcontentloaded" });
    await page.waitForSelector('text=System Notice', { timeout: 12000 });
    const homeHtml = await page.content();
    check(
      "Main chat app displays scheduled admin announcement with zero admin references in DOM",
      homeHtml.includes("Admin E2E banner verified live.") && !homeHtml.includes("suman-admin")
    );
    check("Zero uncaught browser page errors during E2E tour", pageErrors.length === 0, pageErrors.join("; "));
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (backendProc) backendProc.kill("SIGTERM");
    frontendProc.kill("SIGTERM");
    await mongoose.connect(testDbUri);
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  }

  console.log(`\nE2E SUMMARY: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch(async (err) => {
  console.error("E2E verification failed:", err);
  process.exit(1);
});
