export function getAdminBasePath(): string {
  const meta = document
    .querySelector('meta[name="admin-base"]')
    ?.getAttribute("content");
  if (meta && !meta.includes("__ROCKGPT_ADMIN_BASE__")) {
    return meta.replace(/\/+$/, "");
  }
  const seg = window.location.pathname.split("/").filter(Boolean)[0];
  return seg ? `/${seg}` : "/suman-admin";
}

export class StepUpRequiredError extends Error {
  constructor(message = "Fresh TOTP code required") {
    super(message);
    this.name = "StepUpRequiredError";
  }
}

export class SessionEndedError extends Error {
  constructor(message = "Session terminated") {
    super(message);
    this.name = "SessionEndedError";
  }
}

export class LockedOutError extends Error {
  remainingSeconds?: number;
  constructor(message: string, remainingSeconds?: number) {
    super(message);
    this.name = "LockedOutError";
    this.remainingSeconds = remainingSeconds;
  }
}

let currentCsrfToken = "";

export function setCsrfToken(tok: string) {
  currentCsrfToken = tok;
}

export async function adminFetch<T = unknown>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    body?: unknown;
    stepUpTotp?: string;
    rawResponse?: boolean;
  } = {}
): Promise<T> {
  const base = getAdminBasePath();
  const method = options.method || "GET";
  const headers: Record<string, string> = {};

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (method !== "GET" && currentCsrfToken) {
    headers["X-CSRF-Token"] = currentCsrfToken;
  }
  if (options.stepUpTotp) {
    headers["X-StepUp-Totp"] = options.stepUpTotp.trim();
  }

  const res = await fetch(`${base}/api${path}`, {
    method,
    credentials: "include",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (options.rawResponse && res.ok) {
    return res as unknown as T;
  }

  const data = await res.json().catch(() => ({}));

  if (res.status === 423) {
    if (data?.sessionEnded) {
      throw new SessionEndedError(data.error || "Session terminated.");
    }
    throw new LockedOutError(
      data.error || "Access temporarily locked.",
      data.remainingSeconds
    );
  }

  if (res.status === 403 && data?.stepUpRequired) {
    throw new StepUpRequiredError(data.error);
  }

  if (res.status === 401 && data?.sessionEnded) {
    throw new SessionEndedError(data.error || "Session terminated.");
  }

  if (res.status === 404) {
    throw new SessionEndedError("Session expired or unauthorized.");
  }

  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }

  return data as T;
}
