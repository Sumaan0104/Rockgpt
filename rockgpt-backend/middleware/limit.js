import rateLimit from "express-rate-limit";
import mongoose from "mongoose";
import Usage from "../models/Usage.js";
import { isServiceKeyValid } from "./auth.js";
import { getRuntimeConfig } from "../admin/runtimeConfig.js";

/**
 * Extracts verified end-user IP. Only trusts `x-forwarded-client-ip` when request
 * carries a cryptographically verified INTERNAL_SERVICE_KEY from RockGPT frontend proxy.
 */
export function getClientIpFromReq(req) {
  const serviceKey = req.headers["x-service-key"] || req.headers["x-internal-service"];
  if ((req.isService || (serviceKey && isServiceKeyValid(serviceKey))) && req.headers["x-forwarded-client-ip"]) {
    const candidate = String(req.headers["x-forwarded-client-ip"])
      .split(",")[0]
      .trim()
      .replace(/^::ffff:/i, "");
    if (/^[0-9a-fA-F:.]{3,45}$/.test(candidate)) {
      return candidate;
    }
  }
  return String(req.ip || "unknown").replace(/^::ffff:/i, "");
}

// Global DDoS / burst limiter across all API routes (configurable live in Admin Settings)
export const globalLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: async () => {
    try {
      const cfg = await getRuntimeConfig();
      return Math.max(10, Number(cfg.globalRateLimitPerMin) || 200);
    } catch {
      return 200;
    }
  },
  keyGenerator: (req) => getClientIpFromReq(req),
  validate: { keyGeneratorIpFallback: false },
  message: { error: "Too many requests from this IP. Please slow down." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Per-minute IP limiter for auth endpoints (OTP/refresh/Google)
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 60, // 60 auth requests per 15 min per IP
  keyGenerator: (req) => getClientIpFromReq(req),
  validate: { keyGeneratorIpFallback: false },
  message: { error: "Too many authentication requests. Please try again later." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Strict brute-force limiter on login & signup (10 attempts per 15 min per IP)
export const loginSignupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skip: (req) => process.env.NODE_ENV === "test" && req.headers["x-test-rate-limit"] !== "true",
  keyGenerator: (req) => getClientIpFromReq(req),
  validate: { keyGeneratorIpFallback: false },
  message: { error: "Too many login or signup attempts. Please wait 15 minutes and try again." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Chat message rate limiter: prevent automated spam loops
export const chatRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 60, // 60 messages per minute
  keyGenerator: (req) => getClientIpFromReq(req),
  validate: { keyGeneratorIpFallback: false },
  message: { error: "You are sending messages too quickly. Please pause for a moment." },
  standardHeaders: true,
  legacyHeaders: false,
});

// In-memory write-through usage cache avoids blocking every first chat token on a synchronous MongoDB roundtrip
const usageCache = new Map();

/**
 * dailyUsageLimit — Check and increment daily usage count in MongoDB
 * SEC-05: Rate-limit guests strictly by req.ip (never trust client headers)
 */
export async function dailyUsageLimit(req, res, next) {
  try {
    const serviceKey = req.headers["x-service-key"] || req.headers["x-internal-service"];

    // Authorized internal frontend service mesh calls or service users bypass daily throttling
    if (req.isService || (serviceKey && isServiceKeyValid(serviceKey))) {
      return next();
    }

    const user = req.user;
    if (user?.isSuspended) {
      return res.status(403).json({
        error: user.suspendedReason || "This account has been suspended.",
        suspended: true,
      });
    }
    const isPaid = user && (user.plan === "plus" || user.plan === "pro");

    // Paid members have unlimited usage unless explicit per-user override is configured
    if (isPaid && (user.dailyLimitOverride === null || user.dailyLimitOverride === undefined)) {
      return next();
    }

    const cfg = await getRuntimeConfig().catch(() => ({
      userDailyLimit: 500,
      guestDailyLimit: 100,
    }));

    // SEC-05: Strict IP rate-limiting for guests via Express trusted proxy
    const clientKey = user ? `user_${user._id}` : `ip_${req.ip || "unknown"}`;
    const today = new Date().toISOString().slice(0, 10); // 'YYYY-MM-DD'
    const cacheKey = `${clientKey}:${today}`;
    const maxAllowed =
      user && typeof user.dailyLimitOverride === "number"
        ? user.dailyLimitOverride
        : user
        ? cfg.userDailyLimit ?? 500
        : cfg.guestDailyLimit ?? 100;

    const cached = usageCache.get(cacheKey);
    if (cached && cached.count >= maxAllowed) {
      return res.status(429).json({
        error: `Daily limit of ${maxAllowed} messages reached. Upgrade your plan to Plus or Pro for unlimited access.`,
        limitReached: true,
        limit: maxAllowed,
        count: cached.count,
      });
    }

    if (usageCache.size > 4000) {
      const oldestKey = usageCache.keys().next().value;
      if (oldestKey) usageCache.delete(oldestKey);
    }
    const optimisticCount = (cached?.count || 0) + 1;
    usageCache.set(cacheKey, { count: optimisticCount, updatedAt: Date.now() });

    // Skip DB write if Atlas isn't connected so chat requests never stall on 10s Mongoose buffer timeouts
    if (mongoose.connection.readyState === 1) {
      Usage.findOneAndUpdate(
        { key: clientKey, date: today },
        { $inc: { count: 1 } },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
      )
        .then((usageRecord) => {
          if (usageRecord && typeof usageRecord.count === "number") {
            usageCache.set(cacheKey, { count: usageRecord.count, updatedAt: Date.now() });
          }
        })
        .catch(() => {});
    }

    next();
  } catch (err) {
    // If usage check fails, do not block user
    next();
  }
}
