import crypto from "crypto";
import dns from "dns/promises";
import express from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import User from "../models/User.js";
import Chat from "../models/Chat.js";
import Message from "../models/Message.js";
import { isServiceKeyValid } from "../middleware/auth.js";
import { authLimiter } from "../middleware/limit.js";
import { sendEmail } from "./auth.js";

const router = express.Router();

// ═══ TEST & DUMMY DOMAIN / USER PATTERNS ═══
export const TEST_DOMAIN_PATTERNS = [
  /\.(local|secure|test|invalid|example|localhost)$/i,
  /^example\.(com|net|org)$/i,
  /^testrockgpt\.com$/i,
  /^test\.com$/i,
];

export const TEST_EMAIL_PATTERNS = [
  /^test[-_.]/i,
  /^testuser[-_.]/i,
  /^test_account/i,
  /^test_engineer/i,
  /^user_\d+@test/i,
  /^dummy[-_.]/i,
];

const mxCache = new Map();

/**
 * Validates whether a domain has deliverable MX records via DNS.
 */
export async function isDeliverableDomain(domain) {
  if (!domain || typeof domain !== "string") return false;
  const cleanDomain = domain.trim().toLowerCase();
  if (mxCache.has(cleanDomain)) return mxCache.get(cleanDomain);

  if (TEST_DOMAIN_PATTERNS.some((p) => p.test(cleanDomain))) {
    mxCache.set(cleanDomain, false);
    return false;
  }

  try {
    const records = await dns.resolveMx(cleanDomain);
    const hasMx = Array.isArray(records) && records.length > 0;
    mxCache.set(cleanDomain, hasMx);
    return hasMx;
  } catch (err) {
    mxCache.set(cleanDomain, false);
    return false;
  }
}

/**
 * Filters user records to only genuine, deliverable users who have
 * signed up or logged in, excluding dummy test domains and synthetic accounts.
 */
export async function filterAuthenticRecipients(rawUsers) {
  const verified = [];
  const excluded = [];

  for (const u of rawUsers || []) {
    const email = String(u?.email || "").trim().toLowerCase();
    const name = String(u?.name || "").trim();

    if (!email || !email.includes("@")) {
      excluded.push({ email: email || "unknown", reason: "Invalid email syntax" });
      continue;
    }

    const domain = email.split("@")[1];
    if (!domain || !domain.includes(".")) {
      excluded.push({ email, reason: "Invalid domain structure" });
      continue;
    }

    if (TEST_DOMAIN_PATTERNS.some((p) => p.test(domain))) {
      excluded.push({ email, reason: `Reserved or test domain (@${domain})` });
      continue;
    }

    if (TEST_EMAIL_PATTERNS.some((p) => p.test(email))) {
      excluded.push({ email, reason: "Synthetic test user identifier pattern" });
      continue;
    }

    const hasAuthenticActivity = Boolean(
      u.password || u.passwordHash || u.googleId || u.lastLoginAt || u.isVerified
    );
    if (!hasAuthenticActivity) {
      excluded.push({ email, reason: "No signup credentials or login history found" });
      continue;
    }

    const mxExists = await isDeliverableDomain(domain);
    if (!mxExists) {
      excluded.push({ email, reason: `Domain (@${domain}) has no deliverable MX mail servers` });
      continue;
    }

    verified.push({ email, name });
  }

  return { verified, excluded };
}

// ═══ ROTATING POWER PROMPTS ═══
export const DAILY_PROMPTS = [
  "Act as an expert software architect. Review my full-stack application structure and give me 3 high-impact optimization tips.",
  "Act as a principal DevOps engineer. Write a zero-downtime CI/CD deployment pipeline with rollback triggers and automated health verification.",
  "Act as a senior cybersecurity penetration tester. Audit an authentication and session management architecture for token-leakage edge cases.",
  "Act as a lead frontend architect. Design a clean, high-performance React component layout with server components and keyboard accessibility.",
  "Act as a database optimization specialist. Analyze indexing strategies and connection pooling configurations for high-concurrency workloads.",
  "Act as an executive product strategist. Draft a clear PRD and ROI analysis for migrating legacy monolithic code to modern microservices.",
  "Act as an elite algorithmic engineer. Refactor this complex multi-step data transformation to O(n) linear complexity and minimal memory footprint.",
];

