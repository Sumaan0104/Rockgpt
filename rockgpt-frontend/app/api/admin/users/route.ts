import { NextResponse } from "next/server";
import { getSessionState } from "@/lib/auth";
import { getBackendUrl } from "@/lib/backend-auth";
import { getClientIp } from "@/lib/security";

function getAllowedAdminEmails(): string[] {
  const raw = process.env.ADMIN_EMAILS || process.env.ADMIN_EMAIL || "mansurisumaan@gmail.com";
  return raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const presentedAdminKey = request.headers.get("x-admin-key")?.trim() || "";
    const session = await getSessionState(false);
    const allowedEmails = getAllowedAdminEmails();

    const sessionEmail = session.user?.email?.toLowerCase().trim() || "";
    const isAuthenticatedOwner =
      Boolean(session.user) &&
      !session.isGuest &&
      !sessionEmail.startsWith("guest-") &&
      allowedEmails.includes(sessionEmail);

    if (!presentedAdminKey) {
      if (!session.user || session.isGuest || sessionEmail.startsWith("guest-")) {
        return NextResponse.json(
          { error: "Sign in as the owner account or provide your admin access key." },
          { status: 401, headers: { "Cache-Control": "no-store, private" } }
        );
      }
      if (!isAuthenticatedOwner) {
        return NextResponse.json(
          { error: "Forbidden: Only the RockGPT owner account can view registered users." },
          { status: 403, headers: { "Cache-Control": "no-store, private" } }
        );
      }
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };

    const clientIp = getClientIp(request);
    if (clientIp) {
      headers["x-forwarded-client-ip"] = clientIp;
    }

    if (presentedAdminKey) {
      headers["x-admin-key"] = presentedAdminKey;
    }

    if (isAuthenticatedOwner && session.user) {
      if (process.env.INTERNAL_SERVICE_KEY) {
        headers["x-service-key"] = process.env.INTERNAL_SERVICE_KEY;
      }
      if (session.user.id) headers["x-user-id"] = session.user.id;
      if (session.user.email) headers["x-user-email"] = session.user.email;
      if (session.user.backend_token) {
        headers["Authorization"] = `Bearer ${session.user.backend_token}`;
      }
    }

    const backendUrl = await getBackendUrl();
    const qs = url.searchParams.toString();
    const targetUrl = `${backendUrl}/api/admin/users${qs ? `?${qs}` : ""}`;

    const backendRes = await fetch(targetUrl, {
      method: "GET",
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    });

    const data = await backendRes.json().catch(() => ({}));
    return NextResponse.json(data, {
      status: backendRes.status,
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate, private" },
    });
  } catch {
    return NextResponse.json(
      { error: "Failed to communicate with RockGPT backend." },
      { status: 502, headers: { "Cache-Control": "no-store, private" } }
    );
  }
}
