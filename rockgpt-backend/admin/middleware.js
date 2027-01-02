import crypto from "crypto";
import AdminDevice from "../models/AdminDevice.js";
import AdminSession from "../models/AdminSession.js";
import AdminUser from "../models/AdminUser.js";
import {
  CSRF_COOKIE_NAME,
  DEVICE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  SESSION_IDLE_TTL_MS,
  getAdminPath,
} from "./config.js";
import {
  computeCsrfToken,
  randomTokenHex,
  sha256Hex,
  timingSafeEqualStr,
} from "./crypto.js";
import { decryptSecret } from "./crypto.js";
import { verifyTotpCode } from "./totp.js";
import { normalizeRecoveryCode } from "./crypto.js";
import {
  acquireEvaluationSlot,
  clearLockoutForTarget,
  recordLockoutFailure,
} from "./lockout.js";
import { appendAuditLog } from "./audit.js";
import { sendAdminSecurityAlert } from "./mailer.js";
import {
  applyAdminSecurityHeaders,
  clearSessionCookies,
  getAdminClientIp,
  verifyAdminOrigin,
} from "./security.js";

function getPreLoginHmacKey() {
  const base = String(process.env.ADMIN_ENC_KEY || process.env.JWT_SECRET || "");
  return crypto
    .createHmac("sha256", base)
    .update("rockgpt-prelogin-csrf-v1")
    .digest();
}

export function issuePreLoginCsrfToken(res, deviceId) {
  const nonce = randomTokenHex(16);
  const sig = crypto
    .createHmac("sha256", getPreLoginHmacKey())
    .update(`${String(deviceId)}:${nonce}`)
    .digest("hex");
  const token = `${nonce}.${sig}`;
  const cookieStr = `${CSRF_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=900`;
  const existing = res.getHeader("Set-Cookie");
  if (!existing) res.setHeader("Set-Cookie", [cookieStr]);
  else if (Array.isArray(existing)) res.setHeader("Set-Cookie", [...existing, cookieStr]);
  else res.setHeader("Set-Cookie", [String(existing), cookieStr]);
  return token;
}

export function verifyPreLoginCsrf(req, res, next) {
  if (!verifyAdminOrigin(req)) {
    return res.status(403).json({ error: "Cross-origin request rejected." });
  }
  const cookieTok = String(req.cookies?.[CSRF_COOKIE_NAME] || "");
  const headerTok = String(req.headers["x-csrf-token"] || "");
  if (!cookieTok || !headerTok || !timingSafeEqualStr(cookieTok, headerTok)) {
    return res.status(403).json({ error: "CSRF validation failed." });
  }
  const dotIdx = cookieTok.indexOf(".");
  if (dotIdx <= 0) {
    return res.status(403).json({ error: "CSRF validation failed." });
  }
  const nonce = cookieTok.slice(0, dotIdx);
  const sig = cookieTok.slice(dotIdx + 1);
  const expected = crypto
    .createHmac("sha256", getPreLoginHmacKey())
    .update(`${String(req.adminDevice._id)}:${nonce}`)
    .digest("hex");
  if (!timingSafeEqualStr(sig, expected)) {
    return res.status(403).json({ error: "CSRF validation failed." });
  }
  next();
}

/**
 * Stealth trusted-device verification gate.
 * Without a valid, non-revoked, unexpired __Host- device cookie stored hashed in DB,
 * calls next() immediately with ZERO extra headers so the response is byte-identical
 * to a random non-existent 404 URL.
 */
export async function requireTrustedDevice(req, res, next) {
  try {
    const rawDev = req.cookies?.[DEVICE_COOKIE_NAME];
    if (!rawDev || !/^[a-f0-9]{64}$/.test(String(rawDev))) {
      return next("router");
    }

    const device = await AdminDevice.findOne({
      cookieHash: sha256Hex(rawDev),
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    }).lean();

    if (!device) {
      return next("router");
    }

    const ip = getAdminClientIp(req);
    AdminDevice.updateOne(
      { _id: device._id },
      { $set: { lastSeenAt: new Date(), lastSeenIp: ip } }
    ).catch(() => {});

    req.adminDevice = device;
    req.adminClientIp = ip;
    applyAdminSecurityHeaders(res);

    // Signal trusted routing for internal same-origin frontend proxy
    const serviceKey = String(req.headers["x-service-key"] || "");
    const expectedMesh = String(process.env.INTERNAL_SERVICE_KEY || "");
    if (
      req.headers["x-rockgpt-admin-proxy"] === "1" &&
      expectedMesh.length >= 16 &&
      timingSafeEqualStr(serviceKey, expectedMesh)
    ) {
      res.setHeader("X-Rockgpt-Admin-Routed", "1");
    }

    return next();
  } catch {
    return next("router");
  }
}

