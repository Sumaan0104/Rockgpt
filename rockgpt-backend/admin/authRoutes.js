import express from "express";
import { z } from "zod";
import AdminDeviceToken from "../models/AdminDeviceToken.js";
import AdminDevice from "../models/AdminDevice.js";
import AdminUser from "../models/AdminUser.js";
import AdminPendingChallenge from "../models/AdminPendingChallenge.js";
import AdminSession from "../models/AdminSession.js";
import {
  CSRF_COOKIE_NAME,
  DEVICE_TTL_MS,
  PENDING_STEP1_TTL_MS,
  SESSION_MAX_TTL_MS,
  getAdminPath,
} from "./config.js";
import {
  computeCsrfToken,
  decryptSecret,
  normalizeRecoveryCode,
  randomTokenHex,
  sha256Hex,
  timingSafeEqualStr,
  verifyAdminPassword,
} from "./crypto.js";
import { verifyTotpCode } from "./totp.js";
import {
  acquireEvaluationSlot,
  clearLockoutForTarget,
  recordLockoutFailure,
  releaseEvaluationSlotWithoutPenalty,
} from "./lockout.js";
import { appendAuditLog } from "./audit.js";
import { sendAdminSecurityAlert } from "./mailer.js";
import {
  applyAdminSecurityHeaders,
  getAdminClientIp,
  setDeviceCookie,
  setSessionCookies,
  clearSessionCookies,
} from "./security.js";
import {
  issuePreLoginCsrfToken,
  requireAdminSession,
  requireFreshTotpStepUp,
  requireTrustedDevice,
  resolveOptionalAdminSession,
  verifyPreLoginCsrf,
  verifySessionCsrf,
} from "./middleware.js";

const PENDING_COOKIE_NAME = "__Host-rg_admin_pending";

// Precomputed Argon2id dummy hash so non-existent email checks still spend constant work
const DUMMY_ARGON2_HASH =
  "$argon2id$v=19$m=65536,t=3,p=1$c29tZXNhbHR2YWx1ZTEyMzQ$8l0zV5t9K7pA2nC3xR1mK8fT6qW4zV9bN0xY5uE2hA8";

const loginSchema = z.object({
  email: z.string().trim().max(320),
  password: z.string().max(256),
});

const verifySchema = z.object({
  code: z.string().trim().min(1).max(40),
});

function setPendingCookie(res, rawPendingToken) {
  const cookieStr = `${PENDING_COOKIE_NAME}=${encodeURIComponent(rawPendingToken)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=180`;
  const existing = res.getHeader("Set-Cookie");
  if (!existing) res.setHeader("Set-Cookie", [cookieStr]);
  else if (Array.isArray(existing)) res.setHeader("Set-Cookie", [...existing, cookieStr]);
  else res.setHeader("Set-Cookie", [String(existing), cookieStr]);
}

