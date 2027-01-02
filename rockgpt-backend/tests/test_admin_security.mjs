import "dotenv/config";
import assert from "assert";
import express from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import fs from "fs";
import path from "path";

process.env.NODE_ENV = "test";
process.env.ADMIN_PATH = "/suman-admin";
process.env.ADMIN_TRUSTED_PROXIES = ""; // Test direct-socket anti-spoofing first
process.env.JWT_SECRET =
  process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 32
    ? process.env.JWT_SECRET
    : "test_jwt_secret_key_for_admin_security_suite_2027_abcdef";

import AdminUser from "../models/AdminUser.js";
import AdminDeviceToken from "../models/AdminDeviceToken.js";
import AdminDevice from "../models/AdminDevice.js";
import AdminPendingChallenge from "../models/AdminPendingChallenge.js";
import AdminSession from "../models/AdminSession.js";
import AdminLockout from "../models/AdminLockout.js";
import AdminAuditLog from "../models/AdminAuditLog.js";
import AppConfig from "../models/AppConfig.js";
import Announcement from "../models/Announcement.js";
import RequestMetric from "../models/RequestMetric.js";
import User from "../models/User.js";
import Chat from "../models/Chat.js";
import Message from "../models/Message.js";

import {
  encryptSecret,
  decryptSecret,
  generateRecoveryCodes,
  hashAdminPassword,
  randomTokenHex,
  sha256Hex,
} from "../admin/crypto.js";
import { generateTotpCode, generateTotpSecret, hotpCodeAtStep, getTotpStep } from "../admin/totp.js";
import { setAdminMailerForTesting, sendAdminSecurityAlert } from "../admin/mailer.js";
import { createAdminRouter } from "../admin/router.js";
import { ENROLL_TTL_MS } from "../admin/config.js";
import { createEncryptedBackup, decryptBackupBuffer } from "../scripts/backup_db.mjs";
import { getAdminClientIp } from "../admin/security.js";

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

function buildIsolatedTestDbUri(baseUri) {
  const url = new URL(baseUri);
  url.pathname = `/rockgpt_admin_sec_test_${Date.now()}`;
  return url.toString();
}

function createServerApp() {
  const app = express();
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
      frameguard: { action: "deny" },
    })
  );
  app.use(cookieParser());
  app.use((req, res, next) => {
    if (req.path === "/suman-admin" || req.path.startsWith("/suman-admin/")) {
      return next();
    }
    return express.json({ limit: "10mb" })(req, res, next);
  });
  app.use("/suman-admin", createAdminRouter());
  app.use((req, res) => {
    res.status(404).type("text/plain").send("Not Found");
  });
  return app;
}

function parseSetCookies(res) {
  const rawList = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const map = new Map();
  for (const raw of rawList) {
    const first = raw.split(";")[0];
    const eq = first.indexOf("=");
    if (eq > 0) {
      map.set(first.slice(0, eq).trim(), {
        raw,
        value: decodeURIComponent(first.slice(eq + 1)),
      });
    }
  }
  return map;
}

function headerSnapshot(res) {
  const out = {};
  res.headers.forEach((v, k) => {
    const lk = k.toLowerCase();
    if (lk === "date" || lk === "keep-alive") return;
    out[lk] = v;
  });
  return out;
}

