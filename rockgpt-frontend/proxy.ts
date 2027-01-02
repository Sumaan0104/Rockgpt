import { type NextRequest, NextResponse } from "next/server";
import { getClientIp, getCorsOriginHeader, isTrustedOrigin, SECURITY_HEADERS } from "@/lib/security";

function buildCspHeader(): string {
  const directives = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://va.vercel-scripts.com https://accounts.google.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "worker-src 'self'",
    "manifest-src 'self'",
    "connect-src 'self' https://rockgpt.onrender.com https://generativelanguage.googleapis.com https://api.groq.com https://image.pollinations.ai https://accounts.google.com https://oauth2.googleapis.com https://www.googleapis.com https://vitals.vercel-insights.com",
    "frame-src 'self' https://accounts.google.com",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' https://accounts.google.com",
  ];
  return directives.join("; ");
}

function getConfiguredBackendBase(): string {
  return (
    process.env.BACKEND_URL ||
    process.env.VITE_BACKEND_URL ||
    "https://rockgpt.onrender.com"
  )
    .trim()
    .replace(/\/$/, "");
}

async function tryStealthAdminRelay(request: NextRequest): Promise<NextResponse | null> {
  const rawAdminPath = (process.env.ADMIN_PATH || "/suman-admin").trim().replace(/\/+$/, "");
  if (!rawAdminPath || !rawAdminPath.startsWith("/")) return null;

  const { pathname, search } = request.nextUrl;
  if (pathname !== rawAdminPath && !pathname.startsWith(`${rawAdminPath}/`)) {
    return null;
  }

  const rawDevCookie = request.cookies.get("__Host-rg_admin_dev")?.value?.trim() || "";
  const hasDeviceCookie = /^[a-f0-9]{64}$/i.test(rawDevCookie);
  const method = request.method.toUpperCase();
  const isEnrollLink =
    method === "GET" &&
    pathname === `${rawAdminPath}/enroll` &&
    /^[a-f0-9]{64}$/i.test((request.nextUrl.searchParams.get("token") || "").trim());

  // Fast-path stealth 404: without a device cookie and not an enrolment link,
  // do not call the backend at all — fall through to normal Next.js 404.
  if (!hasDeviceCookie && !isEnrollLink) {
    return null;
  }

  try {
    const backendBase =
      process.env.NODE_ENV !== "production"
        ? "http://127.0.0.1:5000"
        : getConfiguredBackendBase();
    const fwdHeaders = new Headers();
    for (const h of [
      "cookie",
      "origin",
      "accept",
      "content-type",
      "user-agent",
      "x-csrf-token",
      "x-stepup-totp",
    ]) {
      const val = request.headers.get(h);
      if (val) fwdHeaders.set(h, val);
    }
    fwdHeaders.set("x-forwarded-client-ip", getClientIp(request));
    fwdHeaders.set("x-rockgpt-admin-proxy", "1");
    const serviceKey = (process.env.INTERNAL_SERVICE_KEY || "").trim();
    if (serviceKey) {
      fwdHeaders.set("x-service-key", serviceKey);
    }
    const proxySecret = (
      process.env.ADMIN_PROXY_SECRET ||
      process.env.INTERNAL_SERVICE_KEY ||
      ""
    ).trim();
    if (proxySecret) {
      fwdHeaders.set("x-admin-proxy-secret", proxySecret);
    }
    const hostHdr = request.headers.get("x-forwarded-host") || request.headers.get("host");
    if (hostHdr) fwdHeaders.set("x-forwarded-host", hostHdr);
    const protoHdr = request.headers.get("x-forwarded-proto");
    if (protoHdr) fwdHeaders.set("x-forwarded-proto", protoHdr);

    const body =
      method !== "GET" && method !== "HEAD" ? await request.arrayBuffer() : undefined;

    const backendRes = await fetch(`${backendBase}${pathname}${search}`, {
      method,
      headers: fwdHeaders,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });

    // Only relay if backend explicitly verified trusted device or valid enrollment token
    if (backendRes.headers.get("x-rockgpt-admin-routed") !== "1") {
      return null;
    }

    const outHeaders = new Headers();
    backendRes.headers.forEach((value, key) => {
      const lk = key.toLowerCase();
      if (
        lk === "x-rockgpt-admin-routed" ||
        lk === "transfer-encoding" ||
        lk === "connection" ||
        lk === "content-encoding" ||
        lk === "content-length"
      ) {
        return;
      }
      if (lk !== "set-cookie") {
        outHeaders.set(key, value);
      }
    });
    const setCookies = backendRes.headers.getSetCookie
      ? backendRes.headers.getSetCookie()
      : [];

    if (backendRes.status >= 300 && backendRes.status < 400) {
      const loc = backendRes.headers.get("location");
      if (loc) {
        const reqOrigin = (() => {
          const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
          const proto = request.headers.get("x-forwarded-proto") || new URL(request.url).protocol.replace(":", "");
          return host ? `${proto}://${host}` : new URL(request.url).origin;
        })();
        const targetUrl = new URL(loc, reqOrigin);
        outHeaders.delete("location");
        const redir = NextResponse.redirect(targetUrl, backendRes.status);
        outHeaders.forEach((v, k) => redir.headers.set(k, v));
        for (const sc of setCookies) redir.headers.append("Set-Cookie", sc);
        return redir;
      }
    }

    for (const sc of setCookies) {
      outHeaders.append("Set-Cookie", sc);
    }

    const resBody =
      backendRes.status === 204 || backendRes.status === 304
        ? null
        : await backendRes.arrayBuffer();

    return new NextResponse(resBody, {
      status: backendRes.status,
      headers: outHeaders,
    });
  } catch (err) {
    console.error("[Admin Relay Error]", request.nextUrl.pathname, err);
    return null;
  }
}

export async function proxy(request: NextRequest) {
  const adminRelay = await tryStealthAdminRelay(request);
  if (adminRelay) {
    return adminRelay;
  }

  const { pathname } = request.nextUrl;
  const isApi = pathname.startsWith("/api/");
  const method = request.method.toUpperCase();

  if (isApi) {
    const corsOrigin = getCorsOriginHeader(request);

    // Handle preflight strictly against trusted origins only
    if (method === "OPTIONS") {
      if (request.headers.get("origin") && !corsOrigin) {
        return new NextResponse(null, { status: 403, headers: SECURITY_HEADERS });
      }
      const preflightHeaders = new Headers(SECURITY_HEADERS);
      if (corsOrigin) {
        preflightHeaders.set("Access-Control-Allow-Origin", corsOrigin);
        preflightHeaders.set("Access-Control-Allow-Credentials", "true");
        preflightHeaders.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
        preflightHeaders.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Admin-Key");
        preflightHeaders.set("Vary", "Origin");
      }
      return new NextResponse(null, { status: 204, headers: preflightHeaders });
    }

    // CSRF Origin verification for state-changing API routes
    if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && !isTrustedOrigin(request)) {
      return NextResponse.json(
        { error: { code: "forbidden_origin", message: "Cross-origin request rejected." } },
        { status: 403, headers: SECURITY_HEADERS }
      );
    }

    const res = NextResponse.next();
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
      res.headers.set(k, v);
    }
    res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
    if (corsOrigin) {
      res.headers.set("Access-Control-Allow-Origin", corsOrigin);
      res.headers.set("Access-Control-Allow-Credentials", "true");
      res.headers.set("Vary", "Origin");
    }
    return res;
  }

  const res = NextResponse.next();
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    res.headers.set(k, v);
  }
  res.headers.set("Content-Security-Policy", buildCspHeader());
  return res;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
