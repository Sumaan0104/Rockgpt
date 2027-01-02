import crypto from "crypto";
import argon2 from "argon2";

export const MIN_ADMIN_PASSWORD_LENGTH = 14;
export const MAX_ADMIN_PASSWORD_LENGTH = 128;

export function randomTokenHex(byteLength = 32) {
  return crypto.randomBytes(byteLength).toString("hex");
}

export function sha256Hex(value) {
  return crypto.createHash("sha256").update(String(value || ""), "utf8").digest("hex");
}

export function timingSafeEqualStr(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Derives a domain-separated 32-byte AES-256-GCM key using HKDF-SHA256.
 */
function getMasterKey() {
  const explicitKey = String(process.env.ADMIN_ENC_KEY || "").trim();
  const baseSecret =
    explicitKey.length >= 32
      ? explicitKey
      : String(process.env.JWT_SECRET || "");

  if (baseSecret.length < 32) {
    throw new Error(
      "ADMIN_ENC_KEY or JWT_SECRET (min 32 chars) is required for admin secret encryption."
    );
  }

  const derived = crypto.hkdfSync(
    "sha256",
    Buffer.from(baseSecret, "utf8"),
    Buffer.from("rockgpt-admin-hkdf-salt-2027", "utf8"),
    Buffer.from("aes-256-gcm-admin-secrets", "utf8"),
    32
  );
  return Buffer.from(derived);
}

export function encryptSecret(plaintext) {
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([
    cipher.update(String(plaintext || ""), "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ct: ct.toString("base64"),
  });
}

export function decryptSecret(payload) {
  if (!payload || typeof payload !== "string") {
    throw new Error("Encrypted payload missing");
  }
  const parsed = JSON.parse(payload);
  if (parsed?.v !== 1 || !parsed.iv || !parsed.tag || !parsed.ct) {
    throw new Error("Invalid encrypted payload format");
  }
  const key = getMasterKey();
  const iv = Buffer.from(parsed.iv, "base64");
  const tag = Buffer.from(parsed.tag, "base64");
  const ct = Buffer.from(parsed.ct, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const pt = Buffer.concat([decipher.update(ct), decipher.final()]);
  return pt.toString("utf8");
}

export async function hashAdminPassword(password) {
  const str = String(password || "");
  if (str.length < MIN_ADMIN_PASSWORD_LENGTH) {
    throw new Error(
      `Admin password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters.`
    );
  }
  if (str.length > MAX_ADMIN_PASSWORD_LENGTH) {
    throw new Error(
      `Admin password must not exceed ${MAX_ADMIN_PASSWORD_LENGTH} characters.`
    );
  }
  return argon2.hash(str, {
    type: argon2.argon2id,
    memoryCost: 65536, // 64 MiB
    timeCost: 3,
    parallelism: 1,
  });
}

export async function verifyAdminPassword(hash, candidate) {
  if (!hash || typeof candidate !== "string" || !candidate.length) {
    return false;
  }
  try {
    return await argon2.verify(hash, candidate);
  } catch {
    return false;
  }
}

export function normalizeRecoveryCode(code) {
  return String(code || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function generateRecoveryCodes(count = 10) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // unambiguous characters
  const plainCodes = [];
  const hashedCodes = [];

  for (let i = 0; i < count; i++) {
    const raw = [];
    const rnd = crypto.randomBytes(12);
    for (let j = 0; j < 12; j++) {
      raw.push(alphabet[rnd[j] % alphabet.length]);
    }
    const grouped = `${raw.slice(0, 4).join("")}-${raw.slice(4, 8).join("")}-${raw.slice(8, 12).join("")}`;
    plainCodes.push(grouped);
    hashedCodes.push({
      hash: sha256Hex(normalizeRecoveryCode(grouped)),
      usedAt: null,
    });
  }

  return { plainCodes, hashedCodes };
}

export function computeCsrfToken(sessionIdRaw, csrfSecret) {
  return crypto
    .createHmac("sha256", String(csrfSecret))
    .update(String(sessionIdRaw))
    .digest("hex");
}