/**
 * Resolves valid AdminSession if present without blocking (used on bootstrap/HTML routes).
 */
export async function resolveOptionalAdminSession(req) {
  try {
    const rawSid = req.cookies?.[SESSION_COOKIE_NAME];
    if (!rawSid || !/^[a-f0-9]{64}$/.test(String(rawSid))) return null;

    const now = Date.now();
    const session = await AdminSession.findOne({
      sessionHash: sha256Hex(rawSid),
      revokedAt: null,
    }).lean();
    if (!session) return null;

    if (String(session.deviceId) !== String(req.adminDevice._id)) {
      return null;
    }

    const idleExceeded =
      now - new Date(session.lastActivityAt).getTime() > SESSION_IDLE_TTL_MS;
    const maxExceeded = now > new Date(session.expiresAt).getTime();
    if (idleExceeded || maxExceeded) {
      await AdminSession.updateOne(
        { _id: session._id },
        { $set: { revokedAt: new Date() } }
      ).catch(() => {});
      return null;
    }

    const admin = await AdminUser.findById(session.adminId).lean();
    if (!admin || admin.tokenVersion !== session.tokenVersion) {
      await AdminSession.updateOne(
        { _id: session._id },
        { $set: { revokedAt: new Date() } }
      ).catch(() => {});
      return null;
    }

    return { rawSid, session, admin };
  } catch {
    return null;
  }
}

/**
 * Mandatory server-side session gate for all admin panel APIs.
 * Missing, forged, expired, idle-timed-out, or logged-out cookies fall through cleanly
 * to the canonical 404 handler.
 */
export async function requireAdminSession(req, res, next) {
  const resolved = await resolveOptionalAdminSession(req);
  if (!resolved) {
    return next("router");
  }

  req.rawSessionId = resolved.rawSid;
  req.adminSession = resolved.session;
  req.adminUser = resolved.admin;

  // Slide idle timestamp on active use
  AdminSession.updateOne(
    { _id: resolved.session._id },
    { $set: { lastActivityAt: new Date(), ip: req.adminClientIp || getAdminClientIp(req) } }
  ).catch(() => {});

  return next();
}

/**
 * Strict Origin + Session-Bound CSRF guard on every state-changing admin API request.
 */
export function verifySessionCsrf(req, res, next) {
  if (!verifyAdminOrigin(req)) {
    appendAuditLog({
      action: "security.origin_rejected",
      outcome: "failure",
      actorAdminId: req.adminUser?._id,
      ip: req.adminClientIp || getAdminClientIp(req),
      deviceId: String(req.adminDevice?._id || ""),
      meta: { origin: req.headers.origin || "", path: req.originalUrl },
    });
    return res.status(403).json({ error: "Cross-origin request rejected." });
  }

  const cookieTok = String(req.cookies?.[CSRF_COOKIE_NAME] || "");
  const headerTok = String(req.headers["x-csrf-token"] || "");
  const expected = computeCsrfToken(req.rawSessionId, req.adminSession.csrfSecret);

  if (
    !cookieTok ||
    !headerTok ||
    !timingSafeEqualStr(cookieTok, headerTok) ||
    !timingSafeEqualStr(headerTok, expected)
  ) {
    appendAuditLog({
      action: "security.csrf_rejected",
      outcome: "failure",
      actorAdminId: req.adminUser?._id,
      ip: req.adminClientIp || getAdminClientIp(req),
      deviceId: String(req.adminDevice?._id || ""),
      meta: { path: req.originalUrl },
    });
    return res.status(403).json({ error: "CSRF validation failed." });
  }

  return next();
}

/**
 * Fresh TOTP step-up verification required before destructive actions, exports,
 * API key changes, or security setting changes.
 * Wrong codes here count toward the same 2-attempt lockout and immediately end the session.
 */
