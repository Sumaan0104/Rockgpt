import { NextResponse } from "next/server";
import { getBackendUrl } from "@/lib/backend-auth";

export async function GET() {
  try {
    const backendUrl = await getBackendUrl();
    const res = await fetch(`${backendUrl}/api/app-meta`, {
      signal: AbortSignal.timeout(3500),
      cache: "no-store",
    });
    if (res.ok) {
      const data = await res.json();
      return NextResponse.json(data, {
        headers: { "Cache-Control": "no-store" },
      });
    }
  } catch {}

  return NextResponse.json(
    {
      maintenanceMode: false,
      maintenanceMessage: "",
      features: {
        webSearch: true,
        vision: true,
        pdf: true,
        voice: true,
        googleAuth: true,
        signup: true,
      },
      announcements: [],
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
