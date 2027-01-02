/**
 * Centralized configuration & constants for the RockGPT /suman-admin subsystem.
 */

export const DEVICE_COOKIE_NAME = "__Host-rg_admin_dev";
export const SESSION_COOKIE_NAME = "__Host-rg_admin_sid";
export const CSRF_COOKIE_NAME = "__Host-rg_admin_csrf";

export const ENROLL_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const PENDING_STEP1_TTL_MS = 3 * 60 * 1000; // 3 minutes
export const SESSION_IDLE_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const SESSION_MAX_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
export const LOCKOUT_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const LOCKOUT_MAX_ATTEMPTS = 2; // 2 failed attempts (password + code combined)
export const DEVICE_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 days

export function getAdminPath() {
  const raw = String(process.env.ADMIN_PATH || "/suman-admin").trim();
  const stripped = raw.replace(/^\/+|\/+$/g, "");
  if (!/^[a-zA-Z0-9_-]{3,64}$/.test(stripped)) {
    throw new Error(
      "Invalid ADMIN_PATH: must be 3-64 alphanumeric, hyphen, or underscore characters."
    );
  }
  return `/${stripped}`;
}

export function getAdminPublicOrigin() {
  const appUrl = (
    process.env.ADMIN_PUBLIC_ORIGIN ||
    process.env.APP_URL ||
    "https://rockgpt-ten.vercel.app"
  )
    .trim()
    .replace(/\/$/, "");
  return appUrl;
}

/**
 * Parses configured trusted proxies (comma-separated IPs or IPv4 CIDR ranges).
 * Example: ADMIN_TRUSTED_PROXIES="127.0.0.1,::1,10.0.0.0/8"
 */
export function getTrustedProxies() {
  const raw = String(process.env.ADMIN_TRUSTED_PROXIES || "").trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Estimates USD cost for common Groq / Gemini models from token counts.
 * Uses approximate public list pricing per 1M tokens.
 */
const MODEL_PRICING_PER_1M = {
  "openai/gpt-oss-20b": { in: 0.1, out: 0.3 },
  "openai/gpt-oss-120b": { in: 0.15, out: 0.75 },
  "openai/gpt-oss-safeguard-20b": { in: 0.1, out: 0.3 },
  "qwen/qwen3.8-27b": { in: 0.2, out: 0.6 },
  "meta-llama/llama-4-scout-17b-16e-instruct": { in: 0.11, out: 0.34 },
  "gemini-2.5-flash": { in: 0.15, out: 0.6 },
};

export function estimateCostUsd(model, tokensIn = 0, tokensOut = 0) {
  const rates = MODEL_PRICING_PER_1M[String(model || "").trim()] || {
    in: 0.12,
    out: 0.4,
  };
  const inCost = (Math.max(0, Number(tokensIn) || 0) / 1_000_000) * rates.in;
  const outCost = (Math.max(0, Number(tokensOut) || 0) / 1_000_000) * rates.out;
  return Number((inCost + outCost).toFixed(8));
}
