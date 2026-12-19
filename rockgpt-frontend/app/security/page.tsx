import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Security & AI Safety Policy",
  description:
    "Explore RockGPT cybersecurity architecture: bcrypt password hashing, single-use 6-digit HMAC OTP verification, Google OAuth, isolated MongoDB chats, DDoS rate limiting, and injection defense.",
  alternates: { canonical: "/security" },
  openGraph: {
    type: "article",
    url: "/security",
    title: "Security & AI Safety Policy | RockGPT",
    description:
      "RockGPT cybersecurity architecture: bcrypt hashing, single-use 6-digit HMAC OTPs, Google OAuth, isolated MongoDB chat storage, and CSRF/XSS defense.",
    images: [{ url: "/preview.png?v=20261125", width: 1200, height: 630, type: "image/png", alt: "RockGPT Security Policy" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Security & AI Safety Policy | RockGPT",
    description:
      "RockGPT cybersecurity architecture: bcrypt hashing, single-use 6-digit HMAC OTPs, Google OAuth, isolated MongoDB chat storage, and CSRF/XSS defense.",
    images: [{ url: "/preview.png?v=20261125", alt: "RockGPT Security Policy" }],
  },
};

export default function SecurityPolicyPage() {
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
            <Link href="/terms">Terms</Link>
            <Link href="/security" aria-current="page">Security</Link>
            <Link href="/" className="policy-cta">Open App →</Link>
          </nav>
        </header>

        <article className="policy-body">
          <h1>Security &amp; AI Safety Architecture</h1>
          <p className="policy-updated">Last updated: December 19, 2026 · Engineered by Suman Mansuri</p>

          <section>
            <h2>1. Authentication &amp; Credential Protection</h2>
            <p>
              Passwords are salted and hashed with bcrypt (cost factor 12) before storage in MongoDB Atlas. Authentication
              supports verified Google OAuth alongside email/password sign-in enforced with brute-force lockout (5 invalid
              attempts trigger a 15-minute cooldown), timing-safe HMAC-SHA256 6-digit OTP verification, single-use OTP
              destruction, and isolated HTTP-only session cookies.
            </p>
          </section>

          <section>
            <h2>2. DDoS Mitigation &amp; Multi-Layer Rate Limiting</h2>
            <p>
              Traffic is protected by Vercel edge DDoS filtering alongside bounded per-IP and per-account sliding rate
              limits across signup, login, OTP resend, recovery, and streaming message endpoints.
            </p>
          </section>

          <section>
            <h2>3. Injection, XSS, &amp; CSRF Defense</h2>
            <p>
              All request payloads pass recursive prototype-pollution and NoSQL/SQL operator stripping before query
              execution. Markdown responses sanitize URLs and HTML via DOMPurify, while strict Content-Security-Policy,
              HSTS, X-Frame-Options: DENY, and CSRF Origin checks protect every browser session.
            </p>
          </section>

          <section>
            <h2>4. Personal Privacy &amp; Safety Refusals</h2>
            <p>
              RockGPT monitors requests for attempts to harvest private personal information, credentials, or
              exploitation material, refusing such queries immediately with a security and privacy notice—and never
              performs facial identification of private individuals.
            </p>
          </section>

          <nav aria-label="Explore RockGPT" style={{ display: "flex", flexWrap: "wrap", gap: "14px", marginTop: "28px", paddingTop: "18px", borderTop: "1px solid var(--line)", fontSize: "13px" }}>
            <Link href="/" style={{ color: "var(--muted)", textDecoration: "none" }}>Home</Link>
            <a href="/rock-gpt" style={{ color: "var(--muted)", textDecoration: "none" }}>What is Rock GPT?</a>
            <a href="/features" style={{ color: "var(--muted)", textDecoration: "none" }}>Features</a>
            <a href="/how-it-works" style={{ color: "var(--muted)", textDecoration: "none" }}>How It Works</a>
            <a href="/faq" style={{ color: "var(--muted)", textDecoration: "none" }}>FAQ</a>
            <a href="/about" style={{ color: "var(--muted)", textDecoration: "none" }}>About</a>
            <Link href="/privacy" style={{ color: "var(--muted)", textDecoration: "none" }}>Privacy</Link>
            <Link href="/terms" style={{ color: "var(--muted)", textDecoration: "none" }}>Terms</Link>
          </nav>
        </article>
      </div>
    </main>
  );
}