function clearPendingCookie(res) {
  const cookieStr = `${PENDING_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
  const existing = res.getHeader("Set-Cookie");
  if (!existing) res.setHeader("Set-Cookie", [cookieStr]);
  else if (Array.isArray(existing)) res.setHeader("Set-Cookie", [...existing, cookieStr]);
  else res.setHeader("Set-Cookie", [String(existing), cookieStr]);
}

export function createEnrollHandler() {
  return async function handleAdminEnroll(req, res, next) {
    try {
      const rawToken = String(req.query?.token || "").trim();
      if (!/^[a-f0-9]{64}$/.test(rawToken)) {
        return next("router");
      }

      const tokenDoc = await AdminDeviceToken.findOneAndUpdate(
        {
          tokenHash: sha256Hex(rawToken),
          usedAt: null,
          expiresAt: { $gt: new Date() },
        },
        { $set: { usedAt: new Date() } },
        { returnDocument: "after" }
      );

      if (!tokenDoc) {
        return next("router");
      }

      const ip = getAdminClientIp(req);
      const rawDeviceToken = randomTokenHex(32);
      const expiresAt = new Date(Date.now() + DEVICE_TTL_MS);

      const device = await AdminDevice.create({
        cookieHash: sha256Hex(rawDeviceToken),
        label: tokenDoc.label || "Trusted Browser",
        userAgent: String(req.headers["user-agent"] || "").slice(0, 300),
        enrolledIp: ip,
        lastSeenIp: ip,
        lastSeenAt: new Date(),
        expiresAt,
      });

      await appendAuditLog({
        action: "device.enrolled",
        outcome: "success",
        ip,
        deviceId: String(device._id),
        targetType: "admin_device",
        targetId: String(device._id),
        meta: { label: device.label },
      });

      applyAdminSecurityHeaders(res);
      setDeviceCookie(res, rawDeviceToken);

      const serviceKey = String(req.headers["x-service-key"] || "");
      const expectedMesh = String(process.env.INTERNAL_SERVICE_KEY || "");
      if (
        req.headers["x-rockgpt-admin-proxy"] === "1" &&
        expectedMesh.length >= 16 &&
        timingSafeEqualStr(serviceKey, expectedMesh)
      ) {
        res.setHeader("X-Rockgpt-Admin-Routed", "1");
      }

      const adminPath = getAdminPath();
      if (req.headers.accept && req.headers.accept.includes("application/json")) {
        return res.status(200).json({ ok: true, redirect: adminPath });
      }
      return res.redirect(303, adminPath);
    } catch {
      return next("router");
    }
  };
}

export function createAdminAuthRouter() {
  const router = express.Router();

  // CSRF + session state bootstrap (requires trusted device cookie)
  router.get("/auth/csrf", requireTrustedDevice, async (req, res) => {
    const resolved = await resolveOptionalAdminSession(req);
    if (resolved) {
      const csrfToken = computeCsrfToken(
        resolved.rawSid,
        resolved.session.csrfSecret
      );
      const cookieStr = `${CSRF_COOKIE_NAME}=${encodeURIComponent(csrfToken)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${Math.floor(SESSION_MAX_TTL_MS / 1000)}`;
      res.setHeader("Set-Cookie", [cookieStr]);
      return res.json({
        authenticated: true,
        csrfToken,
        admin: {
          email: resolved.admin.email,
          lastLoginAt: resolved.admin.lastLoginAt,
        },
        expiresAt: resolved.session.expiresAt,
      });
    }

    let pendingValid = false;
    const rawPending = req.cookies?.[PENDING_COOKIE_NAME];
    if (rawPending && /^[a-f0-9]{64}$/.test(String(rawPending))) {
      const p = await AdminPendingChallenge.findOne({
        tokenHash: sha256Hex(rawPending),
        deviceId: req.adminDevice._id,
        consumedAt: null,
        expiresAt: { $gt: new Date() },
      })
        .select("_id")
        .lean();
      if (p) pendingValid = true;
    }

    const csrfToken = issuePreLoginCsrfToken(res, req.adminDevice._id);
    return res.json({
      authenticated: false,
      step: pendingValid ? "totp" : "password",
      csrfToken,
    });
  });

  // Step 1: Email + Argon2id Password (issues 3-min pending challenge cookie, no session yet)
  router.post(
    "/auth/login",
    requireTrustedDevice,
    verifyPreLoginCsrf,
    async (req, res) => {
      const ip = req.adminClientIp || getAdminClientIp(req);
      const deviceId = String(req.adminDevice._id);

      const slot = await acquireEvaluationSlot({ ip, deviceId });
      if (!slot.acquired) {
        await appendAuditLog({
          action: "auth.step1.blocked",
          outcome: "blocked",
          ip,
          deviceId,
        });
        return res.status(423).json({
          error: `Too many failed attempts. Access locked for ${slot.formattedRemaining}.`,
          locked: true,
          remainingSeconds: slot.remainingSeconds,
        });
      }

      try {
        const parsed = loginSchema.safeParse(req.body || {});
        const email = parsed.success ? parsed.data.email.toLowerCase() : "";
        const password = parsed.success ? parsed.data.password : "";

        const admin = await AdminUser.findOne({ singletonKey: "PRIMARY_ADMIN" }).lean();
        const emailMatched = Boolean(
          admin && timingSafeEqualStr(email, String(admin.email).toLowerCase())
        );
        const hashToVerify = emailMatched ? admin.passwordHash : DUMMY_ARGON2_HASH;
        const passValid = await verifyAdminPassword(hashToVerify, password);

        if (!admin || !emailMatched || !passValid) {
          const lockRes = await recordLockoutFailure(slot.keys, ip);
          await appendAuditLog({
            action: "auth.step1.failed",
            outcome: lockRes.lockedNow ? "blocked" : "failure",
            actorAdminId: admin?._id || null,
            ip,
            deviceId,
            meta: { attempts: lockRes.attempts },
          });

          if (admin?.email) {
            sendAdminSecurityAlert({
              to: admin.email,
              eventType: lockRes.lockedNow ? "blocked" : "failed_attempt",
              ip,
              deviceLabel: req.adminDevice.label,
              userAgent: req.headers["user-agent"] || "",
              details: lockRes.lockedNow
                ? "2 failed authentication attempts reached. Device and IP blocked for 6 hours."
                : `Failed password attempt (${lockRes.attempts}/2).`,
            }).catch(() => {});
          }

          return res.status(401).json({ error: "Invalid credentials." });
        }

        await releaseEvaluationSlotWithoutPenalty(slot.keys);

        // Invalidate any older pending challenges for this device
        await AdminPendingChallenge.updateMany(
          { deviceId: req.adminDevice._id, consumedAt: null },
          { $set: { consumedAt: new Date() } }
        ).catch(() => {});

        const rawPending = randomTokenHex(32);
        const expiresAt = new Date(Date.now() + PENDING_STEP1_TTL_MS);
        await AdminPendingChallenge.create({
          tokenHash: sha256Hex(rawPending),
          adminId: admin._id,
          deviceId: req.adminDevice._id,
          ip,
          expiresAt,
        });

        setPendingCookie(res, rawPending);

        await appendAuditLog({
          action: "auth.step1.passed",
          outcome: "success",
          actorAdminId: admin._id,
          ip,
          deviceId,
        });

        return res.json({
          ok: true,
          step: "totp",
          pendingExpiresInSec: 180,
        });
      } catch {
        await recordLockoutFailure(slot.keys, ip).catch(() => {});
        return res.status(401).json({ error: "Invalid credentials." });
      }
    }
  );

  // Step 2: 6-digit TOTP (or single-use recovery code) -> creates rotated session
  router.post(
    "/auth/verify",
    requireTrustedDevice,
    verifyPreLoginCsrf,
    async (req, res) => {
      const ip = req.adminClientIp || getAdminClientIp(req);
      const deviceId = String(req.adminDevice._id);

      const slot = await acquireEvaluationSlot({ ip, deviceId });
      if (!slot.acquired) {
        await appendAuditLog({
          action: "auth.step2.blocked",
          outcome: "blocked",
          ip,
          deviceId,
        });
        return res.status(423).json({
          error: `Too many failed attempts. Access locked for ${slot.formattedRemaining}.`,
          locked: true,
          remainingSeconds: slot.remainingSeconds,
        });
      }

      try {
        const parsed = verifySchema.safeParse(req.body || {});
        const code = parsed.success ? parsed.data.code : "";
        const rawPending = String(req.cookies?.[PENDING_COOKIE_NAME] || "");

        const challenge =
          /^[a-f0-9]{64}$/.test(rawPending)
            ? await AdminPendingChallenge.findOne({
                tokenHash: sha256Hex(rawPending),
                deviceId: req.adminDevice._id,
                consumedAt: null,
                expiresAt: { $gt: new Date() },
              }).lean()
            : null;

        const admin = challenge
          ? await AdminUser.findById(challenge.adminId).lean()
          : await AdminUser.findOne({ singletonKey: "PRIMARY_ADMIN" }).lean();

        if (!challenge || !admin) {
          const lockRes = await recordLockoutFailure(slot.keys, ip);
          await appendAuditLog({
            action: "auth.step2.failed",
            outcome: lockRes.lockedNow ? "blocked" : "failure",
            actorAdminId: admin?._id || null,
            ip,
            deviceId,
            meta: { reason: "missing_or_expired_pending_state", attempts: lockRes.attempts },
          });
          if (admin?.email) {
            sendAdminSecurityAlert({
              to: admin.email,
              eventType: lockRes.lockedNow ? "blocked" : "failed_attempt",
              ip,
              deviceLabel: req.adminDevice.label,
              userAgent: req.headers["user-agent"] || "",
              details: "Failed TOTP step-2 attempt (missing or expired challenge).",
            }).catch(() => {});
          }
          return res.status(401).json({ error: "Invalid credentials." });
        }

        let verified = false;
        let usedMethod = "totp";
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
              {
                $set: {
                  lastUsedTotpStep: check.matchedStep,
                  lastLoginAt: new Date(),
                },
              },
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
            {
              $set: {
                "recoveryCodes.$.usedAt": new Date(),
                lastLoginAt: new Date(),
              },
            },
            { returnDocument: "after" }
          );
          if (updated) {
            verified = true;
            usedMethod = "recovery_code";
          }
        }

        if (!verified) {
          const lockRes = await recordLockoutFailure(slot.keys, ip);
          await appendAuditLog({
            action: "auth.step2.failed",
            outcome: lockRes.lockedNow ? "blocked" : "failure",
            actorAdminId: admin._id,
            ip,
            deviceId,
            meta: { attempts: lockRes.attempts },
          });
          sendAdminSecurityAlert({
            to: admin.email,
            eventType: lockRes.lockedNow ? "blocked" : "failed_attempt",
            ip,
            deviceLabel: req.adminDevice.label,
            userAgent: req.headers["user-agent"] || "",
            details: lockRes.lockedNow
              ? "2 failed authentication attempts reached. Device and IP blocked for 6 hours."
              : `Failed 2FA verification (${lockRes.attempts}/2).`,
          }).catch(() => {});

          return res.status(401).json({ error: "Invalid credentials." });
        }

        // Consume pending challenge atomically and rotate into a fresh server-side session
        await AdminPendingChallenge.updateOne(
          { _id: challenge._id },
          { $set: { consumedAt: new Date() } }
        );
        clearPendingCookie(res);
        await clearLockoutForTarget(ip, deviceId);

        const rawSessionId = randomTokenHex(32);
        const csrfSecret = randomTokenHex(32);
        const now = new Date();
        const expiresAt = new Date(now.getTime() + SESSION_MAX_TTL_MS);

        await AdminSession.create({
          sessionHash: sha256Hex(rawSessionId),
          adminId: admin._id,
          deviceId: req.adminDevice._id,
          csrfSecret,
          ip,
          userAgent: String(req.headers["user-agent"] || "").slice(0, 300),
          tokenVersion: admin.tokenVersion,
          lastActivityAt: now,
          expiresAt,
        });

        const csrfToken = computeCsrfToken(rawSessionId, csrfSecret);
        setSessionCookies(res, rawSessionId, csrfToken);

        await appendAuditLog({
          action: "auth.login.success",
          outcome: "success",
          actorAdminId: admin._id,
          ip,
          deviceId,
          meta: { method: usedMethod },
        });

        sendAdminSecurityAlert({
          to: admin.email,
          eventType: "new_login",
          ip,
          deviceLabel: req.adminDevice.label,
          userAgent: req.headers["user-agent"] || "",
          details: `Authenticated via ${usedMethod}.`,
        }).catch(() => {});

        return res.json({
          ok: true,
          authenticated: true,
          csrfToken,
          admin: {
            email: admin.email,
            lastLoginAt: now.toISOString(),
          },
          expiresAt,
        });
      } catch {
        await recordLockoutFailure(slot.keys, ip).catch(() => {});
        return res.status(401).json({ error: "Invalid credentials." });
      }
    }
  );

  // Logout current session (requires valid device + session -> returns 404 without!)
  router.post(
    "/auth/logout",
    requireTrustedDevice,
    requireAdminSession,
    verifySessionCsrf,
    async (req, res) => {
      await AdminSession.updateOne(
        { _id: req.adminSession._id },
        { $set: { revokedAt: new Date() } }
      );
      clearSessionCookies(res);
      await appendAuditLog({
        action: "auth.logout",
        outcome: "success",
        actorAdminId: req.adminUser._id,
        ip: req.adminClientIp,
        deviceId: String(req.adminDevice._id),
      });
      return res.json({ ok: true });
    }
  );

  // Log out everywhere (step-up TOTP required)
  router.post(
    "/auth/logout-all",
    requireTrustedDevice,
    requireAdminSession,
    verifySessionCsrf,
    requireFreshTotpStepUp,
    async (req, res) => {
      await AdminUser.updateOne(
        { _id: req.adminUser._id },
        { $inc: { tokenVersion: 1 } }
      );
      await AdminSession.updateMany(
        { adminId: req.adminUser._id, revokedAt: null },
        { $set: { revokedAt: new Date() } }
      );
      clearSessionCookies(res);
      await appendAuditLog({
        action: "auth.logout_all",
        outcome: "success",
        actorAdminId: req.adminUser._id,
        ip: req.adminClientIp,
        deviceId: String(req.adminDevice._id),
      });
      return res.json({ ok: true, sessionEnded: true });
    }
  );

  return router;
}
