import "dotenv/config";
import mongoose from "mongoose";
import AdminDeviceToken from "../models/AdminDeviceToken.js";
import { ENROLL_TTL_MS, getAdminPath, getAdminPublicOrigin } from "../admin/config.js";
import { randomTokenHex, sha256Hex } from "../admin/crypto.js";
import { appendAuditLog } from "../admin/audit.js";

function getArgValue(name) {
  const pref = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(pref));
  return hit ? hit.slice(pref.length).trim() : null;
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) {
    console.error("Error: MONGODB_URI is not set.");
    process.exit(1);
  }

  await mongoose.connect(uri);

  const label = getArgValue("label") || "Admin Browser";
  const baseOrigin = (
    getArgValue("origin") ||
    process.env.ADMIN_LOCAL_ORIGIN ||
    getAdminPublicOrigin()
  )
    .trim()
    .replace(/\/$/, "");
  const adminPath = getAdminPath();

  const rawToken = randomTokenHex(32);
  const expiresAt = new Date(Date.now() + ENROLL_TTL_MS);

  await AdminDeviceToken.create({
    tokenHash: sha256Hex(rawToken),
    label: label.slice(0, 100),
    expiresAt,
    createdBy: "cli",
  });

  await appendAuditLog({
    action: "device.enroll_token_issued",
    outcome: "success",
    ip: "cli",
    targetType: "admin_device_token",
    meta: { label, expiresAt: expiresAt.toISOString() },
  });

  const enrollUrl = `${baseOrigin}${adminPath}/enroll?token=${rawToken}`;
  const localUrl = `http://localhost:3000${adminPath}/enroll?token=${rawToken}`;

  console.log("\n==============================================================");
  console.log("  Single-Use Device Enrollment Link (Valid 10 Minutes)");
  console.log("==============================================================");
  console.log(`Primary URL : ${enrollUrl}`);
  if (baseOrigin !== "http://localhost:3000") {
    console.log(`Local URL   : ${localUrl}`);
  }
  console.log(`Expires At  : ${expiresAt.toISOString()}`);
  console.log("Note: This link works once and sets a __Host- device cookie.");
  console.log("==============================================================\n");

  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error("admin:enroll failed:", err.message);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  process.exit(1);
});
