import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: [
    "localhost",
    "127.0.0.1",
    "10.202.168.121",
  ],

  images: {
    remotePatterns: [
      {
        hostname: "avatar.vercel.sh",
      },
      {
        hostname: "*.public.blob.vercel-storage.com",
        protocol: "https",
      },
    ],
  },

  poweredByHeader: false,

  devIndicators: false,

  typescript: {
    ignoreBuildErrors: true,
  },

  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=(), payment=(), usb=()" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
        ],
      },
      {
        source: "/api/(.*)",
        headers: [
          { key: "Cache-Control", value: "no-store, no-cache, must-revalidate, private" },
        ],
      },
      {
        source: "/assets/(.*)",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
      {
        source: "/icons/(.*)",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
      {
        source: "/(llms.txt|llms-full.txt|robots.txt|sitemap.xml)",
        headers: [
          { key: "Cache-Control", value: "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400" },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        source: "/site.webmanifest",
        headers: [
          { key: "Cache-Control", value: "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400" },
        ],
      },
      {
        source: "/(rock-gpt|features|how-it-works|faq|about|suman-mansuri|privacy|terms|security)",
        headers: [
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
        ],
      },
      {
        source: "/",
        headers: [
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
        ],
      },
    ];
  },

  async rewrites() {
    return [
      { source: "/rock-gpt", destination: "/rock-gpt/index.html" },
      { source: "/rock-gpt/", destination: "/rock-gpt/index.html" },
      { source: "/features", destination: "/features/index.html" },
      { source: "/features/", destination: "/features/index.html" },
      { source: "/how-it-works", destination: "/how-it-works/index.html" },
      { source: "/how-it-works/", destination: "/how-it-works/index.html" },
      { source: "/faq", destination: "/faq/index.html" },
      { source: "/faq/", destination: "/faq/index.html" },
      { source: "/about", destination: "/about/index.html" },
      { source: "/about/", destination: "/about/index.html" },
      { source: "/suman-mansuri", destination: "/suman-mansuri/index.html" },
      { source: "/suman-mansuri/", destination: "/suman-mansuri/index.html" },
    ];
  },
};

let exportedConfig: NextConfig = nextConfig;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const botid = require("botid/next/config");
  if (typeof botid?.withBotId === "function") {
    exportedConfig = botid.withBotId(nextConfig);
  }
} catch {
  // botid optional wrapper fallback
}

export default exportedConfig;
