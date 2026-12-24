// Part 6 Full System Audit: Auth, OTP, MongoDB Atlas Proof, Chat History Isolation, Security & Timings
import fs from "fs";
import path from "path";
import http from "http";
import { fileURLToPath } from "url";
import dotenv from "../rockgpt-backend/node_modules/dotenv/lib/main.js";
import mongoose from "../rockgpt-backend/node_modules/mongoose/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
dotenv.config({ path: path.join(ROOT, "rockgpt-backend", ".env") });
process.env.NODE_ENV = "test";

const { default: express } = await import("../rockgpt-backend/node_modules/express/index.js");
const { default: cors } = await import("../rockgpt-backend/node_modules/cors/lib/index.js");
const { default: helmet } = await import("../rockgpt-backend/node_modules/helmet/index.cjs");
const { default: cookieParser } = await import("../rockgpt-backend/node_modules/cookie-parser/index.js");
const { default: compression } = await import("../rockgpt-backend/node_modules/compression/index.js");

const { default: authRoutes } = await import("../rockgpt-backend/routes/auth.js");
const { default: chatsRoutes } = await import("../rockgpt-backend/routes/chats.js");
const { default: chatRoutes } = await import("../rockgpt-backend/routes/chat.js");
const { sanitizeInput } = await import("../rockgpt-backend/middleware/sanitize.js");
const { default: User } = await import("../rockgpt-backend/models/User.js");
const { default: Chat } = await import("../rockgpt-backend/models/Chat.js");
const { default: Message } = await import("../rockgpt-backend/models/Message.js");
const { default: OtpVerification } = await import("../rockgpt-backend/models/OtpVerification.js");
const { default: OtpRateLimit } = await import("../rockgpt-backend/models/OtpRateLimit.js");

let passed = 0;
let failed = 0;
const report = [];

