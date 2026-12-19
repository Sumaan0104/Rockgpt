import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Terms of Service",
  description:
    "Terms of Service governing the RockGPT AI assistant, 3-minute guest preview, email OTP & Google OAuth accounts, Plus/Pro subscriptions, and acceptable use.",
  alternates: { canonical: "/terms" },
  openGraph: {
    type: "article",
    url: "/terms",
    title: "Terms of Service | RockGPT",
    description:
      "Terms of Service for RockGPT: 3-minute guest preview, email OTP and Google OAuth accounts, Free/Plus/Pro plans, and acceptable use.",
    images: [{ url: "/preview.png?v=20261125", width: 1200, height: 630, type: "image/png", alt: "RockGPT Terms of Service" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Terms of Service | RockGPT",
    description:
      "Terms of Service for RockGPT: 3-minute guest preview, email OTP and Google OAuth accounts, Free/Plus/Pro plans, and acceptable use.",
    images: [{ url: "/preview.png?v=20261125", alt: "RockGPT Terms of Service" }],
  },
};

export default function TermsOfServicePage() {
  return (
    <main className="policy-page">
      <div className="policy-shell">
        <header className="policy-top">
          <Link href="/" className="policy-brand">
            <img src="/assets/logo-sm.webp?v=20261125" alt="RockGPT" width={28} height={28} />
            <span>ROCKGPT</span>
          </Link>
          <nav className="policy-nav" aria-label="Policy navigation">
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms" aria-current="page">Terms</Link>
            <Link href="/security">Security</Link>
            <Link href="/" className="policy-cta">Open App →</Link>
          </nav>
        </header>

        <article className="policy-body">
          <h1>Terms of Service</h1>
          <p className="policy-updated">Last updated: December 19, 2026 · Engineered by Suman Mansuri</p>

          <section>
            <h2>1. Acceptance of Terms</h2>
            <p>
              By accessing or creating an account on RockGPT (<strong>https://rockgpt-ten.vercel.app</strong>), you agree
              to comply with these Terms of Service and all applicable laws.
            </p>
          </section>

          <section>
            <h2>2. Free Trial &amp; User Accounts</h2>
            <p>
              Guests may try RockGPT during a 3-minute preview session. Continued access requires creating and verifying
              an account via email OTP or Google OAuth. You are responsible for safeguarding your account password and
              ensuring your account details remain accurate.
            </p>
          </section>

          <section>
            <h2>3. Plans &amp; Billing (Free, Plus, Pro)</h2>
            <p>
              RockGPT offers a Free tier (standard chat, live cited web search, Fast/Think/Deep reasoning, multi-image
              vision, and document analysis), Plus (₹149/month for priority routing and expanded uploads), and Pro
              (₹399/month for high-speed unlimited-style inference). Paid upgrades via UPI are activated upon payment
              verification.
            </p>
          </section>

          <section>
            <h2>4. Acceptable Use</h2>
            <p>
              You agree not to use RockGPT to automate denial-of-service floods, bypass authentication or rate limits,
              probe for injection vulnerabilities, extract private user PII, generate malicious exploits, or impersonate
              other individuals. Accounts violating rate limits or security controls may be temporarily locked.
            </p>
          </section>

          <section>
            <h2>5. Accuracy Disclaimer</h2>
            <p>
              AI responses are generated for informational and engineering productivity purposes. Always verify critical
              financial, medical, legal, and production deployment outputs before acting on them.
            </p>
          </section>

          <nav aria-label="Explore RockGPT" style={{ display: "flex", flexWrap: "wrap", gap: "14px", marginTop: "28px", paddingTop: "18px", borderTop: "1px solid var(--line)", fontSize: "13px" }}>
            <Link href="/" style={{ color: "var(--muted)", textDecoration: "none" }}>Home</Link>
            <a href="/rock-gpt" style={{ color: "var(--muted)", textDecoration: "none" }}>What is Rock GPT?</a>
            <a href="/features" style={{ color: "var(--muted)", textDecoration: "none" }}>Features</a>
            <a href="/how-it-works" style={{ color: "var(--muted)", textDecoration: "none" }}>How It Works</a>
            <a href="/faq" style={{ color: "var(--muted)", textDecoration: "none" }}>FAQ</a>
            <a href="/about" style={{ color: "var(--muted)", textDecoration: "none" }}>About</a>
            <Link href="/security" style={{ color: "var(--muted)", textDecoration: "none" }}>Security</Link>
            <Link href="/privacy" style={{ color: "var(--muted)", textDecoration: "none" }}>Privacy</Link>
          </nav>
        </article>
      </div>
    </main>
  );
}