export async function requireFreshTotpStepUp(req, res, next) {
  const ip = req.adminClientIp || getAdminClientIp(req);
  const deviceId = String(req.adminDevice._id);
  const code = String(
    req.headers["x-stepup-totp"] || req.body?.stepUpTotp || ""
  ).trim();

  if (!code) {
    return res.status(403).json({
      error: "Fresh 6-digit TOTP code is required to complete this action.",
      stepUpRequired: true,
    });
  }

  const slot = await acquireEvaluationSlot({ ip, deviceId });
  if (!slot.acquired) {
    await AdminSession.updateOne(
      { _id: req.adminSession._id },
      { $set: { revokedAt: new Date() } }
    ).catch(() => {});
    clearSessionCookies(res);

    await appendAuditLog({
      action: "auth.step_up.blocked",
      outcome: "blocked",
      actorAdminId: req.adminUser._id,
      ip,
      deviceId,
      meta: { path: req.originalUrl },
    });

    return res.status(423).json({
      error: `Too many failed attempts. Access locked for ${slot.formattedRemaining}.`,
      locked: true,
      remainingSeconds: slot.remainingSeconds,
      sessionEnded: true,
    });
  }

  try {
    const admin = await AdminUser.findById(req.adminUser._id).lean();
    if (!admin) {
      await recordLockoutFailure(slot.keys, ip);
      await AdminSession.updateOne(
        { _id: req.adminSession._id },
        { $set: { revokedAt: new Date() } }
      );
      clearSessionCookies(res);
      return res.status(401).json({ error: "Invalid credentials.", sessionEnded: true });
    }

    let verified = false;
    const totpSecret = decryptSecret(admin.totpSecretEnc);

    if (/^\d{6}$/.test(code)) {
      const check = verifyTotpCode(totpSecret, code);
      if (check.valid && check.matchedStep !== null) {
        const updated = await AdminUser.findOneAndUpdate(
          {
            _id: admin._id,
            $or: [
              { lastUsedTotpStep: null },
              { lastUsedTotpStep: { $lt: check.matchedStep } },
            ],
          },
          { $set: { lastUsedTotpStep: check.matchedStep } },
          { returnDocument: "after" }
        );
        if (updated) verified = true;
      }
    } else {
      const normHash = sha256Hex(normalizeRecoveryCode(code));
      const updated = await AdminUser.findOneAndUpdate(
        {
          _id: admin._id,
          recoveryCodes: { $elemMatch: { hash: normHash, usedAt: null } },
        },
        { $set: { "recoveryCodes.$.usedAt": new Date() } },
        { returnDocument: "after" }
      );
      if (updated) verified = true;
    }

    if (!verified) {
      const lockRes = await recordLockoutFailure(slot.keys, ip);

      // End session immediately on failed step-up code
      await AdminSession.updateOne(
        { _id: req.adminSession._id },
        { $set: { revokedAt: new Date() } }
      );
      clearSessionCookies(res);

      await appendAuditLog({
        action: "auth.step_up.failed",
        outcome: lockRes.lockedNow ? "blocked" : "failure",
        actorAdminId: admin._id,
        ip,
        deviceId,
        meta: { path: req.originalUrl, attempts: lockRes.attempts },
      });

      sendAdminSecurityAlert({
        to: admin.email,
        eventType: lockRes.lockedNow ? "blocked" : "step_up_failed",
        ip,
        deviceLabel: req.adminDevice.label,
        userAgent: req.headers["user-agent"] || "",
        details: `Failed TOTP step-up on ${req.originalUrl}; active session terminated.`,
      }).catch(() => {});

      return res.status(401).json({
        error: "Invalid credentials.",
        sessionEnded: true,
      });
    }

    await clearLockoutForTarget(ip, deviceId);
    req.stepUpVerified = true;
    return next();
  } catch (err) {
    await recordLockoutFailure(slot.keys, ip).catch(() => {});
    await AdminSession.updateOne(
      { _id: req.adminSession._id },
      { $set: { revokedAt: new Date() } }
    ).catch(() => {});
    clearSessionCookies(res);
    return res.status(401).json({ error: "Invalid credentials.", sessionEnded: true });
  }
}

export function adminRoutePath() {
  return getAdminPath();
}
