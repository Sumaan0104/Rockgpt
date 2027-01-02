// Automated Security & Functionality Audit for Protected /api/admin/users Endpoint
import path from "path";
import http from "http";
import { fileURLToPath } from "url";
import dotenv from "../rockgpt-backend/node_modules/dotenv/lib/main.js";
import mongoose from "../rockgpt-backend/node_modules/mongoose/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
dotenv.config({ path: path.join(ROOT, "rockgpt-backend", ".env") });
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key-rockgpt-1234567890";
process.env.ADMIN_SECRET =
  process.env.ADMIN_SECRET && process.env.ADMIN_SECRET.length >= 32
    ? process.env.ADMIN_SECRET
    : "rockgpt-test-admin-secret-at-least-32-chars";
process.env.INTERNAL_SERVICE_KEY =
  process.env.INTERNAL_SERVICE_KEY && process.env.INTERNAL_SERVICE_KEY.length >= 32
    ? process.env.INTERNAL_SERVICE_KEY
    : "rockgpt-test-internal-service-key-32-chars";

const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const ownerEmail = `owner_admin_${suffix}@gmail.com`;
const nonOwnerEmail = `regular_user_${suffix}@gmail.com`;
const unverifiedOwnerEmail = `unverified_owner_${suffix}@gmail.com`;
const testSyntheticEmail = `synthetic_${suffix}@rockgpt-test.local`;
process.env.ADMIN_EMAILS = `${ownerEmail},${unverifiedOwnerEmail}`;

import express from "../rockgpt-backend/node_modules/express/index.js";
import cookieParser from "../rockgpt-backend/node_modules/cookie-parser/index.js";
import { sanitizeInput } from "../rockgpt-backend/middleware/sanitize.js";
const { default: jwt } = await import("../rockgpt-backend/node_modules/jsonwebtoken/index.js");
const { default: adminRoutes } = await import("../rockgpt-backend/routes/admin.js");
const { default: User } = await import("../rockgpt-backend/models/User.js");

let passed = 0;
let failed = 0;

