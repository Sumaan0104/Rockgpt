import crypto from "crypto";
import { timingSafeEqualStr } from "./crypto.js";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = "";
  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(str) {
  const clean = String(str || "")
    .toUpperCase()
    .replace(/=+$/g, "")
    .replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(numBytes = 20) {
  return base32Encode(crypto.randomBytes(numBytes));
}

export function buildOtpAuthUri({ secretBase32, email, issuer = "RockGPT Admin" }) {
  const label = encodeURIComponent(`${issuer}:${email}`);
  const iss = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secretBase32)}&issuer=${iss}&algorithm=SHA1&digits=6&period=30`;
}

export function hotpCodeAtStep(secretBase32, step) {
  const key = base32Decode(secretBase32);
  const counterBuf = Buffer.alloc(8);
  const hi = Math.floor(step / 0x100000000);
  const lo = step >>> 0;
  counterBuf.writeUInt32BE(hi, 0);
  counterBuf.writeUInt32BE(lo, 4);

  const hmac = crypto.createHmac("sha1", key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

export function getTotpStep(timestampMs = Date.now()) {
  return Math.floor(timestampMs / 30_000);
}

export function generateTotpCode(secretBase32, timestampMs = Date.now()) {
  return hotpCodeAtStep(secretBase32, getTotpStep(timestampMs));
}

/**
 * Verifies a 6-digit RFC 6238 TOTP code in constant time across window [-1, 0, +1].
 * Returns { valid, matchedStep }.
 */
export function verifyTotpCode(secretBase32, candidateCode, timestampMs = Date.now()) {
  const cleanCode = String(candidateCode || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(cleanCode)) {
    return { valid: false, matchedStep: null };
  }

  const currentStep = getTotpStep(timestampMs);
  let matchedStep = null;

  for (const offset of [0, -1, 1]) {
    const step = currentStep + offset;
    const expected = hotpCodeAtStep(secretBase32, step);
    if (timingSafeEqualStr(cleanCode, expected)) {
      matchedStep = step;
    }
  }

  return {
    valid: matchedStep !== null,
    matchedStep,
  };
}