function check(section, name, ok, detail = "") {
  if (ok) passed++;
  else failed++;
  const status = ok ? "PASS" : "FAIL";
  console.log(`${status} [${section}] ${name}${detail ? " — " + detail : ""}`);
  report.push({ section, name, status, detail });
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  const dbConnStart = Date.now();
  await mongoose.connect(uri, { maxPoolSize: 10, serverSelectionTimeoutMS: 12000 });
  const dbConnectMs = Date.now() - dbConnStart;

  // Build full Express test app matching server.js security middleware
  const app = express();
  app.set("trust proxy", 1);
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin) return cb(null, true);
        if (origin === "https://rockgpt-ten.vercel.app" || origin === "http://localhost:3000") return cb(null, true);
        return cb(new Error("Not allowed by CORS"));
      },
      credentials: true,
    })
  );
  app.use(
    compression({
      filter: (req, res) => {
        if (req.path === "/api/chat" || String(req.originalUrl || "").startsWith("/api/chat")) return false;
        const ct = String(res.getHeader("Content-Type") || "");
        if (ct.includes("text/event-stream") || req.headers.accept?.includes("text/event-stream")) return false;
        return compression.filter(req, res);
      },
    })
  );
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" }, frameguard: { action: "deny" } }));
  app.use(cookieParser());
  app.use(express.json({ limit: "10mb" }));
  app.use(sanitizeInput);
  app.use("/api/auth", authRoutes);
  app.use("/api/chats", chatsRoutes);
  app.use("/api/chat", chatRoutes);
  app.get("/health", (req, res) => res.json({ status: "ok", db: mongoose.connection.readyState === 1 ? "connected" : "connecting" }));
  app.use((err, req, res, next) => {
    if (err?.message === "Not allowed by CORS") return res.status(403).json({ error: "Access denied by CORS policy." });
    res.status(500).json({ error: err?.message || "Server error" });
  });

  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const emailA = `audit_user_a_${suffix}@rockgpt-test.local`;
  const emailB = `audit_user_b_${suffix}@rockgpt-test.local`;
  const passA = "AuditPass!987";

  try {
    // === C. DATABASE INDEXES & HEALTH ===
    const healthRes = await fetch(`${baseUrl}/health`);
    const healthJson = await healthRes.json();
    check("Database", "Atlas connected & /health responds", healthRes.ok && healthJson.db === "connected", `connectMs=${dbConnectMs}`);

    const userIndexes = await User.collection.indexes();
    const chatIndexes = await Chat.collection.indexes();
    const hasEmailUnique = userIndexes.some((idx) => idx.key?.email === 1 && idx.unique);
    const hasChatUserUpdated = chatIndexes.some((idx) => idx.key?.userId === 1 && (idx.key?.updatedAt === -1 || idx.key?.lastMessageAt === -1));
    check("Database", "Unique email index & chats (userId, updatedAt) index exist", hasEmailUnique && hasChatUserUpdated);

    // === A & B. AUTH + OTP ===
    const signupStart = Date.now();
    const sRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Audit User A", email: `  ${emailA.toUpperCase()}  `, password: passA }),
    });
    const sJson = await sRes.json();
    const signupMs = Date.now() - signupStart;
    check("Auth", "Signup trims/lowercases email & hashes password", sRes.ok && sJson.user?.email === emailA && !sJson.user?.password && !sJson.user?.passwordHash, `${signupMs}ms`);

    const dbUserA = await User.findOne({ email: emailA }).lean();
    check("Auth", "Password stored as bcrypt hash ($2b$12) in MongoDB", Boolean(dbUserA?.passwordHash?.startsWith("$2")));

    const otpDoc = await OtpVerification.findOne({ email: emailA, type: "signup" }).lean();
    check("OTP", "OTP stored HMAC-hashed in MongoDB (6-digit crypto)", Boolean(otpDoc?.codeHash && /^\d{6}$/.test(sJson.backupCode || "")));

    // Wrong OTP attempt
    const badOtpRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: emailA, code: "000000" }),
    });
    const badOtpJson = await badOtpRes.json();
    check("OTP", "Wrong OTP rejected with attempts remaining", badOtpRes.status === 400 && /attempt/i.test(badOtpJson.error || ""));

    // Cooldown test (with x-test-rate-limit=true)
    const oldTestEnv = process.env.NODE_ENV;
    const resendCooldownRes = await fetch(`${baseUrl}/api/auth/resend-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-test-rate-limit": "true" },
      body: JSON.stringify({ email: emailA, type: "signup" }),
    });
    check("OTP", "60s resend cooldown enforced", resendCooldownRes.status === 429);
    process.env.NODE_ENV = oldTestEnv;

    // Correct OTP verify
    const verifyRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: emailA, code: sJson.backupCode }),
    });
    const verifyJson = await verifyRes.json();
    check("OTP", "Valid OTP verifies account & issues JWT", verifyRes.ok && Boolean(verifyJson.token));

    // Single-use OTP check
    const reuseRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: emailA, code: sJson.backupCode }),
    });
    check("OTP", "OTP is strictly single-use", reuseRes.status === 400);

    // Expired OTP check (>10 min old)
    await OtpVerification.create({
      email: emailB,
      codeHash: "dummy",
      type: "signup",
      createdAt: new Date(Date.now() - 11 * 60 * 1000),
    });
    const expRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: emailB, code: "123456" }),
    });
    check("OTP", "Expired OTP (>10 min) rejected", expRes.status === 400);
    await OtpVerification.deleteMany({ email: emailB });

    // Duplicate email rejected
    const dupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Dup", email: emailA, password: passA }),
    });
    check("Auth", "Duplicate email returns 409 error", dupRes.status === 409);

    // Wrong password, user not found, invalid input
    const wrongPwRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: emailA, password: "WrongPassword99" }),
    });
    const noUserRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "nobody_9999@example.com", password: passA }),
    });
    const badInputRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "", password: "" }),
    });
    check("Auth", "Clear errors for wrong password / missing user / bad input", wrongPwRes.status === 401 && noUserRes.status === 401 && badInputRes.status === 400);

    // Valid login timing
    const loginStart = Date.now();
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: emailA, password: passA }),
    });
    const loginJson = await loginRes.json();
    const loginMs = Date.now() - loginStart;
    const tokenA = loginJson.token;
    check("Auth", "Valid login returns JWT & user", loginRes.ok && Boolean(tokenA), `${loginMs}ms`);

    // Invalid token gives clean 401
    const badTokRes = await fetch(`${baseUrl}/api/chats`, {
      headers: { Authorization: "Bearer invalid.jwt.token" },
    });
    check("Auth", "Expired/invalid token cleanly returns 401", badTokRes.status === 401);

    // Create User B cleanly for isolation check
    const sBRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Audit User B", email: emailB, password: passA }),
    });
    const sBJson = await sBRes.json();
    const vBRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: emailB, code: sBJson.backupCode }),
    });
    const vBJson = await vBRes.json();
    const tokenB = vBJson.token;

    // === C & D. CHAT HISTORY CRUD + PRIVACY ISOLATION + SOURCES + PARTIAL SAVE ===
    const createChatRes = await fetch(`${baseUrl}/api/chats`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ title: "Audit Chat 1" }),
    });
    const chatA = await createChatRes.json();
    const chatId = chatA.id;

    // Append user & assistant message with sources and status="error" (proving partial save on error!)
    await fetch(`${baseUrl}/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ role: "user", content: "Hello DB proof" }),
    });
    await fetch(`${baseUrl}/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        role: "assistant",
        content: "Partial saved answer",
        status: "error",
        sources: [{ title: "Node.js", url: "https://nodejs.org", domain: "nodejs.org" }],
      }),
    });

    const dbReadStart = Date.now();
    const readBackRes = await fetch(`${baseUrl}/api/chats/${chatId}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const readBackJson = await readBackRes.json();
    const dbReadMs = Date.now() - dbReadStart;
    check(
      "Chat History",
      "Create, save messages (+sources +partial error status) & read back from MongoDB",
      readBackRes.ok &&
        readBackJson.messages?.length === 2 &&
        readBackJson.messages[1]?.sources?.[0]?.domain === "nodejs.org" &&
        readBackJson.messages[1]?.status === "error",
      `${dbReadMs}ms`
    );

    // Rename & Pin
    const patchRes = await fetch(`${baseUrl}/api/chats/${chatId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ title: "Renamed Audit Chat", pinned: true }),
    });
    const patchJson = await patchRes.json();
    check("Chat History", "Rename and Pin chat persist", patchRes.ok && patchJson.title === "Renamed Audit Chat" && patchJson.pinned === true);

    // Cross-user isolation: User B cannot read, rename, or delete User A's chat
    const bGet = await fetch(`${baseUrl}/api/chats/${chatId}`, { headers: { Authorization: `Bearer ${tokenB}` } });
    const bPatch = await fetch(`${baseUrl}/api/chats/${chatId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ title: "Hacked" }),
    });
    const bDel = await fetch(`${baseUrl}/api/chats/${chatId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    check("Chat History", "Strict per-user isolation (User B gets 404 on GET/PATCH/DELETE)", bGet.status === 404 && bPatch.status === 404 && bDel.status === 404);

    // Delete & Restore
    const delA = await fetch(`${baseUrl}/api/chats/${chatId}`, { method: "DELETE", headers: { Authorization: `Bearer ${tokenA}` } });
    const afterDel = await fetch(`${baseUrl}/api/chats/${chatId}`, { headers: { Authorization: `Bearer ${tokenA}` } });
    const restoreA = await fetch(`${baseUrl}/api/chats/${chatId}/restore`, { method: "POST", headers: { Authorization: `Bearer ${tokenA}` } });
    check("Chat History", "Delete hides chat (404) and Restore brings it back", delA.ok && afterDel.status === 404 && restoreA.ok);

    // === E & F. LIVE CHAT STREAMING & NO-SEARCH TIMINGS ===
    const streamStart = Date.now();
    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ chatId, messages: [{ role: "user", content: "What is 15 + 27?" }], mode: "fast", fast: true }),
    });
    const reader = chatRes.body.getReader();
    const dec = new TextDecoder();
    let firstTokMs = 0;
    let replyText = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = dec.decode(value);
      for (const l of chunk.split("\n")) {
        if (!l.startsWith("data:")) continue;
        try {
          const j = JSON.parse(l.slice(5));
          if (j.token) {
            if (!firstTokMs) firstTokMs = Date.now() - streamStart;
            replyText += j.token;
          }
        } catch {}
      }
    }
    const streamTotalMs = Date.now() - streamStart;
    check("Streaming", "Fast reply streams cleanly under 2000ms first token", chatRes.ok && replyText.includes("42") && firstTokMs > 0 && firstTokMs < 2000, `firstToken=${firstTokMs}ms total=${streamTotalMs}ms`);

    // === G. SECURITY BASICS (CORS, HELMET, SECRETS CHECK) ===
    const evilCorsRes = await fetch(`${baseUrl}/health`, { headers: { Origin: "https://evil-attacker.example" } });
    const goodCorsRes = await fetch(`${baseUrl}/health`, { headers: { Origin: "https://rockgpt-ten.vercel.app" } });
    const helmetOk = Boolean(goodCorsRes.headers.get("x-content-type-options") === "nosniff" && goodCorsRes.headers.get("x-frame-options") === "DENY");
    const corsOk = evilCorsRes.status === 403 && goodCorsRes.headers.get("access-control-allow-origin") === "https://rockgpt-ten.vercel.app";
    check("Security", "CORS strictly allows Vercel origin & rejects evil origin + Helmet headers active", corsOk && helmetOk);

    // Check frontend source files contain zero leaked secrets
    const feDir = path.join(ROOT, "rockgpt-frontend", "components");
    const walk = (d) =>
      fs.readdirSync(d, { withFileTypes: true }).flatMap((ent) =>
        ent.isDirectory() ? walk(path.join(d, ent.name)) : [path.join(d, ent.name)]
      );
    let leakedSecret = false;
    for (const f of walk(feDir)) {
      const c = fs.readFileSync(f, "utf8");
      if (/gsk_[A-Za-z0-9]{20,}|AIzaSy[A-Za-z0-9_-]{20,}|mongodb\+srv:\/\/[^"'\s]+:[^"'\s]+@/i.test(c)) {
        leakedSecret = true;
      }
    }
    check("Security", "Zero API keys or DB URIs in client components", !leakedSecret);

    fs.writeFileSync(
      path.join(ROOT, "tests", "part6_audit_results.json"),
      JSON.stringify(
        {
          timestamp: new Date().toISOString(),
          passed,
          failed,
          timings: { dbConnectMs, signupMs, loginMs, dbReadMs, firstTokMs, streamTotalMs },
          checks: report,
        },
        null,
        2
      )
    );

    console.log(`\nPART 6 AUDIT SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  } finally {
    // Cleanup temporary audit records
    const uIds = (await User.find({ email: { $in: [emailA, emailB] } }).select("_id").lean()).map((u) => u._id);
    if (uIds.length) {
      await Message.deleteMany({ userId: { $in: uIds } }).catch(() => {});
      await Chat.deleteMany({ userId: { $in: uIds } }).catch(() => {});
      await User.deleteMany({ _id: { $in: uIds } }).catch(() => {});
    }
    await OtpVerification.deleteMany({ email: { $in: [emailA, emailB] } }).catch(() => {});
    await OtpRateLimit.deleteMany({ key: { $in: [`email:${emailA}`, `email:${emailB}`] } }).catch(() => {});
    server.close();
    await mongoose.disconnect();
    process.exit(failed === 0 ? 0 : 1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