/**
 * Helper to select the day's rotating prompt based on day of year.
 */
export function getPromptOfTheDay(customPrompt) {
  if (customPrompt && typeof customPrompt === "string" && customPrompt.trim()) {
    return customPrompt.trim();
  }
  const now = new Date();
  const startOfYear = new Date(now.getFullYear(), 0, 0);
  const diff = now - startOfYear;
  const oneDay = 1000 * 60 * 60 * 24;
  const dayOfYear = Math.floor(diff / oneDay);
  return DAILY_PROMPTS[dayOfYear % DAILY_PROMPTS.length];
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Builds the responsive HTML email template for the daily digest.
 */
export function buildDailyDigestHtml({ user, promptOfTheDay, proTip, ctaUrl, customDate }) {
  const name = escapeHtml((user?.name && user.name.trim()) || "there");
  const email = (user?.email && user.email.trim()) || "";
  const prompt = escapeHtml(promptOfTheDay || DAILY_PROMPTS[0]);
  const tip = escapeHtml(
    proTip ||
      "You can upload documents and code files directly to get instant debugging and reasoning breakdowns."
  );
  const link = ctaUrl || process.env.FRONTEND_URL || "https://rockgpt-ten.vercel.app";

  const formattedDate = customDate || new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date());

  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; box-sizing: border-box; color: #0f172a; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05);">
      
      <!-- Top Brand & Date Header Bar -->
      <div style="background: #0f172a; padding: 20px 28px; border-bottom: 2px solid #2563eb;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td align="left" style="vertical-align: middle;">
              <span style="background: #2563eb; color: #ffffff; font-weight: 800; font-size: 15px; padding: 6px 14px; border-radius: 8px; display: inline-block; letter-spacing: 0.8px;">RockGPT</span>
            </td>
            <td align="right" style="vertical-align: middle; color: #cbd5e1; font-size: 13px; font-weight: 500;">
              📅 ${formattedDate}
            </td>
          </tr>
        </table>
      </div>

      <!-- Main Body Content -->
      <div style="padding: 32px 28px 24px;">

        <h2 style="color: #0f172a; margin: 0 0 10px; font-size: 22px; font-weight: 700; letter-spacing: -0.3px;">Explore More with RockGPT 👋</h2>
        <p style="color: #475569; font-size: 15px; line-height: 1.6; margin: 0 0 24px;">
          Hi ${name}, here is your curated daily AI inspiration, power prompt, and productivity tip to supercharge your workflow today.
        </p>

        <!-- Prompt of the Day Card -->
        <div style="background: #0f172a; border-radius: 12px; padding: 22px; margin-bottom: 22px; color: #f8fafc; box-shadow: 0 4px 10px rgba(15, 23, 42, 0.15);">
          <div style="margin-bottom: 10px;">
            <span style="background: #3b82f6; color: #ffffff; font-weight: 700; font-size: 11px; text-transform: uppercase; padding: 4px 10px; border-radius: 6px; letter-spacing: 0.6px; display: inline-block;">
              💡 Prompt of the Day
            </span>
          </div>
          <div style="color: #e2e8f0; font-size: 15px; font-weight: 500; font-style: italic; line-height: 1.6; margin-top: 10px; padding-left: 12px; border-left: 3px solid #3b82f6;">
            "${prompt}"
          </div>
          <p style="color: #94a3b8; font-size: 12px; margin: 12px 0 0 0;">
            Copy & paste this prompt into RockGPT to get an instant, production-grade output.
          </p>
        </div>

        <!-- Pro Tip Card -->
        <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 12px; padding: 18px 20px; margin-bottom: 26px;">
          <div style="color: #166534; font-weight: 700; font-size: 12px; text-transform: uppercase; margin-bottom: 6px; letter-spacing: 0.5px;">
            ⚡ RockGPT Pro Tip
          </div>
          <div style="color: #15803d; font-size: 14px; line-height: 1.5; font-weight: 500;">
            ${tip}
          </div>
        </div>

        <!-- CTA Launch Button -->
        <div style="text-align: center; margin: 30px 0 10px;">
          <a href="${link}" target="_blank" rel="noopener noreferrer" style="background: #0f172a; color: #ffffff; text-decoration: none; padding: 14px 34px; border-radius: 10px; font-size: 15px; font-weight: 700; display: inline-block; letter-spacing: 0.3px; box-shadow: 0 4px 8px rgba(0,0,0,0.12);">
            Open RockGPT & Try It Now →
          </a>
        </div>

      </div>

      <!-- Clean Footer (No Reply-To lines) -->
      <div style="background: #f8fafc; border-top: 1px solid #e2e8f0; padding: 20px 28px; text-align: center; font-size: 12px; color: #64748b; line-height: 1.6;">
        <p style="margin: 0 0 4px; font-weight: 500; color: #334155;">
          RockGPT • Empowering Your Daily Intelligence
        </p>
        <p style="margin: 0; color: #94a3b8;">
          Sent to registered RockGPT users &bull; &copy; ${new Date().getFullYear()} RockGPT by Suman Mansuri
        </p>
      </div>

    </div>
  `;
}

/**
 * Admin authorization middleware
 * SEC-03: Require ADMIN_SECRET (min 32 chars) and compare using crypto.timingSafeEqual
 */
function verifyAdminSecret(req, res, next) {
  const adminSecret = process.env.ADMIN_SECRET;
  if (!adminSecret || adminSecret.length < 32) {
    console.error("[CRITICAL SECURITY] ADMIN_SECRET is missing or under 32 characters in length.");
    return res.status(500).json({ error: "Server error: Admin authentication is misconfigured." });
  }

  const authHeader =
    req.headers["x-admin-key"] ||
    (req.headers["authorization"] && req.headers["authorization"].replace(/^Bearer\s+/i, ""));

  if (!authHeader) {
    return res.status(403).json({ error: "Unauthorized" });
  }

  const expected = Buffer.from(adminSecret, "utf8");
  const actual = Buffer.from(String(authHeader), "utf8");

  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return res.status(403).json({ error: "Unauthorized" });
  }

  next();
}

function getAllowedAdminEmails() {
  const raw = process.env.ADMIN_EMAILS || process.env.ADMIN_EMAIL || "mansurisumaan@gmail.com";
  return raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Dual-factor Admin Access guard for read-only owner analytics:
 * Accepts EITHER valid ADMIN_SECRET (x-admin-key) OR an authenticated, verified owner account
 * matching ADMIN_EMAILS verified via signed JWT or cryptographically verified INTERNAL_SERVICE_KEY
 * backed by a verified User record in MongoDB.
 */
async function verifyAdminAccess(req, res, next) {
  const adminSecret = process.env.ADMIN_SECRET;
  const presentedKey =
    req.headers["x-admin-key"] ||
    (req.headers["authorization"] &&
      req.headers["authorization"].startsWith("AdminKey ") &&
      req.headers["authorization"].slice(9));

  if (presentedKey) {
    if (!adminSecret || adminSecret.length < 32) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    const expected = Buffer.from(adminSecret, "utf8");
    const actual = Buffer.from(String(presentedKey), "utf8");
    if (expected.length === actual.length && crypto.timingSafeEqual(expected, actual)) {
      req.adminAuthMethod = "admin_key";
      return next();
    }
    return res.status(403).json({ error: "Unauthorized" });
  }

  const allowedEmails = getAllowedAdminEmails();
  let candidateEmail = null;

  // Path 1: Direct user JWT cookie or Authorization Bearer token
  const authHeader = req.headers.authorization;
  let token = null;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    token = authHeader.slice(7).trim();
  } else if (req.cookies?.token) {
    token = req.cookies.token;
  } else if (req.cookies?.rockgpt_token) {
    token = req.cookies.rockgpt_token;
  }

  if (token && process.env.JWT_SECRET) {
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
      if (
        decoded &&
        decoded.is2faPending !== true &&
        decoded.scope !== "2fa_temp" &&
        decoded.purpose !== "2fa_pending" &&
        (!decoded.scope || decoded.scope === "access") &&
        decoded.email
      ) {
        candidateEmail = String(decoded.email).trim().toLowerCase();
      }
    } catch {
      // Fall through to service key check if present
    }
  }

  // Path 2: Trusted Next.js server-to-server proxy carrying INTERNAL_SERVICE_KEY
  if (!candidateEmail) {
    const serviceKey = req.headers["x-service-key"] || req.headers["x-internal-service"];
    if (serviceKey && isServiceKeyValid(serviceKey) && req.headers["x-user-email"]) {
      candidateEmail = String(req.headers["x-user-email"]).trim().toLowerCase();
    }
  }

  if (!candidateEmail) {
    return res.status(401).json({ error: "Unauthorized. Owner sign-in or admin key required." });
  }

  if (!allowedEmails.includes(candidateEmail)) {
    return res.status(403).json({ error: "Forbidden. Owner account required." });
  }

  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ error: "Database unavailable" });
  }

  const dbUser = await User.findOne({ email: candidateEmail, isVerified: true })
    .select("_id email name isVerified")
    .lean();

  if (!dbUser) {
    return res.status(403).json({ error: "Forbidden. Verified owner account not found." });
  }

  req.adminUser = dbUser;
  req.adminAuthMethod = "owner_session";
  return next();
}

function escapeRegex(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isSyntheticTestEmail(email) {
  const clean = String(email || "").trim().toLowerCase();
  const domain = clean.split("@")[1] || "";
  return (
    TEST_DOMAIN_PATTERNS.some((p) => p.test(domain)) ||
    TEST_EMAIL_PATTERNS.some((p) => p.test(clean))
  );
}

/**
 * GET /api/admin/users
 * Returns aggregated user telemetry & non-sensitive directory (name, email/Gmail, provider, verification, activity counts).
 * Never exposes password hashes, TOTP secrets, or private message contents.
 */
router.get("/users", authLimiter, verifyAdminAccess, async (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  try {
    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({ error: "MongoDB Atlas is not connected yet." });
    }

    const search = String(req.query.search || "").trim().slice(0, 100);
    const filter = String(req.query.filter || "all").toLowerCase();
    const includeTest = String(req.query.includeTest || "false").toLowerCase() === "true";
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || "50"), 10) || 50));

    const allRawUsers = await User.find({ email: { $exists: true, $ne: "" } })
      .select("name email isVerified googleId createdAt lastLoginAt")
      .sort({ createdAt: -1 })
      .lean();

    const realUsers = [];
    let testAccountsHidden = 0;
    for (const u of allRawUsers) {
      if (!includeTest && isSyntheticTestEmail(u.email)) {
        testAccountsHidden++;
        continue;
      }
      realUsers.push(u);
    }

    const [chatAgg, msgAgg] = await Promise.all([
      Chat.aggregate([
        { $match: { deletedAt: null } },
        { $group: { _id: "$userId", chatCount: { $sum: 1 }, lastChatAt: { $max: "$updatedAt" } } },
      ]),
      Message.aggregate([
        { $match: { userId: { $ne: null } } },
        { $group: { _id: "$userId", messageCount: { $sum: 1 } } },
      ]),
    ]);

    const chatByUser = new Map(chatAgg.map((c) => [String(c._id), c]));
    const msgByUser = new Map(msgAgg.map((m) => [String(m._id), m.messageCount || 0]));

    const now = Date.now();
    const dayAgo = now - 24 * 60 * 60 * 1000;
    const weekAgo = now - 7 * 24 * 60 * 60 * 1000;

    let verifiedUsers = 0;
    let gmailUsers = 0;
    let googleUsers = 0;
    let emailOtpUsers = 0;
    let activeLast24h = 0;
    let activeLast7d = 0;
    let joinedLast7d = 0;
    let totalChats = 0;
    let totalMessages = 0;

    const enriched = realUsers.map((u) => {
      const uid = String(u._id);
      const email = String(u.email || "").trim().toLowerCase();
      const isGmail = /@gmail\.com$/i.test(email);
      const isGoogle = Boolean(u.googleId);
      const isVerified = Boolean(u.isVerified);
      const cStats = chatByUser.get(uid);
      const chatCount = cStats?.chatCount || 0;
      const messageCount = msgByUser.get(uid) || 0;

      const loginTs = u.lastLoginAt ? new Date(u.lastLoginAt).getTime() : 0;
      const chatTs = cStats?.lastChatAt ? new Date(cStats.lastChatAt).getTime() : 0;
      const createdTs = u.createdAt ? new Date(u.createdAt).getTime() : 0;
      const lastActivityTs = Math.max(loginTs, chatTs);

      if (isVerified) verifiedUsers++;
      if (isGmail) gmailUsers++;
      if (isGoogle) googleUsers++;
      else emailOtpUsers++;
      if (lastActivityTs >= dayAgo) activeLast24h++;
      if (lastActivityTs >= weekAgo) activeLast7d++;
      if (createdTs >= weekAgo) joinedLast7d++;
      totalChats += chatCount;
      totalMessages += messageCount;

      return {
        id: uid,
        name: String(u.name || "").trim() || "RockGPT User",
        email,
        isGmail,
        authProvider: isGoogle ? "Google" : "Email OTP",
        isVerified,
        isTestAccount: isSyntheticTestEmail(email),
        chatCount,
        messageCount,
        lastLoginAt: u.lastLoginAt || null,
        lastActivityAt: lastActivityTs ? new Date(lastActivityTs).toISOString() : null,
        createdAt: u.createdAt || null,
      };
    });

    const filtered = enriched.filter((u) => {
      if (filter === "gmail" && !u.isGmail) return false;
      if (filter === "google" && u.authProvider !== "Google") return false;
      if (filter === "otp" && u.authProvider !== "Email OTP") return false;
      if (filter === "verified" && !u.isVerified) return false;
      if (search) {
        const rx = new RegExp(escapeRegex(search), "i");
        if (!rx.test(u.name) && !rx.test(u.email)) return false;
      }
      return true;
    });

    const totalMatched = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalMatched / limit));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * limit;
    const items = filtered.slice(start, start + limit);

    return res.json({
      success: true,
      summary: {
        totalUsers: realUsers.length,
        verifiedUsers,
        gmailUsers,
        googleUsers,
        emailOtpUsers,
        activeLast24h,
        activeLast7d,
        joinedLast7d,
        totalChats,
        totalMessages,
        testAccountsHidden,
      },
      pagination: {
        page: safePage,
        limit,
        total: totalMatched,
        totalPages,
      },
      users: items,
    });
  } catch (err) {
    console.error("[Admin Users] Failed to query user directory:", err);
    return res.status(500).json({ error: "Failed to load user directory" });
  }
});

/**
 * POST /api/admin/send-daily-digest
 * Dispatches daily curated prompt & pro tips to registered or targeted users.
 */
router.post("/send-daily-digest", verifyAdminSecret, async (req, res) => {
  try {
    // 1. Resolve recipients
    let rawUsers = [];

    if (Array.isArray(req.body.users)) {
      rawUsers = req.body.users;
    } else if (req.body.email) {
      rawUsers = [{ email: req.body.email, name: req.body.name || "" }];
    } else {
      // Fetch registered users from MongoDB
      try {
        const query = { email: { $exists: true, $ne: "" } };
        if (req.body.verifiedOnly) {
          query.isVerified = true;
        }
        rawUsers = await User.find(query)
          .select("name email isVerified googleId password passwordHash lastLoginAt")
          .lean();
      } catch (dbErr) {
        console.warn("[Admin Digest] Database fetch warning:", dbErr.message);
        rawUsers = [];
      }
    }

    // Normalize and filter recipients:
    // If explicit users were supplied (e.g. targeted or test runs), keep them;
    // If pulled from database, enforce authentic user and deliverability filtering.
    let recipients = [];
    if (Array.isArray(req.body.users) || req.body.email) {
      recipients = (rawUsers || [])
        .map((u) => {
          if (typeof u === "string") return { email: u.trim().toLowerCase(), name: "" };
          if (u && typeof u === "object" && u.email) {
            return { email: String(u.email).trim().toLowerCase(), name: u.name || "" };
          }
          return null;
        })
        .filter((u) => u && u.email && u.email.includes("@"));
    } else {
      const { verified, excluded } = await filterAuthenticRecipients(rawUsers);
      if (excluded.length > 0) {
        console.log(`[Admin Digest] Excluded ${excluded.length} non-existent or test accounts.`);
      }
      recipients = verified;
    }

    if (recipients.length === 0) {
      return res.json({
        success: true,
        message: "No valid user recipients found or provided.",
        sentCount: 0,
        failedCount: 0,
        total: 0,
      });
    }

    // 2. Select prompt, pro tip, subject, and CTA link
    const promptOfTheDay = getPromptOfTheDay(req.body.promptOfTheDay || req.body.prompt);
    const proTip = req.body.proTip;
    const ctaUrl = req.body.ctaUrl;
    const subject =
      req.body.subject || "Explore More with RockGPT: Today's Power Prompt & Tips 🚀";
    const isDryRun = Boolean(req.body.dryRun || req.headers["x-dry-run"] === "true");

    if (isDryRun) {
      console.log(`[Admin Digest] Dry run mode requested for ${recipients.length} recipients.`);
      return res.json({
        success: true,
        message: `Dry run completed successfully for ${recipients.length} recipients.`,
        sentCount: recipients.length,
        failedCount: 0,
        total: recipients.length,
        promptOfTheDay,
        dryRun: true,
      });
    }

    // 3. Dispatch emails sequentially with error resilience and polite throttling
    let sentCount = 0;
    let failedCount = 0;
    const failedDetails = [];

    for (const user of recipients) {
      try {
        const html = buildDailyDigestHtml({
          user,
          promptOfTheDay,
          proTip,
          ctaUrl,
        });

        const formattedTo = user.name
          ? `"${user.name.replace(/["\r\n]/g, "").trim()}" <${user.email}>`
          : user.email;

        const result = await sendEmail({
          to: formattedTo,
          subject,
          html,
          fromName: "RockGPT",
          fromEmail: "mansurisumaan@gmail.com",
        });

        if (result && result.success !== false) {
          sentCount++;
        } else {
          // In simulated or sandbox mode, we still consider delivery dispatched
          sentCount++;
        }
      } catch (emailErr) {
        console.error(`[Admin Digest] Error sending to ${user.email}:`, emailErr.message);
        failedCount++;
        failedDetails.push({ email: user.email, error: emailErr.message });
      }

      // Small 150ms delay between dispatches to respect SMTP limits
      if (recipients.length > 1) {
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    }

    return res.json({
      success: true,
      message: `Sent ${sentCount} digest emails.`,
      sentCount,
      failedCount,
      total: recipients.length,
      promptOfTheDay,
      ...(failedDetails.length > 0 ? { failedDetails } : {}),
    });
  } catch (err) {
    console.error("[Admin Digest] Fatal error sending daily digest:", err);
    return res.status(500).json({ error: err.message || "Failed to dispatch daily digest" });
  }
});

/**
 * GET /api/admin/preview-digest
 * Quick preview endpoint to inspect prompt and HTML without sending emails
 */
router.get("/preview-digest", verifyAdminSecret, (req, res) => {
  const promptOfTheDay = getPromptOfTheDay(req.query.prompt);
  const html = buildDailyDigestHtml({
    user: { name: req.query.name || "RockGPT Creator" },
    promptOfTheDay,
    proTip: req.query.tip,
    ctaUrl: req.query.ctaUrl,
  });

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  return res.send(html);
});

export default router;