function check(name, ok, detail = "") {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "PASS" : "FAIL"} [Admin Audit] ${name}${detail ? " — " + detail : ""}`);
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  await mongoose.connect(uri, { maxPoolSize: 5, serverSelectionTimeoutMS: 12000 });

  const app = express();
  app.use(cookieParser());
  app.use(express.json({ limit: "2mb" }));
  app.use(sanitizeInput);
  app.use("/api/admin", adminRoutes);

  const createdIds = [];
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const [ownerDoc, nonOwnerDoc, unverifiedDoc, syntheticDoc] = await User.create([
      {
        name: "Owner Audit User",
        email: ownerEmail,
        isVerified: true,
        googleId: `google_${suffix}`,
        lastLoginAt: new Date(),
      },
      {
        name: "Regular User",
        email: nonOwnerEmail,
        isVerified: true,
        passwordHash: "$2b$12$fakehashforunitauditonly123456789012345678901234567890",
        lastLoginAt: new Date(),
      },
      {
        name: "Unverified Candidate",
        email: unverifiedOwnerEmail,
        isVerified: false,
      },
      {
        name: "Synthetic Test Account",
        email: testSyntheticEmail,
        isVerified: true,
      },
    ]);
    createdIds.push(ownerDoc._id, nonOwnerDoc._id, unverifiedDoc._id, syntheticDoc._id);

    const signUserJwt = (u) =>
      jwt.sign({ id: String(u._id), email: u.email, scope: "access" }, process.env.JWT_SECRET, {
        algorithm: "HS256",
        expiresIn: "1h",
      });

    // 1. Unauthenticated request blocked cleanly
    const unauth = await fetch(`${baseUrl}/api/admin/users`);
    check("Unauthenticated GET /api/admin/users returns 401", unauth.status === 401, `status=${unauth.status}`);

    // 2. Wrong x-admin-key rejected with 403
    const badKey = await fetch(`${baseUrl}/api/admin/users`, {
      headers: { "x-admin-key": "wrong-admin-key-000000000000000000" },
    });
    check("Wrong x-admin-key returns 403 Forbidden", badKey.status === 403, `status=${badKey.status}`);

    // 3. Spoofed x-user-email without valid x-service-key rejected with 401
    const spoofed = await fetch(`${baseUrl}/api/admin/users`, {
      headers: {
        "x-user-email": ownerEmail,
        "x-service-key": "forged-service-key-0000000000000000",
      },
    });
    check("Spoofed service key + owner email returns 401", spoofed.status === 401, `status=${spoofed.status}`);

    // 4. Non-owner signed-in JWT rejected with 403
    const nonOwner = await fetch(`${baseUrl}/api/admin/users`, {
      headers: { Authorization: `Bearer ${signUserJwt(nonOwnerDoc)}` },
    });
    check("Authenticated non-owner user returns 403 Forbidden", nonOwner.status === 403, `status=${nonOwner.status}`);

    // 5. Unverified account matching ADMIN_EMAILS rejected with 403
    const unverifiedOwner = await fetch(`${baseUrl}/api/admin/users`, {
      headers: { Authorization: `Bearer ${signUserJwt(unverifiedDoc)}` },
    });
    check("Unverified owner candidate rejected with 403 Forbidden", unverifiedOwner.status === 403, `status=${unverifiedOwner.status}`);

    // 6. Pending 2FA token rejected cleanly
    const twoFaToken = jwt.sign(
      { id: String(ownerDoc._id), email: ownerDoc.email, is2faPending: true, scope: "2fa_temp" },
      process.env.JWT_SECRET,
      { algorithm: "HS256", expiresIn: "10m" }
    );
    const twoFaAttempt = await fetch(`${baseUrl}/api/admin/users`, {
      headers: { Authorization: `Bearer ${twoFaToken}` },
    });
    check("2FA-pending token cannot access /api/admin/users", twoFaAttempt.status === 401 || twoFaAttempt.status === 403, `status=${twoFaAttempt.status}`);

    // 7. Valid x-admin-key succeeds & hides secrets + filters test accounts by default
    const byKeyRes = await fetch(`${baseUrl}/api/admin/users?limit=200`, {
      headers: { "x-admin-key": process.env.ADMIN_SECRET },
    });
    const byKeyJson = await byKeyRes.json();
    const rowEmails = (byKeyJson.users || []).map((u) => u.email);
    const rawStr = JSON.stringify(byKeyJson);
    check(
      "Valid x-admin-key returns HTTP 200 with summary, excludes synthetic test accounts, and leaks ZERO secrets",
      byKeyRes.status === 200 &&
        byKeyJson.success === true &&
        byKeyJson.summary?.totalUsers >= 3 &&
        byKeyJson.summary?.gmailUsers >= 3 &&
        byKeyJson.summary?.testAccountsHidden >= 1 &&
        rowEmails.includes(ownerEmail) &&
        rowEmails.includes(nonOwnerEmail) &&
        !rowEmails.includes(testSyntheticEmail) &&
        !rawStr.includes("passwordHash") &&
        !rawStr.includes("totpSecret") &&
        !rawStr.includes(`google_${suffix}`),
      `totalUsers=${byKeyJson.summary?.totalUsers} gmail=${byKeyJson.summary?.gmailUsers} hiddenTest=${byKeyJson.summary?.testAccountsHidden}`
    );

    // 8. Filter=gmail & search & includeTest=true behave accurately
    const filterRes = await fetch(
      `${baseUrl}/api/admin/users?filter=google&search=${encodeURIComponent(ownerEmail)}`,
      { headers: { "x-admin-key": process.env.ADMIN_SECRET } }
    );
    const filterJson = await filterRes.json();
    check(
      "Search + filter=google isolates exact matching Gmail user",
      filterRes.status === 200 && filterJson.users?.length === 1 && filterJson.users[0].email === ownerEmail,
      `matched=${filterJson.users?.length}`
    );

    const incTestRes = await fetch(
      `${baseUrl}/api/admin/users?includeTest=true&search=${encodeURIComponent(testSyntheticEmail)}`,
      { headers: { "x-admin-key": process.env.ADMIN_SECRET } }
    );
    const incTestJson = await incTestRes.json();
    check(
      "includeTest=true surfaces synthetic test accounts when toggled",
      incTestRes.status === 200 && incTestJson.users?.some((u) => u.email === testSyntheticEmail),
      `found=${incTestJson.users?.length}`
    );

    // 9. Valid owner JWT returns 200 OK
    const byOwnerJwt = await fetch(`${baseUrl}/api/admin/users?limit=5`, {
      headers: { Authorization: `Bearer ${signUserJwt(ownerDoc)}` },
    });
    check("Verified owner JWT accesses /api/admin/users cleanly (HTTP 200)", byOwnerJwt.status === 200, `status=${byOwnerJwt.status}`);

    // 10. Trusted Next.js proxy mesh (INTERNAL_SERVICE_KEY + verified owner email) returns 200 OK
    const byProxyMesh = await fetch(`${baseUrl}/api/admin/users?limit=5`, {
      headers: {
        "x-service-key": process.env.INTERNAL_SERVICE_KEY,
        "x-user-email": ownerEmail,
      },
    });
    check(
      "Trusted proxy service key + verified owner email accesses /api/admin/users cleanly (HTTP 200)",
      byProxyMesh.status === 200,
      `status=${byProxyMesh.status}`
    );
  } finally {
    if (createdIds.length) {
      await User.deleteMany({ _id: { $in: createdIds } }).catch(() => {});
    }
    server.close();
    await mongoose.disconnect();
  }

  console.log(`\n=== ADMIN USERS AUDIT SUMMARY: ${passed} passed, ${failed} failed ===`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Admin audit crashed:", err);
  process.exit(1);
});
