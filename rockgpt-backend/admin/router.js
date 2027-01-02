import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import rateLimit from "express-rate-limit";
import { sanitizeInput } from "../middleware/sanitize.js";
import { createAdminAuthRouter, createEnrollHandler } from "./authRoutes.js";
import { createAdminPanelRouter } from "./panelRoutes.js";
import { requireTrustedDevice } from "./middleware.js";
import { getAdminClientIp } from "./security.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ADMIN_DIST_DIR = path.join(__dirname, "../admin-dist");

const adminBurstLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  skip: (req) => process.env.NODE_ENV === "test" && req.headers["x-test-admin-rate"] !== "true",
  keyGenerator: (req) => getAdminClientIp(req),
  validate: { keyGeneratorIpFallback: false },
  message: { error: "Too many admin requests." },
  standardHeaders: true,
  legacyHeaders: false,
});

const ASSET_MIME_TYPES = {
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const json128kb = express.json({ limit: "128kb" });

export function createAdminRouter() {
  const router = express.Router();

  // Prevent Express from auto-responding 200 Allow: GET, HEAD to OPTIONS probes on admin routes
  router.use((req, res, next) => {
    if (req.method === "OPTIONS") {
      return next("router");
    }
    return next();
  });

  // Single-use 10-min enrollment link (returns identical 404 if missing/invalid/expired/reused)
  router.get("/enroll", createEnrollHandler());

  // Enforce trusted device FIRST before any rate-limit, body parser, or route handling
  router.use(
    "/api",
    requireTrustedDevice,
    adminBurstLimiter,
    (req, res, next) => {
      json128kb(req, res, (err) => {
        if (err) {
          const status = err.status === 413 || err.type === "entity.too.large" ? 413 : 400;
          return res.status(status).json({ error: status === 413 ? "Request body too large." : "Malformed JSON payload." });
        }
        return next();
      });
    },
    sanitizeInput,
    createAdminAuthRouter(),
    createAdminPanelRouter()
  );

  // Isolated Admin Static Assets (never accessible without valid device cookie)
  router.get("/assets/:file", requireTrustedDevice, (req, res, next) => {
    const file = String(req.params.file || "");
    if (!/^[a-zA-Z0-9._-]+$/.test(file)) {
      return next("router");
    }
    const assetsRoot = path.resolve(ADMIN_DIST_DIR, "assets");
    const targetPath = path.resolve(assetsRoot, file);
    if (!targetPath.startsWith(assetsRoot + path.sep) || !fs.existsSync(targetPath)) {
      return next("router");
    }
    const ext = path.extname(file).toLowerCase();
    res.setHeader("Content-Type", ASSET_MIME_TYPES[ext] || "application/octet-stream");
    if (ext === ".css" || ext === ".js" || ext === ".mjs") {
      const adminBase = String(req.baseUrl || "").replace(/\/+$/, "") || "/suman-admin";
      const body = fs
        .readFileSync(targetPath, "utf8")
        .replaceAll("/__ROCKGPT_ADMIN_BASE__", adminBase);
      return res.send(body);
    }
    return res.sendFile(targetPath);
  });

  // Brand logo asset served strictly to authenticated trusted devices
  router.get("/brand-logo.png", requireTrustedDevice, (req, res, next) => {
    const localDistLogo = path.resolve(ADMIN_DIST_DIR, "brand-logo.png");
    const moduleLogo = path.resolve(__dirname, "./brand-logo.png");
    const sharedLogo = path.resolve(
      __dirname,
      "../../rockgpt-frontend/public/rockgpt-logo-2026.png"
    );
    const resolved = fs.existsSync(localDistLogo)
      ? localDistLogo
      : fs.existsSync(moduleLogo)
      ? moduleLogo
      : sharedLogo;
    if (!fs.existsSync(resolved)) return next("router");
    res.setHeader("Content-Type", "image/png");
    return res.sendFile(resolved);
  });

  // Admin SPA Shell (serves standalone admin bundle only when device cookie is trusted)
  router.get(
    [
      "/",
      "/overview",
      "/users",
      "/conversations",
      "/settings",
      "/announcements",
      "/keys",
      "/security",
      "/audit",
    ],
    requireTrustedDevice,
    (req, res) => {
      const indexPath = path.join(ADMIN_DIST_DIR, "index.html");
      if (!fs.existsSync(indexPath)) {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        return res
          .status(200)
          .send(
            '<!doctype html><html><head><title>RockGPT Admin</title></head><body><main id="root">Admin bundle not built yet.</main></body></html>'
          );
      }
      const adminBase = String(req.baseUrl || "").replace(/\/+$/, "") || "/suman-admin";
      const html = fs
        .readFileSync(indexPath, "utf8")
        .replaceAll("/__ROCKGPT_ADMIN_BASE__", adminBase)
        .replaceAll(" crossorigin", "");
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.send(html);
    }
  );

  return router;
}
