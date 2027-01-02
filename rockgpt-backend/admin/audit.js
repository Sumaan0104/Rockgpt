import AdminAuditLog from "../models/AdminAuditLog.js";
import { sha256Hex } from "./crypto.js";

const REDACTED_KEYS = new Set([
  "password",
  "passwordhash",
  "secret",
  "totpsecret",
  "totpsecretenc",
  "token",
  "code",
  "totpcode",
  "recoverycode",
  "cookie",
  "authorization",
  "apikey",
  "groqapikey",
  "geminiapikey",
  "jwtsecret",
]);

function sanitizeMeta(obj, depth = 0) {
  if (depth > 4 || obj === null || obj === undefined) return obj;
  if (typeof obj === "string") return obj.slice(0, 400);
  if (typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.slice(0, 20).map((item) => sanitizeMeta(item, depth + 1));

  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (REDACTED_KEYS.has(k.toLowerCase())) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = sanitizeMeta(v, depth + 1);
    }
  }
  return out;
}

export async function appendAuditLog({
  action,
  outcome = "success",
  actorAdminId = null,
  ip = "unknown",
  deviceId = "",
  targetType = "",
  targetId = "",
  reason = "",
  meta = {},
}) {
  try {
    const cleanMeta = sanitizeMeta(meta || {});
    const lastEntry = await AdminAuditLog.findOne({})
      .sort({ ts: -1, _id: -1 })
      .select("entryHash")
      .lean();
    const prevHash = lastEntry?.entryHash || "GENESIS";
    const ts = new Date();
    const payloadStr = JSON.stringify({
      ts: ts.toISOString(),
      action,
      outcome,
      actorAdminId: actorAdminId ? String(actorAdminId) : null,
      ip: String(ip || "unknown"),
      deviceId: String(deviceId || ""),
      targetType: String(targetType || ""),
      targetId: String(targetId || ""),
      reason: String(reason || "").slice(0, 500),
      meta: cleanMeta,
      prevHash,
    });
    const entryHash = sha256Hex(payloadStr);

    await AdminAuditLog.create({
      ts,
      action,
      outcome,
      actorAdminId: actorAdminId || null,
      ip: String(ip || "unknown"),
      deviceId: String(deviceId || ""),
      targetType: String(targetType || ""),
      targetId: String(targetId || ""),
      reason: String(reason || "").slice(0, 500),
      meta: cleanMeta,
      prevHash,
      entryHash,
    });
  } catch (err) {
    console.warn("[AdminAuditLog] Write failed:", err?.message || err);
  }
}
