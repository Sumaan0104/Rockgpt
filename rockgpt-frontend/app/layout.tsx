import type { Metadata, Viewport } from "next";
import { Instrument_Sans } from "next/font/google";
import "katex/dist/katex.min.css";
import "./globals.css";

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  variable: "--font-instrument-sans",
});

const SITE_URL = (process.env.APP_URL || "https://rockgpt-ten.vercel.app").replace(/\/$/, "");

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "RockGPT (Rock AI) – Official Free AI Assistant by Suman Mansuri",
    template: "%s | RockGPT",
  },
  description:
    "RockGPT (also searched as Rock GPT and Rock AI) is a fast, free, privacy-first AI assistant by Suman Mansuri with real-time cited web search, multi-image vision, text & scanned PDF reading, and coding workflows.",
  keywords: [
    "RockGPT",
    "Rock GPT",
    "Rock AI",
    "Rock AI Assistant",
    "ROCKGPT",
    "RockGPT AI",
    "RockGPT LLM",
    "RockGPT official",
    "RockGPT free",
    "Suman Mansuri",
    "Mansuri Suman",
    "Suman Mansuri Full Stack Developer",
    "Suman Mansuri Software Developer",
    "Suman Mansuri Software Engineer",
    "RockGPT login",
    "free LLM assistant with web search",
    "AI PDF reader and vision assistant",
  ],
  authors: [{ name: "Suman Mansuri", url: `${SITE_URL}/suman-mansuri` }],
  creator: "Suman Mansuri",
  publisher: "RockGPT",
  category: "technology",
  alternates: {
    canonical: "/",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  openGraph: {
    type: "website",
    url: SITE_URL,
    siteName: "RockGPT",
    title: "RockGPT (Rock AI) – Official Free AI Assistant & Workspace",
    description:
      "Free, privacy-first AI assistant engineered by Suman Mansuri for code, PDFs, math, cited research, and vision.",
    locale: "en_US",
    images: [
      {
        url: "/preview.png?v=20261125",
        width: 1200,
        height: 630,
        type: "image/png",
        alt: "RockGPT – Next-Generation AI Assistant",
      },
      {
        url: "/rockgpt-logo-2026.png?v=20261125",
        width: 512,
        height: 512,
        type: "image/png",
        alt: "RockGPT Brand Mark",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "RockGPT (Rock AI) – Official Free AI Assistant & Workspace",
    description:
      "Free, fast, secure AI assistant by Suman Mansuri for coding, PDFs, math, vision, and live cited web search.",
    images: [
      {
        url: "/preview.png?v=20261125",
        alt: "RockGPT – Next-Generation AI Assistant",
      },
    ],
  },
  appleWebApp: {
    capable: true,
    title: "RockGPT",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/favicon.ico?v=20261125", sizes: "any" },
      { url: "/favicon.svg?v=20261125", type: "image/svg+xml" },
      { url: "/favicon-48.png?v=20261125", sizes: "48x48", type: "image/png" },
      { url: "/favicon-96.png?v=20261125", sizes: "96x96", type: "image/png" },
      { url: "/icon-192.png?v=20261125", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png?v=20261125", sizes: "512x512", type: "image/png" },
    ],
    shortcut: [{ url: "/favicon.ico?v=20261125" }],
    apple: [{ url: "/apple-touch-icon.png?v=20261125", sizes: "180x180", type: "image/png" }],
  },
  manifest: "/site.webmanifest?v=20261125",
  other: {
    "msvalidate.01": "E94F2541019B816DCB5BDE82968FE25F",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  maximumScale: 5,
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0d0d0d" },
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
  ],
};

const JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      name: "RockGPT",
      alternateName: ["Rock GPT", "Rock AI", "ROCKGPT", "RockGPT AI"],
      url: `${SITE_URL}/`,
      image: `${SITE_URL}/rockgpt-logo-2026.png?v=20261125`,
      description:
        "Official free RockGPT (Rock GPT / Rock AI) instruction-tuned LLM assistant and production AI workspace engineered by Full Stack Developer & Software Engineer Suman Mansuri.",
      publisher: { "@id": `${SITE_URL}/#organization` },
      potentialAction: {
        "@type": "SearchAction",
        target: `${SITE_URL}/?q={search_term_string}`,
        "query-input": "required name=search_term_string",
      },
    },
    {
      "@type": "Person",
      "@id": "https://sumanmansuri.vercel.app/#person",
      name: "Suman Mansuri",
      givenName: "Suman",
      familyName: "Mansuri",
      alternateName: ["Mansuri Suman", "Sumaan Mansuri", "Rock", "Sumaan0104"],
      url: "https://sumanmansuri.vercel.app/",
      mainEntityOfPage: `${SITE_URL}/suman-mansuri`,
      image: "https://sumanmansuri.vercel.app/studio-preview.webp",
      jobTitle: ["Full Stack Developer", "Software Developer", "Software Engineer"],
      description:
        "Suman Mansuri (also searched as Mansuri Suman or Rock) is a Full Stack Developer, Software Developer, and Software Engineer based in Gujarat, India. He engineers production full-stack web applications, offline mobile software, and RockGPT — an instruction-tuned, system-configured LLM assistant built for cited web research, multimodal vision, and coding.",
      address: {
        "@type": "PostalAddress",
        addressLocality: "Anand",
        addressRegion: "Gujarat",
        addressCountry: "IN",
      },
      alumniOf: {
        "@type": "CollegeOrUniversity",
        name: "Madhuben & Bhanubhai Patel Institute of Technology (MBIT), CVM University",
      },
      knowsAbout: [
        "Full Stack Development",
        "Software Development",
        "Software Engineering",
        "Custom LLM System Calibration & Prompt Engineering",
        "LLM API Orchestration",
        "AI Agents & Retrieval Workflows",
        "Multimodal Vision & OCR Pipelines",
        "Python",
        "TypeScript",
        "JavaScript",
        "React.js",
        "Next.js 15",
        "Tailwind CSS",
        "Node.js",
        "Express.js",
        "FastAPI",
        "MongoDB",
        "PostgreSQL",
        "Supabase",
        "Redis",
        "SQLite",
        "Vercel Edge",
        "Docker",
        "Git",
        "GitHub",
        "Figma",
        "Android Development",
      ],
      sameAs: [
        "https://sumanmansuri.vercel.app/",
        `${SITE_URL}/`,
        `${SITE_URL}/suman-mansuri`,
        "https://github.com/Sumaan0104",
        "https://github.com/Sumaan0104/Rockgpt",
        "https://www.instagram.com/Sumaan_06",
      ],
    },
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: "RockGPT",
      alternateName: ["Rock GPT", "Rock AI"],
      url: `${SITE_URL}/`,
      logo: {
        "@type": "ImageObject",
        url: `${SITE_URL}/rockgpt-logo-2026.png?v=20261125`,
        width: 512,
        height: 512,
      },
      image: `${SITE_URL}/rockgpt-logo-2026.png?v=20261125`,
      founder: { "@id": "https://sumanmansuri.vercel.app/#person" },
      sameAs: ["https://sumanmansuri.vercel.app/", "https://github.com/Sumaan0104/Rockgpt"],
    },
    {
      "@type": "SoftwareApplication",
      "@id": `${SITE_URL}/#app`,
      name: "RockGPT",
      alternateName: ["Rock GPT", "Rock AI", "ROCKGPT AI"],
      applicationCategory: "UtilitiesApplication",
      operatingSystem: "Web, iOS, Android, Windows, macOS",
      url: `${SITE_URL}/`,
      image: `${SITE_URL}/rockgpt-logo-2026.png?v=20261125`,
      screenshot: `${SITE_URL}/preview.png?v=20261125`,
      dateModified: "2026-12-30",
      isAccessibleForFree: true,
      description:
        "RockGPT is a free, instruction-tuned LLM assistant and multimodal AI workspace engineered by Full Stack Developer & Software Engineer Suman Mansuri with calibrated reasoning modes (Fast, Think, Deep), cited live web search, and PDF/vision analysis.",
      author: { "@id": "https://sumanmansuri.vercel.app/#person" },
      creator: { "@id": "https://sumanmansuri.vercel.app/#person" },
      publisher: { "@id": `${SITE_URL}/#organization` },
      offers: {
        "@type": "Offer",
        name: "Free",
        price: "0",
        priceCurrency: "INR",
      },
      featureList:
        "Real-time SSE AI streaming, Live Web Search with source citations, Text & Scanned PDF Reading with page citations, Multi-image Vision Inspection & Search, Fast/Think/Deep reasoning modes, Markdown & LaTeX rendering, Encrypted 6-digit OTP authentication",
    },
    {
      "@type": "WebPage",
      "@id": `${SITE_URL}/#webpage`,
      url: `${SITE_URL}/`,
      name: "RockGPT (Rock AI) – Official Free AI Assistant & Workspace by Suman Mansuri",
      isPartOf: { "@id": `${SITE_URL}/#website` },
      about: { "@id": `${SITE_URL}/#app` },
      primaryImageOfPage: {
        "@type": "ImageObject",
        url: `${SITE_URL}/preview.png?v=20261125`,
        width: 1200,
        height: 630,
      },
      dateModified: "2026-12-24",
      speakable: {
        "@type": "SpeakableSpecification",
        cssSelector: ["#aeo-summary", ".aeo-answer", "h1"],
      },
    },
    {
      "@type": "FAQPage",
      "@id": `${SITE_URL}/#faq`,
      mainEntity: [
        {
          "@type": "Question",
          name: "What is RockGPT (Rock GPT / Rock AI)?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "RockGPT (also written as Rock GPT or Rock AI) is a free, ultra-fast, privacy-first AI assistant and workspace engineered by Suman Mansuri featuring real-time streaming chat, cited live web search, multi-image vision inspection, text and scanned PDF understanding, software engineering, and LaTeX math reasoning.",
          },
        },
        {
          "@type": "Question",
          name: "Is RockGPT free to use?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Yes. RockGPT is free for everyone, offering an instant guest preview on first visit and free account access via 6-digit email OTP verification or Google Sign-In.",
          },
        },
        {
          "@type": "Question",
          name: "Does RockGPT support live web search and source citations?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Yes. RockGPT automatically runs live web search for time-sensitive queries (news, prices, weather, software versions, current officials) and supports a manual Web search toggle in the composer menu, rendering clickable source chips below answers.",
          },
        },
        {
          "@type": "Question",
          name: "Can RockGPT analyze photos, screenshots, and PDFs?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Yes. Users can upload multiple photos, product labels, plants, food, landmarks, error screenshots, code files, and both digital text and scanned PDFs. RockGPT references pages where possible, extracts visible text, runs verifying web searches for images, and never identifies private individuals from faces.",
          },
        },
        {
          "@type": "Question",
          name: "How does RockGPT secure accounts and chat history?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "RockGPT hashes passwords with bcrypt (12 salt rounds), verifies signups and password resets via 6-digit single-use HMAC-hashed email OTPs, supports Google OAuth, issues HTTP-only session cookies, and strictly isolates MongoDB chat histories per authenticated user ID.",
          },
        },
      ],
    },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={instrumentSans.variable} suppressHydrationWarning>
      <head>
        <link rel="preload" as="image" href="/assets/logo-lg.webp?v=20261125" fetchPriority="high" />
        <link rel="preload" as="image" href="/assets/logo-sm.webp?v=20261125" fetchPriority="high" />
        <link rel="dns-prefetch" href="https://rockgpt.onrender.com" />
        <link rel="preconnect" href="https://rockgpt.onrender.com" crossOrigin="anonymous" />
        <link rel="alternate" type="text/plain" title="LLMs Context" href="/llms.txt" />
        <link rel="alternate" type="text/plain" title="LLMs Full Reference" href="/llms-full.txt" />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                try {
                  window.__RG_T0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0;
                  var root = document.documentElement;
                  if (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone) {
                    root.classList.add('app-mode');
                  }
                  var t = localStorage.getItem('rockgpt_theme') || 'dark';
                  root.dataset.theme = t;
                  var s = JSON.parse(localStorage.getItem('rockgpt_set') || '{}');
                  if (s.size) root.dataset.size = s.size;
                  if (s.intro === false && !sessionStorage.getItem('rg_force')) {
                    root.classList.add('reveal', 'landed');
                  }
                  var h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
                  root.style.setProperty('--vh', h + 'px');
                } catch(e) {}
              })();
            `,
          }}
        />
      </head>
      <body className="antialiased">
        {children}
      </body>
    </html>
  );
}