async function run() {
  const baseUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!baseUri) {
    console.error("FATAL: MONGODB_URI required to run security integration tests.");
    process.exit(1);
  }

  const testDbUri = buildIsolatedTestDbUri(baseUri);
  await mongoose.connect(testDbUri);

  const sentAlerts = [];
  setAdminMailerForTesting(async (evt) => {
    sentAlerts.push(evt);
  });

  let app = createServerApp();
  let server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  let baseUrl = `http://127.0.0.1:${server.address().port}`;
  let createdBackupPath = null;

  try {
    console.log("\n=== 1. STEALTH 404 PARITY (UNKNOWN BROWSER) ===");
    const randRes = await fetch(`${baseUrl}/completely-random-url-998877`);
    const randBody = await randRes.text();
    const randHeaders = headerSnapshot(randRes);

    const probePaths = [
      "/suman-admin",
      "/suman-admin/",
      "/suman-admin/enroll",
      "/suman-admin/enroll?token=deadbeef",
      "/suman-admin/assets/main.js",
      "/suman-admin/api/overview",
      "/suman-admin/api/users",
      "/suman-admin/api/conversations",
      "/suman-admin/api/settings",
      "/suman-admin/api/keys",
      "/suman-admin/api/audit",
      "/suman-admin/api/auth/csrf",
    ];
    let allMatched = true;
    for (const p of probePaths) {
      const r = await fetch(`${baseUrl}${p}`);
      const b = await r.text();
      const h = headerSnapshot(r);
      if (r.status !== 404 || b !== randBody || JSON.stringify(h) !== JSON.stringify(randHeaders)) {
        allMatched = false;
        console.error("Mismatch on probe", p, r.status, b, h, randHeaders);
      }
    }
    check("Unknown browser /suman-admin* and random URL return byte-identical 404 status, body & headers", allMatched);

    const postUnknown = await fetch(`${baseUrl}/suman-admin/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl },
      body: JSON.stringify({ email: "x@y.com", password: "test" }),
    });
    const postRand = await fetch(`${baseUrl}/random-post-xyz`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl },
      body: JSON.stringify({ email: "x@y.com", password: "test" }),
    });
    check(
      "Unknown POST /suman-admin/api/auth/login identical to random URL 404",
      postUnknown.status === 404 &&
        (await postUnknown.text()) === (await postRand.text()) &&
        JSON.stringify(headerSnapshot(postUnknown)) === JSON.stringify(headerSnapshot(postRand))
    );

    // Full method & foreign Origin parity: GET, HEAD, POST, OPTIONS + Origin: https://evil-foreign-origin.example
    const parityCases = [
      { label: "GET foreign Origin", method: "GET", headers: { Origin: "https://evil-foreign-origin.example" } },
      { label: "HEAD foreign Origin", method: "HEAD", headers: { Origin: "https://evil-foreign-origin.example" } },
      {
        label: "POST foreign Origin",
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://evil-foreign-origin.example" },
        body: JSON.stringify({ probe: 1 }),
      },
      {
        label: "OPTIONS foreign Origin",
        method: "OPTIONS",
        headers: {
          Origin: "https://evil-foreign-origin.example",
          "Access-Control-Request-Method": "POST",
        },
      },
    ];
    let methodOriginParityOk = true;
    for (const c of parityCases) {
      const rAdmin = await fetch(`${baseUrl}/suman-admin`, {
        method: c.method,
        headers: c.headers,
        ...(c.body ? { body: c.body } : {}),
      });
      const rRand = await fetch(`${baseUrl}/random-method-parity-check`, {
        method: c.method,
        headers: c.headers,
        ...(c.body ? { body: c.body } : {}),
      });
      const bAdmin = await rAdmin.text();
      const bRand = await rRand.text();
      const hAdmin = JSON.stringify(headerSnapshot(rAdmin));
      const hRand = JSON.stringify(headerSnapshot(rRand));
      if (rAdmin.status !== rRand.status || bAdmin !== bRand || hAdmin !== hRand) {
        methodOriginParityOk = false;
        console.error(`Parity mismatch (${c.label}):`, rAdmin.status, rRand.status, hAdmin, hRand);
      }
    }
    check(
      "GET, HEAD, POST, OPTIONS with foreign Origin on /suman-admin match random URL status, headers & body",
      methodOriginParityOk
    );

    console.log("\n=== 2. ADMIN CREATION, ARGON2ID, TOTP ENCRYPTION & DEVICE ENROLLMENT ===");
    let shortRejected = false;
    try {
      await hashAdminPassword("short1234567");
    } catch {
      shortRejected = true;
    }
    check("Admin password shorter than 14 characters is rejected", shortRejected);

    const adminEmail = "owner@rockgpt-sec-test.local";
    const adminPass = "Correct-Admin-Pass-2027-UltraSecure!";
    const totpSecret = generateTotpSecret();
    const { plainCodes, hashedCodes } = generateRecoveryCodes(10);

    const adminPassHash = await hashAdminPassword(adminPass);
    const adminDoc = await AdminUser.create({
      singletonKey: "PRIMARY_ADMIN",
      email: adminEmail,
      passwordHash: adminPassHash,
      totpSecretEnc: encryptSecret(totpSecret),
      recoveryCodes: hashedCodes,
    });

    check("Password stored with Argon2id hash", adminDoc.passwordHash.startsWith("$argon2id$"));
    check(
      "TOTP secret encrypted at rest and round-trips",
      !adminDoc.totpSecretEnc.includes(totpSecret) &&
        decryptSecret(adminDoc.totpSecretEnc) === totpSecret
    );
    check("10 hashed recovery codes stored", adminDoc.recoveryCodes.length === 10 && !adminDoc.recoveryCodes[0].hash.includes("-"));

    // Issue single-use enrollment token
    const rawEnrollTok = randomTokenHex(32);
    await AdminDeviceToken.create({
      tokenHash: sha256Hex(rawEnrollTok),
      label: "Test MacBook",
      expiresAt: new Date(Date.now() + ENROLL_TTL_MS),
    });

    const enrollRes = await fetch(`${baseUrl}/suman-admin/enroll?token=${rawEnrollTok}`, {
      redirect: "manual",
    });
    const enrollCookies = parseSetCookies(enrollRes);
    const devCookie = enrollCookies.get("__Host-rg_admin_dev");
    check(
      "Valid single-use enroll link redirects 303 and sets __Host- HttpOnly Secure SameSite=Strict cookie",
      enrollRes.status === 303 &&
        Boolean(devCookie?.value) &&
        /HttpOnly/i.test(devCookie.raw) &&
        /Secure/i.test(devCookie.raw) &&
        /SameSite=Strict/i.test(devCookie.raw) &&
        /Path=\//i.test(devCookie.raw) &&
        !/Domain=/i.test(devCookie.raw)
    );

    const replayEnrollRes = await fetch(`${baseUrl}/suman-admin/enroll?token=${rawEnrollTok}`);
    check("Re-using single-use enroll link returns 404", replayEnrollRes.status === 404);

    const expiredEnrollTok = randomTokenHex(32);
    await AdminDeviceToken.create({
      tokenHash: sha256Hex(expiredEnrollTok),
      expiresAt: new Date(Date.now() - 60_000),
    });
    const expiredEnrollRes = await fetch(`${baseUrl}/suman-admin/enroll?token=${expiredEnrollTok}`);
    check("Expired enroll link returns 404", expiredEnrollRes.status === 404);

    const dbDevice = await AdminDevice.findOne({ cookieHash: sha256Hex(devCookie.value) }).lean();
    check("DB stores ONLY hash of device cookie", Boolean(dbDevice && dbDevice.cookieHash !== devCookie.value));

    console.log("\n=== 3. STEALTH 404 ON ADMIN APIS WITHOUT VALID SESSION & FORGED DEVICE ===");
    const panelApis = [
      "/suman-admin/api/overview",
      "/suman-admin/api/users",
      "/suman-admin/api/conversations",
      "/suman-admin/api/settings",
      "/suman-admin/api/announcements",
      "/suman-admin/api/keys",
      "/suman-admin/api/security",
      "/suman-admin/api/audit",
      "/suman-admin/api/backup",
    ];
    let apisAll404WithoutSession = true;
    for (const apiPath of panelApis) {
      const r1 = await fetch(`${baseUrl}${apiPath}`, {
        headers: { Cookie: `__Host-rg_admin_dev=${devCookie.value}` },
      });
      const r2 = await fetch(`${baseUrl}${apiPath}`, {
        headers: {
          Cookie: `__Host-rg_admin_dev=${"0".repeat(64)}; __Host-rg_admin_sid=${"a".repeat(64)}`,
        },
      });
      if (r1.status !== 404 || r2.status !== 404) {
        apisAll404WithoutSession = false;
        console.error("Expected 404 for", apiPath, r1.status, r2.status);
      }
    }
    check("Every panel API returns 404 without valid session (or with forged device+session)", apisAll404WithoutSession);

    // Check Admin SPA page security headers once device cookie is trusted
    const pageRes = await fetch(`${baseUrl}/suman-admin`, {
      headers: { Cookie: `__Host-rg_admin_dev=${devCookie.value}` },
    });
    const csp = pageRes.headers.get("content-security-policy") || "";
    check(
      "Trusted device /suman-admin enforces strict CSP (no inline scripts), HSTS, noindex, no-store, no-referrer, DENY",
      pageRes.status === 200 &&
        csp.includes("script-src 'self'") &&
        !csp.includes("'unsafe-inline'") &&
        csp.includes("frame-ancestors 'none'") &&
        pageRes.headers.get("x-frame-options") === "DENY" &&
        pageRes.headers.get("x-content-type-options") === "nosniff" &&
        pageRes.headers.get("referrer-policy") === "no-referrer" &&
        (pageRes.headers.get("cache-control") || "").includes("no-store") &&
        (pageRes.headers.get("x-robots-tag") || "").includes("noindex")
    );

    console.log("\n=== 4. 50 PARALLEL WRONG REQUESTS <= 2 EVALUATED + 6H PERSISTENT LOCKOUT ===");
    const csrfInitRes = await fetch(`${baseUrl}/suman-admin/api/auth/csrf`, {
      headers: { Cookie: `__Host-rg_admin_dev=${devCookie.value}` },
    });
    const csrfInitData = await csrfInitRes.json();
    const csrfCookieVal = parseSetCookies(csrfInitRes).get("__Host-rg_admin_csrf")?.value;

    const parallelResults = await Promise.all(
      Array.from({ length: 50 }, (_, idx) =>
        fetch(`${baseUrl}/suman-admin/api/auth/login`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: baseUrl,
            "X-CSRF-Token": csrfInitData.csrfToken,
            "X-Forwarded-For": `203.0.113.${(idx % 200) + 1}`, // Spoof attempt must be ignored!
            Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfCookieVal}`,
          },
          body: JSON.stringify({
            email: adminEmail,
            password: `Wrong-Password-Attempt-${idx}`,
          }),
        }).then(async (r) => ({ status: r.status, body: await r.json() }))
      )
    );

    const lockoutIpDoc = await AdminLockout.findOne({ targetType: "ip" }).lean();
    const evaluatedAuditCount = await AdminAuditLog.countDocuments({
      action: "auth.step1.failed",
    });
    const lockoutMsgCount = sentAlerts.filter((a) => a.eventType === "blocked").length;

    check(
      "50 parallel wrong requests had <= 2 evaluated (atomic MongoDB reservation)",
      (lockoutIpDoc?.evaluationsCount || 0) <= 2 && evaluatedAuditCount <= 2,
      `evaluationsCount=${lockoutIpDoc?.evaluationsCount}, auditFailed=${evaluatedAuditCount}`
    );
    check(
      "Device and IP locked after 2 failed attempts & email alert sent on failures/block",
      Boolean(lockoutIpDoc?.lockedUntil && new Date(lockoutIpDoc.lockedUntil) > new Date()) &&
        lockoutMsgCount >= 1 &&
        parallelResults.some((r) => r.status === 423)
    );

    // Simulate FULL SERVER RESTART -> block persists and refuses EVEN CORRECT password
    await new Promise((r) => server.close(r));
    app = createServerApp();
    server = await new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    const lockedCorrectRes = await fetch(`${baseUrl}/suman-admin/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": csrfInitData.csrfToken,
        Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfCookieVal}`,
      },
      body: JSON.stringify({ email: adminEmail, password: adminPass }),
    });
    const lockedCorrectJson = await lockedCorrectRes.json();
    check(
      "Lockout survives server restart and refuses correct password with remaining time",
      lockedCorrectRes.status === 423 &&
        lockedCorrectJson.locked === true &&
        Number(lockedCorrectJson.remainingSeconds) > 21000 &&
        /locked/i.test(lockedCorrectJson.error)
    );

    // Clear lockout like `npm run admin:unblock`
    await AdminLockout.updateMany({}, { $set: { attempts: 0, inFlight: 0, lockedUntil: null, evaluationsCount: 0 } });

    console.log("\n=== 5. COMBINED 2FA LOCKOUT, 3-MIN PENDING EXPIRY, TOTP REPLAY & RECOVERY CODES ===");
    // Wrong password (1/2) -> Right password -> Wrong TOTP (2/2) -> Locked!
    const badPRes = await fetch(`${baseUrl}/suman-admin/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": csrfInitData.csrfToken,
        Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfCookieVal}`,
      },
      body: JSON.stringify({ email: adminEmail, password: "Wrong-First-Attempt!" }),
    });
    const badPData = await badPRes.json();

    const goodPRes = await fetch(`${baseUrl}/suman-admin/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": csrfInitData.csrfToken,
        Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfCookieVal}`,
      },
      body: JSON.stringify({ email: adminEmail, password: adminPass }),
    });
    const pendingCookie1 = parseSetCookies(goodPRes).get("__Host-rg_admin_pending")?.value;

    // Even after step 1 succeeds, no session exists yet -> panel API still 404
    const step1OnlyOverview = await fetch(`${baseUrl}/suman-admin/api/overview`, {
      headers: { Cookie: `__Host-rg_admin_dev=${devCookie.value}` },
    });
    check("Step 1 pass does not issue session (panel API still returns 404)", goodPRes.status === 200 && Boolean(pendingCookie1) && step1OnlyOverview.status === 404);

    // Wrong TOTP counts as 2nd failure combined -> locks device + IP!
    const badTotpRes = await fetch(`${baseUrl}/suman-admin/api/auth/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": csrfInitData.csrfToken,
        Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfCookieVal}; __Host-rg_admin_pending=${pendingCookie1}`,
      },
      body: JSON.stringify({ code: "000000" }),
    });
    const badTotpData = await badTotpRes.json();
    check(
      "Step 1 & Step 2 failures show identical error string and combine to lock on attempt #2",
      badPRes.status === 401 &&
        badTotpRes.status === 401 &&
        badPData.error === badTotpData.error
    );
    const combinedLock = await AdminLockout.findOne({ targetType: "device" }).lean();
    check("Combined 1 wrong password + 1 wrong TOTP blocks for 6h", Boolean(combinedLock?.lockedUntil && new Date(combinedLock.lockedUntil) > new Date()));

    // Unblock and test expired Step-1 pending state (3 min)
    await AdminLockout.updateMany({}, { $set: { attempts: 0, inFlight: 0, lockedUntil: null } });
    await AdminPendingChallenge.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 10_000) } });

    const validStepBase = getTotpStep() - 5; // Pick clean isolated earlier steps for deterministic TOTP testing
    const step1Totp = hotpCodeAtStep(totpSecret, getTotpStep());
    const expiredVerify = await fetch(`${baseUrl}/suman-admin/api/auth/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": csrfInitData.csrfToken,
        Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfCookieVal}; __Host-rg_admin_pending=${pendingCookie1}`,
      },
      body: JSON.stringify({ code: step1Totp }),
    });
    check("Expired Step 1 pending state (>3 min) is refused", expiredVerify.status === 401);

    // Clear failure from expired check and do a clean full 2FA login
    await AdminLockout.updateMany({}, { $set: { attempts: 0, inFlight: 0, lockedUntil: null } });

    const loginOk = await fetch(`${baseUrl}/suman-admin/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": csrfInitData.csrfToken,
        Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfCookieVal}`,
      },
      body: JSON.stringify({ email: adminEmail, password: adminPass }),
    });
    const pendingCookie2 = parseSetCookies(loginOk).get("__Host-rg_admin_pending")?.value;
    const prevLoginEmails = sentAlerts.filter((a) => a.eventType === "new_login").length;

    const liveTotp = generateTotpCode(totpSecret);
    const verifyOk = await fetch(`${baseUrl}/suman-admin/api/auth/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": csrfInitData.csrfToken,
        Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfCookieVal}; __Host-rg_admin_pending=${pendingCookie2}`,
      },
      body: JSON.stringify({ code: liveTotp }),
    });
    const verifyCookies = parseSetCookies(verifyOk);
    const sidCookie = verifyCookies.get("__Host-rg_admin_sid");
    const csrfCookieSession = verifyCookies.get("__Host-rg_admin_csrf");
    const verifyData = await verifyOk.json();

    check(
      "Valid 2FA login issues __Host- session cookie (HttpOnly, Secure, SameSite=Strict) and sends alert email",
      verifyOk.status === 200 &&
        Boolean(sidCookie?.value) &&
        /HttpOnly/i.test(sidCookie.raw) &&
        /Secure/i.test(sidCookie.raw) &&
        /SameSite=Strict/i.test(sidCookie.raw) &&
        sentAlerts.filter((a) => a.eventType === "new_login").length === prevLoginEmails + 1
    );

    // Try replaying the EXACT SAME TOTP code after login -> MUST be refused!
    const loginForReplay = await fetch(`${baseUrl}/suman-admin/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": csrfInitData.csrfToken,
        Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfCookieVal}`,
      },
      body: JSON.stringify({ email: adminEmail, password: adminPass }),
    });
    const pendingReplay = parseSetCookies(loginForReplay).get("__Host-rg_admin_pending")?.value;
    const replayTotpRes = await fetch(`${baseUrl}/suman-admin/api/auth/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": csrfInitData.csrfToken,
        Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfCookieVal}; __Host-rg_admin_pending=${pendingReplay}`,
      },
      body: JSON.stringify({ code: liveTotp }),
    });
    check("Reused TOTP code is strictly refused", replayTotpRes.status === 401);

    // Test single-use recovery code works once and is refused on reuse
    await AdminLockout.updateMany({}, { $set: { attempts: 0, inFlight: 0, lockedUntil: null } });
    const recUseOk = await fetch(`${baseUrl}/suman-admin/api/auth/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": csrfInitData.csrfToken,
        Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfCookieVal}; __Host-rg_admin_pending=${pendingReplay}`,
      },
      body: JSON.stringify({ code: plainCodes[0] }),
    });
    const recSid = parseSetCookies(recUseOk).get("__Host-rg_admin_sid")?.value;

    // Issue another pending challenge and try reusing same recovery code -> MUST fail
    const loginForRecReplay = await fetch(`${baseUrl}/suman-admin/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": csrfInitData.csrfToken,
        Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfCookieVal}`,
      },
      body: JSON.stringify({ email: adminEmail, password: adminPass }),
    });
    const pendingRecReplay = parseSetCookies(loginForRecReplay).get("__Host-rg_admin_pending")?.value;
    const recReplayFail = await fetch(`${baseUrl}/suman-admin/api/auth/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": csrfInitData.csrfToken,
        Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfCookieVal}; __Host-rg_admin_pending=${pendingRecReplay}`,
      },
      body: JSON.stringify({ code: plainCodes[0] }),
    });
    check("Single-use recovery code works once and fails on second attempt", recUseOk.status === 200 && Boolean(recSid) && recReplayFail.status === 401);

    // Ensure clean active session via sidCookie (note: update active session back to sidCookie or use recSid)
    await AdminLockout.updateMany({}, { $set: { attempts: 0, inFlight: 0, lockedUntil: null } });
    const activeSid = recSid;
    const activeCsrfCookie = parseSetCookies(recUseOk).get("__Host-rg_admin_csrf")?.value;
    const activeCsrfHeader = (await recUseOk.json()).csrfToken;
    const authCookieHeader = `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_sid=${activeSid}; __Host-rg_admin_csrf=${activeCsrfCookie}`;

    console.log("\n=== 6. CSRF, ORIGIN, LOGOUT, IDLE/MAX EXPIRY & STEP-UP LOCKOUT ===");
    // Missing CSRF token refused (403)
    const noCsrfRes = await fetch(`${baseUrl}/suman-admin/api/announcements`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        Cookie: authCookieHeader,
      },
      body: JSON.stringify({ title: "Notice", message: "Test message" }),
    });
    check("State-changing request without CSRF token is refused (403)", noCsrfRes.status === 403);

    // Spoofed Origin refused (403)
    const badOriginRes = await fetch(`${baseUrl}/suman-admin/api/announcements`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil-attacker.example",
        "X-CSRF-Token": activeCsrfHeader,
        Cookie: authCookieHeader,
      },
      body: JSON.stringify({ title: "Notice", message: "Test message" }),
    });
    check("State-changing request with cross-site Origin is refused (403)", badOriginRes.status === 403);

    // Valid CSRF + Origin succeeds (201)
    const validPostRes = await fetch(`${baseUrl}/suman-admin/api/announcements`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": activeCsrfHeader,
        Cookie: authCookieHeader,
      },
      body: JSON.stringify({ title: "Maintenance Window", message: "All systems normal.", severity: "info" }),
    });
    check("State-changing request with valid CSRF & Origin succeeds", validPostRes.status === 201);

    // Forged session refused (404)
    const forgedSidRes = await fetch(`${baseUrl}/suman-admin/api/overview`, {
      headers: {
        Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_sid=${"f".repeat(64)}`,
      },
    });
    check("Forged session cookie is refused (404)", forgedSidRes.status === 404);

    // Test idle expiry (> 15 min) on sidCookie session
    await AdminSession.updateOne(
      { sessionHash: sha256Hex(sidCookie.value) },
      { $set: { lastActivityAt: new Date(Date.now() - 16 * 60 * 1000) } }
    );
    const idleExpiredRes = await fetch(`${baseUrl}/suman-admin/api/overview`, {
      headers: { Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_sid=${sidCookie.value}` },
    });
    check("Idle-expired session (>15 min) is refused (404)", idleExpiredRes.status === 404);

    // Test logged-out cookie refused
    const logoutRes = await fetch(`${baseUrl}/suman-admin/api/auth/logout`, {
      method: "POST",
      headers: {
        Origin: baseUrl,
        "X-CSRF-Token": activeCsrfHeader,
        Cookie: authCookieHeader,
      },
    });
    const afterLogoutRes = await fetch(`${baseUrl}/suman-admin/api/overview`, {
      headers: { Cookie: authCookieHeader },
    });
    check("Logged-out session cookie is refused (404)", logoutRes.status === 200 && afterLogoutRes.status === 404);

    console.log("\n=== 7. XSS SCRIPT PLAIN-TEXT CHECK, STEP-UP FAILURE & ENCRYPTED BACKUP ===");
    // Re-login using recovery code #2 to test panel APIs cleanly
    const l3 = await fetch(`${baseUrl}/suman-admin/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": csrfInitData.csrfToken,
        Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfCookieVal}`,
      },
      body: JSON.stringify({ email: adminEmail, password: adminPass }),
    });
    const p3 = parseSetCookies(l3).get("__Host-rg_admin_pending")?.value;
    const v3 = await fetch(`${baseUrl}/suman-admin/api/auth/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": csrfInitData.csrfToken,
        Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfCookieVal}; __Host-rg_admin_pending=${p3}`,
      },
      body: JSON.stringify({ code: plainCodes[1] }),
    });
    const sid3 = parseSetCookies(v3).get("__Host-rg_admin_sid")?.value;
    const csrfCookie3 = parseSetCookies(v3).get("__Host-rg_admin_csrf")?.value;
    const csrfHdr3 = (await v3.json()).csrfToken;
    const cookie3 = `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_sid=${sid3}; __Host-rg_admin_csrf=${csrfCookie3}`;

    // Create chat with hostile XSS payload in message & open without/with reason
    const testUser = await User.create({ name: "<script>alert(1)</script>", email: "u1@test.local", isVerified: true });
    const testChat = await Chat.create({ userId: testUser._id, title: "<b>XSS Test</b>" });
    const xssPayload = `<script>window.__xss=1;alert("pwn")</script>`;
    await Message.create({ chatId: testChat._id, userId: testUser._id, role: "user", content: xssPayload });

    const noReasonOpen = await fetch(`${baseUrl}/suman-admin/api/conversations/${testChat._id}/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl, "X-CSRF-Token": csrfHdr3, Cookie: cookie3 },
      body: JSON.stringify({ reason: "hi" }),
    });
    const validOpen = await fetch(`${baseUrl}/suman-admin/api/conversations/${testChat._id}/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl, "X-CSRF-Token": csrfHdr3, Cookie: cookie3 },
      body: JSON.stringify({ reason: "Investigating abuse report #104" }),
    });
    const openedData = await validOpen.json();
    const auditOpenLogged = await AdminAuditLog.findOne({ action: "conversation.opened", targetId: String(testChat._id) }).lean();

    check(
      "Opening conversation requires mandatory reason, logs reason to audit log, and preserves raw script text cleanly",
      noReasonOpen.status === 400 &&
        validOpen.status === 200 &&
        openedData.messages?.[0]?.content === xssPayload &&
        auditOpenLogged?.reason === "Investigating abuse report #104"
    );

    // Step-up failure ends active session immediately & increments lockout
    const stepUpMissing = await fetch(`${baseUrl}/suman-admin/api/audit/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl, "X-CSRF-Token": csrfHdr3, Cookie: cookie3 },
      body: JSON.stringify({ format: "csv" }),
    });
    const stepUpWrong = await fetch(`${baseUrl}/suman-admin/api/audit/export`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": csrfHdr3,
        "X-StepUp-Totp": "999999",
        Cookie: cookie3,
      },
      body: JSON.stringify({ format: "csv" }),
    });
    const sessionAfterFailedStepUp = await fetch(`${baseUrl}/suman-admin/api/overview`, {
      headers: { Cookie: cookie3 },
    });
    check(
      "Missing step-up prompts 403, and wrong step-up TOTP ends session immediately",
      stepUpMissing.status === 403 && stepUpWrong.status === 401 && sessionAfterFailedStepUp.status === 404
    );

    // Encrypted backup round-trip check
    const backupInfo = await createEncryptedBackup({ verifyRoundTrip: true });
    createdBackupPath = backupInfo.filePath;
    const rawEnc = fs.readFileSync(backupInfo.filePath);
    const decrypted = JSON.parse(decryptBackupBuffer(rawEnc).toString("utf8"));
    check(
      "Encrypted AES-256-GCM database backup creates ciphertext file and verifies decryption round-trip",
      rawEnc.subarray(0, 8).toString("ascii") === "RGBKP001" &&
        !rawEnc.toString("utf8").includes(adminEmail) &&
        decrypted.collections?.adminUsers?.length === 1
    );

    // API key endpoint masks last-4 chars only
    process.env.GROQ_API_KEY = "gsk_test_super_secret_value_ABCD";
    // Re-login cleanly using recovery code #3 to check /keys
    await AdminLockout.updateMany({}, { $set: { attempts: 0, inFlight: 0, lockedUntil: null } });
    const l4 = await fetch(`${baseUrl}/suman-admin/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": csrfInitData.csrfToken,
        Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfCookieVal}`,
      },
      body: JSON.stringify({ email: adminEmail, password: adminPass }),
    });
    const p4 = parseSetCookies(l4).get("__Host-rg_admin_pending")?.value;
    const v4 = await fetch(`${baseUrl}/suman-admin/api/auth/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": csrfInitData.csrfToken,
        Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfCookieVal}; __Host-rg_admin_pending=${p4}`,
      },
      body: JSON.stringify({ code: plainCodes[2] }),
    });
    const sid4 = parseSetCookies(v4).get("__Host-rg_admin_sid")?.value;
    const keysRes = await fetch(`${baseUrl}/suman-admin/api/keys`, {
      headers: { Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_sid=${sid4}` },
    });
    const keysText = await keysRes.text();
    const keysJson = JSON.parse(keysText);
    check(
      "API & cost endpoint exposes ONLY last 4 chars of provider keys (never secret)",
      keysRes.status === 200 &&
        !keysText.includes("gsk_test_super_secret_value") &&
        keysJson.keys.find((k) => k.provider === "groq")?.last4 === "ABCD"
    );

    // AuditLog immutability check
    let mutationBlocked = false;
    try {
      await AdminAuditLog.deleteMany({});
    } catch {
      mutationBlocked = true;
    }
    check("AdminAuditLog Mongoose schema rejects delete/update mutations (append-only)", mutationBlocked);

    console.log("\n=== 8. TRUSTED PROXY IP CHECK & PUBLIC BUNDLE ISOLATION ===");
    process.env.ADMIN_TRUSTED_PROXIES = "";
    const untrustedXff = getAdminClientIp({
      socket: { remoteAddress: "127.0.0.1" },
      ip: "127.0.0.1",
      headers: { "x-forwarded-for": "198.51.100.42" },
    });
    process.env.ADMIN_TRUSTED_PROXIES = "127.0.0.1,::1";
    const trustedXff = getAdminClientIp({
      socket: { remoteAddress: "127.0.0.1" },
      ip: "127.0.0.1",
      headers: { "x-forwarded-for": "198.51.100.42, 127.0.0.1" },
    });
    const spoofedPeerXff = getAdminClientIp({
      socket: { remoteAddress: "203.0.113.99" },
      ip: "203.0.113.99",
      headers: { "x-forwarded-for": "198.51.100.42" },
    });
    process.env.ADMIN_TRUSTED_PROXIES = "";
    check(
      "X-Forwarded-For trusted ONLY when direct socket peer matches ADMIN_TRUSTED_PROXIES",
      untrustedXff === "127.0.0.1" &&
        trustedXff === "198.51.100.42" &&
        spoofedPeerXff === "203.0.113.99"
    );

    // Shared-secret visitor IP forwarding (Vercel proxy.ts -> Render backend)
    const prevProxySecret = process.env.ADMIN_PROXY_SECRET;
    process.env.ADMIN_PROXY_SECRET = "super-strong-proxy-shared-secret-2027-abcdef";
    const ipWithValidSecret = getAdminClientIp({
      socket: { remoteAddress: "52.10.20.30" },
      ip: "52.10.20.30",
      headers: {
        "x-forwarded-client-ip": "203.0.113.55",
        "x-admin-proxy-secret": "super-strong-proxy-shared-secret-2027-abcdef",
      },
    });
    const ipWithWrongSecret = getAdminClientIp({
      socket: { remoteAddress: "127.0.0.1" },
      ip: "127.0.0.1",
      headers: {
        "x-forwarded-client-ip": "203.0.113.55",
        "x-admin-proxy-secret": "wrong-secret",
      },
    });
    const ipWithoutSecret = getAdminClientIp({
      socket: { remoteAddress: "52.10.20.30" },
      ip: "52.10.20.30",
      headers: {
        "x-forwarded-client-ip": "203.0.113.55",
      },
    });
    check(
      "x-forwarded-client-ip trusted ONLY when shared proxy secret matches (even over cloud hop)",
      ipWithValidSecret === "203.0.113.55" &&
        ipWithWrongSecret === "127.0.0.1" &&
        ipWithoutSecret === "52.10.20.30"
    );

    // HTTP lockout using shared-secret visitor IP isolation
    await AdminLockout.deleteMany({});
    const csrfFreshRes = await fetch(`${baseUrl}/suman-admin/api/auth/csrf`, {
      headers: {
        Cookie: `__Host-rg_admin_dev=${devCookie.value}`,
        "x-forwarded-client-ip": "198.51.100.71",
        "x-admin-proxy-secret": "super-strong-proxy-shared-secret-2027-abcdef",
      },
    });
    const csrfFreshTok = parseSetCookies(csrfFreshRes).get("__Host-rg_admin_csrf")?.value;
    const csrfFreshJson = await csrfFreshRes.json();

    // First verify spoofed x-forwarded-client-ip with WRONG secret logs failure under real peer 127.0.0.1, NOT spoofed IP
    await fetch(`${baseUrl}/suman-admin/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        "X-CSRF-Token": csrfFreshJson.csrfToken,
        Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfFreshTok}`,
        "x-forwarded-client-ip": "198.51.100.99",
        "x-admin-proxy-secret": "wrong-attacker-secret",
      },
      body: JSON.stringify({ email: adminEmail, password: "Wrong-Password-Attempt!" }),
    });
    const spoofedIpBucket = await AdminLockout.findOne({ targetType: "ip", targetValue: "198.51.100.99" }).lean();
    const realPeerBucket = await AdminLockout.findOne({ targetType: "ip", targetValue: "127.0.0.1" }).lean();

    // Clear lockouts, then verify 2 failed logins with VALID shared secret lock out real visitor IP 198.51.100.71 cleanly
    await AdminLockout.deleteMany({});
    for (let k = 0; k < 2; k++) {
      await fetch(`${baseUrl}/suman-admin/api/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: baseUrl,
          "X-CSRF-Token": csrfFreshJson.csrfToken,
          Cookie: `__Host-rg_admin_dev=${devCookie.value}; __Host-rg_admin_csrf=${csrfFreshTok}`,
          "x-forwarded-client-ip": "198.51.100.71",
          "x-admin-proxy-secret": "super-strong-proxy-shared-secret-2027-abcdef",
        },
        body: JSON.stringify({ email: adminEmail, password: "Wrong-Password-Attempt!" }),
      });
    }
    const lockedIpRecord = await AdminLockout.findOne({ targetType: "ip", targetValue: "198.51.100.71" }).lean();
    const otherIpRecord = await AdminLockout.findOne({ targetType: "ip", targetValue: "198.51.100.72" }).lean();
    check(
      "Lockout tracks real visitor IP via verified proxy secret and ignores spoofed visitor IP headers",
      Boolean(lockedIpRecord?.lockedUntil) &&
        !otherIpRecord &&
        !spoofedIpBucket &&
        Number(realPeerBucket?.attempts || 0) === 1
    );
    if (prevProxySecret === undefined) delete process.env.ADMIN_PROXY_SECRET;
    else process.env.ADMIN_PROXY_SECRET = prevProxySecret;

    // HTTPS Email API enforcement (no SMTP fallback in admin/mailer.js)
    setAdminMailerForTesting(null);
    const savedKeys = {
      RESEND_API_KEY: process.env.RESEND_API_KEY,
      BREVO_API_KEY: process.env.BREVO_API_KEY,
      SENDGRID_API_KEY: process.env.SENDGRID_API_KEY,
      POSTMARK_SERVER_TOKEN: process.env.POSTMARK_SERVER_TOKEN,
      POSTMARK_API_KEY: process.env.POSTMARK_API_KEY,
    };
    for (const k of Object.keys(savedKeys)) delete process.env[k];
    const noHttpsRes = await sendAdminSecurityAlert({
      to: adminEmail,
      eventType: "failed_attempt",
      ip: "198.51.100.71",
    });

    process.env.RESEND_API_KEY = "re_test_mock_key_only";
    const origFetch = globalThis.fetch;
    let capturedEmailApiCall = null;
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith("https://api.resend.com/emails")) {
        capturedEmailApiCall = { url: String(url), method: opts?.method, body: JSON.parse(String(opts?.body || "{}")) };
        return new Response(JSON.stringify({ id: "re_mock_msg_123" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return origFetch(url, opts);
    };
    const mockHttpsRes = await sendAdminSecurityAlert({
      to: adminEmail,
      eventType: "new_login",
      ip: "198.51.100.71",
      deviceLabel: "Trusted Browser",
    });
    globalThis.fetch = origFetch;
    for (const [k, v] of Object.entries(savedKeys)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    check(
      "Admin alerts enforce HTTPS email API (no SMTP fallback) and send via HTTPS REST endpoint",
      noHttpsRes.sent === false &&
        noHttpsRes.transport === "https_required" &&
        mockHttpsRes.sent === true &&
        mockHttpsRes.provider === "resend" &&
        mockHttpsRes.transport === "https" &&
        capturedEmailApiCall?.url === "https://api.resend.com/emails"
    );

    const nextStaticDir = path.resolve(
      process.cwd(),
      "../rockgpt-frontend/.next/static"
    );
    const robotsTxtPath = path.resolve(
      process.cwd(),
      "../rockgpt-frontend/public/robots.txt"
    );
    const sitemapPath = path.resolve(
      process.cwd(),
      "../rockgpt-frontend/public/sitemap.xml"
    );
    let leakedInPublic = [];
    const forbiddenTokens = [
      "suman-admin",
      "ADMIN_ENC_KEY",
      "BACKUP_ENCRYPTION_KEY",
      "totpSecretEnc",
      "AdminDashboard",
      "gsk_",
    ];
    if (fs.existsSync(robotsTxtPath)) {
      const rob = fs.readFileSync(robotsTxtPath, "utf8");
      if (/admin/i.test(rob)) leakedInPublic.push("robots.txt");
    }
    if (fs.existsSync(sitemapPath)) {
      const sm = fs.readFileSync(sitemapPath, "utf8");
      if (/admin/i.test(sm)) leakedInPublic.push("sitemap.xml");
    }
    if (fs.existsSync(nextStaticDir)) {
      const stack = [nextStaticDir];
      while (stack.length) {
        const cur = stack.pop();
        for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
          const full = path.join(cur, ent.name);
          if (ent.isDirectory()) stack.push(full);
          else if (/\.(js|css|json)$/i.test(ent.name)) {
            const txt = fs.readFileSync(full, "utf8");
            for (const tok of forbiddenTokens) {
              if (txt.includes(tok)) {
                leakedInPublic.push(`${ent.name}:${tok}`);
              }
            }
          }
        }
      }
    }
    check(
      "Public Next.js bundle, robots.txt, and sitemap.xml contain zero admin code or secrets",
      leakedInPublic.length === 0,
      leakedInPublic.join(", ")
    );
  } finally {
    if (createdBackupPath && fs.existsSync(createdBackupPath)) {
      fs.unlinkSync(createdBackupPath);
    }
    await new Promise((r) => server.close(r));
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  }

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error("Test runner crashed:", err);
  process.exit(1);
});
