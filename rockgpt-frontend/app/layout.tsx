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
    default: "RockGPT – Official AI Assistant & Workspace by Suman Mansuri",
    template: "%s | RockGPT",
  },
  description:
    "RockGPT (Rock GPT) is the ultra-fast, privacy-first AI assistant by Suman Mansuri featuring real-time cited web search, multi-image vision analysis, software engineering, math, and document understanding.",
  keywords: [
    "RockGPT",
    "Rock GPT",
    "ROCKGPT",
    "RockGPT AI",
    "RockGPT official",
    "Suman Mansuri",
    "RockGPT login",
    "AI assistant with web search",
    "AI coding assistant",
    "multimodal vision AI workspace",
  ],
  authors: [{ name: "Suman Mansuri", url: `${SITE_URL}/about` }],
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
    title: "RockGPT – Official AI Assistant & Workspace",
    description:
      "Ultra-fast, privacy-first AI assistant engineered by Suman Mansuri for code, documents, math, research, and vision.",
    locale: "en_US",
    images: [
      {
        url: "/preview.png?v=20261125",
        width: 1200,
        height: 630,
        alt: "RockGPT – Next-Generation AI Assistant",
      },
      {
        url: "/rockgpt-logo-2026.png?v=20261125",
        width: 512,
        height: 512,
        alt: "RockGPT Brand Mark",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "RockGPT – Official AI Assistant & Workspace",
    description:
      "Ultra-fast, secure AI assistant by Suman Mansuri for coding, math, vision, and deep research.",
    images: ["/preview.png?v=20261125"],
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
      alternateName: ["Rock GPT", "ROCKGPT", "RockGPT AI"],
      url: `${SITE_URL}/`,
      image: `${SITE_URL}/rockgpt-logo-2026.png?v=20261125`,
      description:
        "Official RockGPT AI workspace engineered by Suman Mansuri for high-velocity chat, software engineering, and vision.",
      potentialAction: {
        "@type": "SearchAction",
        target: `${SITE_URL}/?q={search_term_string}`,
        "query-input": "required name=search_term_string",
      },
    },
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: "RockGPT",
      alternateName: ["Rock GPT"],
      url: `${SITE_URL}/`,
      logo: {
        "@type": "ImageObject",
        url: `${SITE_URL}/rockgpt-logo-2026.png?v=20261125`,
        width: 512,
        height: 512,
      },
      image: `${SITE_URL}/rockgpt-logo-2026.png?v=20261125`,
      founder: {
        "@type": "Person",
        name: "Suman Mansuri",
        alternateName: "Rock",
        jobTitle: "Full-Stack Software Engineer & Systems Architect",
      },
      sameAs: ["https://github.com/Sumaan0104/Rockgpt"],
    },
    {
      "@type": "SoftwareApplication",
      "@id": `${SITE_URL}/#app`,
      name: "RockGPT",
      alternateName: ["Rock GPT"],
      applicationCategory: "UtilitiesApplication",
      operatingSystem: "Web, iOS, Android, Windows, macOS",
      url: `${SITE_URL}/`,
      image: `${SITE_URL}/rockgpt-logo-2026.png?v=20261125`,
      dateModified: "2026-12-10",
      isAccessibleForFree: true,
      author: {
        "@type": "Person",
        name: "Suman Mansuri",
      },
      offers: [
        { "@type": "Offer", name: "Free", price: "0", priceCurrency: "INR" },
        { "@type": "Offer", name: "Plus", price: "149", priceCurrency: "INR" },
        { "@type": "Offer", name: "Pro", price: "399", priceCurrency: "INR" },
      ],
      featureList:
        "Real-time SSE AI streaming, Live Web Search with source citations, Multi-image Vision Inspection & Search, Fast/Think/Deep reasoning modes, Document upload, Markdown & LaTeX rendering, Encrypted 6-digit OTP authentication",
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
        <link rel="alternate" type="text/plain" title="LLMs Context" href="/llms.txt" />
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
