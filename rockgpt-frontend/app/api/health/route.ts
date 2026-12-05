import { NextResponse } from "next/server";
import { getBackendUrl } from "@/lib/backend-auth";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  if (searchParams.get("warm") === "1") {
    getBackendUrl()
      .then((backendUrl) =>
        fetch(`${backendUrl}/health`, { signal: AbortSignal.timeout(4000) }).catch(() => {})
      )
      .catch(() => {});
  }

  return NextResponse.json(
    {
      status: "ok",
      service: "RockGPT Neural Engine",
      version: "5.0.0",
      uptime: process.uptime(),
    },
    { status: 200 }
  );
}
