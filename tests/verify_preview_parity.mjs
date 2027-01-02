/**
 * Compares <previewBaseUrl>/suman-admin against <previewBaseUrl>/definitely-nonexistent-9911
 * across GET, HEAD, POST, OPTIONS, and a foreign Origin header.
 *
 * Usage:
 *   node tests/verify_preview_parity.mjs <preview_url_or_share_url>
 */

const rawTarget = process.argv[2] || process.env.PREVIEW_URL || "";
if (!rawTarget) {
  console.error("Usage: node tests/verify_preview_parity.mjs <preview_url_or_share_url>");
  process.exit(1);
}

const VOLATILE_HEADERS = new Set([
  "date",
  "keep-alive",
  "etag",
  "x-vercel-id",
  "age",
  "x-vercel-cache",
  "set-cookie",
  "report-to",
  "nel",
  "cf-ray",
  "rndr-id",
  "ratelimit-remaining",
  "ratelimit-reset",
]);

function normalizeHeaders(res) {
  const entries = [];
  res.headers.forEach((v, k) => {
    const lk = k.toLowerCase();
    if (VOLATILE_HEADERS.has(lk)) return;
    entries.push([lk, v]);
  });
  entries.sort((a, b) => a[0].localeCompare(b[0]));
  return Object.fromEntries(entries);
}

async function resolvePreviewBaseAndCookie(inputUrl) {
  const parsed = new URL(inputUrl);
  const baseOrigin = parsed.origin;
  let cookieHeader = process.env.VERCEL_BYPASS_COOKIE || "";

  if (parsed.searchParams.has("_vercel_share") || parsed.searchParams.has("x-vercel-protection-bypass")) {
    const res = await fetch(inputUrl, { redirect: "manual" });
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    const pairs = setCookies.map((c) => c.split(";")[0]).filter(Boolean);
    if (pairs.length) {
      cookieHeader = pairs.join("; ");
    }
  }
  return { baseOrigin, cookieHeader };
}

async function main() {
  const { baseOrigin, cookieHeader } = await resolvePreviewBaseAndCookie(rawTarget);
  console.log(`Target preview origin: ${baseOrigin}`);
  if (cookieHeader) {
    console.log(`Using Vercel protection session cookie (${cookieHeader.split("=")[0]})`);
  }

  const adminPath = (process.env.ADMIN_PATH || "/suman-admin").trim().replace(/\/+$/, "");
  const randomPath = `/definitely-nonexistent-${Date.now()}`;

  const cases = [
    { label: "GET", method: "GET", headers: {} },
    { label: "GET + foreign Origin", method: "GET", headers: { Origin: "https://evil-foreign-origin.example" } },
    { label: "HEAD", method: "HEAD", headers: {} },
    { label: "HEAD + foreign Origin", method: "HEAD", headers: { Origin: "https://evil-foreign-origin.example" } },
    {
      label: "POST",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ probe: 1 }),
    },
    {
      label: "POST + foreign Origin",
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://evil-foreign-origin.example" },
      body: JSON.stringify({ probe: 1 }),
    },
    {
      label: "OPTIONS",
      method: "OPTIONS",
      headers: { "Access-Control-Request-Method": "POST" },
    },
    {
      label: "OPTIONS + foreign Origin",
      method: "OPTIONS",
      headers: { Origin: "https://evil-foreign-origin.example", "Access-Control-Request-Method": "POST" },
    },
  ];

  let passed = 0;
  let failed = 0;

  for (const c of cases) {
    const reqHeaders = {
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      ...c.headers,
    };
    const [rAdmin, rRand] = await Promise.all([
      fetch(`${baseOrigin}${adminPath}`, {
        method: c.method,
        headers: reqHeaders,
        redirect: "manual",
        ...(c.body ? { body: c.body } : {}),
      }),
      fetch(`${baseOrigin}${randomPath}`, {
        method: c.method,
        headers: reqHeaders,
        redirect: "manual",
        ...(c.body ? { body: c.body } : {}),
      }),
    ]);

    const [bAdmin, bRand] = await Promise.all([rAdmin.text(), rRand.text()]);
    const hAdmin = normalizeHeaders(rAdmin);
    const hRand = normalizeHeaders(rRand);

    const statusOk =
      c.method === "OPTIONS" || Boolean(c.headers.Origin)
        ? rAdmin.status === rRand.status
        : rAdmin.status === 404 && rRand.status === 404;
    const headersOk = JSON.stringify(hAdmin) === JSON.stringify(hRand);
    const bodyOk = bAdmin === bRand;

    if (statusOk && headersOk && bodyOk) {
      passed++;
      console.log(`  [PASS] ${c.label}: status=${rAdmin.status} (matches rand=${rRand.status}), headers match, bodyLen=${bAdmin.length}`);
    } else {
      failed++;
      console.error(`  [FAIL] ${c.label}: admin=${rAdmin.status} vs rand=${rRand.status}`);
      if (!headersOk) {
        console.error("    admin headers:", JSON.stringify(hAdmin));
        console.error("    rand  headers:", JSON.stringify(hRand));
      }
      if (!bodyOk) {
        console.error(`    body mismatch: adminLen=${bAdmin.length} vs randLen=${bRand.length}`);
      }
    }
  }

  console.log(`\nPREVIEW PARITY SUMMARY: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Preview parity test crashed:", err);
  process.exit(1);
});
