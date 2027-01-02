import dns from "dns/promises";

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
  } catch {
    mxCache.set(cleanDomain, false);
    return false;
  }
}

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

export const DAILY_PROMPTS = [
  "Act as an expert software architect. Review my full-stack application structure and give me 3 high-impact optimization tips.",
  "Act as a principal DevOps engineer. Write a zero-downtime CI/CD deployment pipeline with rollback triggers and automated health verification.",
  "Act as a senior cybersecurity penetration tester. Audit an authentication and session management architecture for token-leakage edge cases.",
  "Act as a lead frontend architect. Design a clean, high-performance React component layout with server components and keyboard accessibility.",
  "Act as a database optimization specialist. Analyze indexing strategies and connection pooling configurations for high-concurrency workloads.",
  "Act as an executive product strategist. Draft a clear PRD and ROI analysis for migrating legacy monolithic code to modern microservices.",
  "Act as an elite algorithmic engineer. Refactor this complex multi-step data transformation to O(n) linear complexity and minimal memory footprint.",
];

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

export function buildDailyDigestHtml({ user, promptOfTheDay, proTip, ctaUrl, customDate }) {
  const name = escapeHtml((user?.name && user.name.trim()) || "there");
  const prompt = escapeHtml(promptOfTheDay || DAILY_PROMPTS[0]);
  const tip = escapeHtml(
    proTip ||
      "You can upload documents and code files directly to get instant debugging and reasoning breakdowns."
  );
  const link = ctaUrl || process.env.FRONTEND_URL || "https://rockgpt-ten.vercel.app";

  const formattedDate =
    customDate ||
    new Intl.DateTimeFormat("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "Asia/Kolkata",
    }).format(new Date());

  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; box-sizing: border-box; color: #0f172a;">
      <div style="background: #0f172a; padding: 20px 28px; border-bottom: 2px solid #2563eb;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td align="left" style="vertical-align: middle;">
              <span style="background: #2563eb; color: #ffffff; font-weight: 800; font-size: 15px; padding: 6px 14px; border-radius: 8px; display: inline-block; letter-spacing: 0.8px;">RockGPT</span>
            </td>
            <td align="right" style="vertical-align: middle; color: #cbd5e1; font-size: 13px; font-weight: 500;">
              ${escapeHtml(formattedDate)}
            </td>
          </tr>
        </table>
      </div>
      <div style="padding: 32px 28px 24px;">
        <h2 style="color: #0f172a; margin: 0 0 10px; font-size: 22px; font-weight: 700;">Explore More with RockGPT</h2>
        <p style="color: #475569; font-size: 15px; line-height: 1.6; margin: 0 0 24px;">
          Hi ${name}, here is your curated daily AI inspiration, power prompt, and productivity tip to supercharge your workflow today.
        </p>
        <div style="background: #0f172a; border-radius: 12px; padding: 22px; margin-bottom: 22px; color: #f8fafc;">
          <div style="margin-bottom: 10px;">
            <span style="background: #3b82f6; color: #ffffff; font-weight: 700; font-size: 11px; text-transform: uppercase; padding: 4px 10px; border-radius: 6px; display: inline-block;">
              Prompt of the Day
            </span>
          </div>
          <div style="color: #e2e8f0; font-size: 15px; font-style: italic; line-height: 1.6; margin-top: 10px; padding-left: 12px; border-left: 3px solid #3b82f6;">
            "${prompt}"
          </div>
        </div>
        <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 12px; padding: 18px 20px; margin-bottom: 26px;">
          <div style="color: #166534; font-weight: 700; font-size: 12px; text-transform: uppercase; margin-bottom: 6px;">
            RockGPT Pro Tip
          </div>
          <div style="color: #15803d; font-size: 14px; line-height: 1.5; font-weight: 500;">
            ${tip}
          </div>
        </div>
        <div style="text-align: center; margin: 30px 0 10px;">
          <a href="${link}" target="_blank" rel="noopener noreferrer" style="background: #0f172a; color: #ffffff; text-decoration: none; padding: 14px 34px; border-radius: 10px; font-size: 15px; font-weight: 700; display: inline-block;">
            Open RockGPT
          </a>
        </div>
      </div>
    </div>
  `;
}
