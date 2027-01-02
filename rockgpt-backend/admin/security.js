import net from "net";
import {
  CSRF_COOKIE_NAME,
  DEVICE_COOKIE_NAME,
  DEVICE_TTL_MS,
  SESSION_COOKIE_NAME,
  SESSION_MAX_TTL_MS,
  getAdminPublicOrigin,
  getTrustedProxies,
} from "./config.js";
import { timingSafeEqualStr } from "./crypto.js";

function normalizeIp(raw) {
  const cleaned = String(raw || "")
    .trim()
    .replace(/^\[|\]$/g, "")
    .replace(/:\d+$/, "")
    .replace(/^::ffff:/i, "");
  return cleaned || "unknown";
}

function ipInCidrV4(ip, cidr) {
  const [range, bitsStr] = cidr.split("/");
  const bits = Number(bitsStr);
  if (!net.isIPv4(ip) || !net.isIPv4(range) || !Number.isInteger(bits) || bits < 0 || bits > 32) {
    return false;
  }
  const toNum = (addr) =>
    addr.split(".").reduce((acc, oct) => ((acc << 8) | Number(oct)) >>> 0, 0);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (toNum(ip) & mask) === (toNum(range) & mask);
}

export function isTrustedProxyIp(remoteIp) {
  const cleanRemote = normalizeIp(remoteIp);
  if (cleanRemote === "unknown") return false;
  const configured = getTrustedProxies();
  if (!configured.length) return false;

  for (const entry of configured) {
    const cleanEntry = normalizeIp(entry.split("/")[0]);
    if (entry.includes("/")) {
      if (ipInCidrV4(cleanRemote, entry)) return true;
    } else if (cleanRemote === cleanEntry) {
      return true;
    }
  }
  return false;
}

/**
 * Extracts client IP while trusting X-Forwarded-For ONLY when the direct socket peer
 * matches ADMIN_TRUSTED_PROXIES (plus verified internal Vercel service-mesh proxy header).
 */
export function getAdminClientIp(req) {
  const directRemote = normalizeIp(req.socket?.remoteAddress || req.ip || "");

  // 1. Authenticated Next.js proxy shared-secret header (works across Vercel -> Render hops too)
  const fwdMeshIp = req.headers["x-forwarded-client-ip"];
  if (fwdMeshIp) {
    const suppliedProxySecret = String(req.headers["x-admin-proxy-secret"] || "");
    const suppliedServiceKey = String(req.headers["x-service-key"] || "");
    const expectedProxySecret = String(
      process.env.ADMIN_PROXY_SECRET || process.env.INTERNAL_SERVICE_KEY || ""
    ).trim();
    const expectedServiceKey = String(process.env.INTERNAL_SERVICE_KEY || "").trim();

    const secretMatched =
      (expectedProxySecret.length >= 16 &&
        suppliedProxySecret &&
        timingSafeEqualStr(suppliedProxySecret, expectedProxySecret)) ||
      (expectedServiceKey.length >= 16 &&
        suppliedServiceKey &&
        timingSafeEqualStr(suppliedServiceKey, expectedServiceKey));

    if (secretMatched) {
      const candidate = normalizeIp(String(fwdMeshIp).split(",")[0]);
      if (net.isIP(candidate)) return candidate;
    }
    // Fail closed if x-forwarded-client-ip arrived without a valid shared secret
    return net.isIP(directRemote) ? directRemote : "127.0.0.1";
  }

  // 2. X-Forwarded-For chain: only from trusted proxy IPs, stripping trusted hops from right
  if (isTrustedProxyIp(directRemote)) {
    const xff = req.headers["x-forwarded-for"];
    if (xff) {
      const chain = String(xff)
        .split(",")
        .map((s) => normalizeIp(s))
        .filter((s) => net.isIP(s));
      for (let i = chain.length - 1; i >= 0; i--) {
        if (!isTrustedProxyIp(chain[i])) {
          return chain[i];
        }
      }
      if (chain.length > 0) return chain[0];
    }
  }

  return net.isIP(directRemote) ? directRemote : "127.0.0.1";
}

export function verifyAdminOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const parsedOrigin = new URL(origin);
    const allowed = new Set([
      getAdminPublicOrigin(),
      "https://rockgpt-ten.vercel.app",
      "https://rockgpt.vercel.app",
      "http://localhost:3000",
      "http://127.0.0.1:3000",
      "http://localhost:5000",
      "http://127.0.0.1:5000",
      "https://localhost:3000",
      "https://localhost:5000",
    ]);

    const reqHost = req.headers["x-forwarded-host"] || req.headers.host;
    if (reqHost) {
      const proto = req.headers["x-forwarded-proto"] || (req.secure ? "https" : "http");
      allowed.add(`${proto}://${reqHost}`);
      allowed.add(`https://${reqHost}`);
    }

    return allowed.has(parsedOrigin.origin);
  } catch {
    return false;
  }
}

export function applyAdminSecurityHeaders(res) {
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "font-src 'self' data:",
      "img-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; ")
  );
  res.setHeader(
    "Strict-Transport-Security",
    "max-age=63072000; includeSubDomains; preload"
  );
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Cache-Control",
    "no-store, no-cache, must-revalidate, private"
  );
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
}

function formatHostCookie(name, value, { httpOnly = true, maxAgeSec } = {}) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "SameSite=Strict",
    "Secure",
  ];
  if (httpOnly) parts.push("HttpOnly");
  if (typeof maxAgeSec === "number") {
    parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`);
  }
  return parts.join("; ");
}

function appendSetCookie(res, cookieStr) {
  const existing = res.getHeader("Set-Cookie");
  if (!existing) {
    res.setHeader("Set-Cookie", [cookieStr]);
  } else if (Array.isArray(existing)) {
    res.setHeader("Set-Cookie", [...existing, cookieStr]);
  } else {
    res.setHeader("Set-Cookie", [String(existing), cookieStr]);
  }
}

export function setDeviceCookie(res, rawDeviceToken) {
  appendSetCookie(
    res,
    formatHostCookie(DEVICE_COOKIE_NAME, rawDeviceToken, {
      httpOnly: true,
      maxAgeSec: Math.floor(DEVICE_TTL_MS / 1000),
    })
  );
}

export function clearDeviceCookie(res) {
  appendSetCookie(
    res,
    formatHostCookie(DEVICE_COOKIE_NAME, "", { httpOnly: true, maxAgeSec: 0 })
  );
}

export function setSessionCookies(res, rawSessionId, csrfToken) {
  appendSetCookie(
    res,
    formatHostCookie(SESSION_COOKIE_NAME, rawSessionId, {
      httpOnly: true,
      maxAgeSec: Math.floor(SESSION_MAX_TTL_MS / 1000),
    })
  );
  appendSetCookie(
    res,
    formatHostCookie(CSRF_COOKIE_NAME, csrfToken, {
      httpOnly: true,
      maxAgeSec: Math.floor(SESSION_MAX_TTL_MS / 1000),
    })
  );
}

export function clearSessionCookies(res) {
  appendSetCookie(
    res,
    formatHostCookie(SESSION_COOKIE_NAME, "", { httpOnly: true, maxAgeSec: 0 })
  );
  appendSetCookie(
    res,
    formatHostCookie(CSRF_COOKIE_NAME, "", { httpOnly: true, maxAgeSec: 0 })
  );
}
