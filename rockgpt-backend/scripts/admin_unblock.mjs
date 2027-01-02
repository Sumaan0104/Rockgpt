import "dotenv/config";
import mongoose from "mongoose";
import AdminLockout from "../models/AdminLockout.js";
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

  const ipArg = getArgValue("ip");
  const deviceArg = getArgValue("device");
  const allFlag = process.argv.includes("--all");

  if (!ipArg && !deviceArg && !allFlag) {
    const active = await AdminLockout.find({
      lockedUntil: { $gt: new Date() },
    })
      .select("key targetType targetValue attempts lockedUntil")
      .lean();
    if (!active.length) {
      console.log("No active admin lockouts.");
    } else {
      console.log("Active lockouts:");
      active.forEach((l) =>
        console.log(` - ${l.key} (attempts=${l.attempts}, until=${new Date(l.lockedUntil).toISOString()})`)
      );
      console.log("\nPass --ip=<addr>, --device=<id>, or --all to unblock.");
    }
    await mongoose.disconnect();
    return;
  }

  let filter = {};
  if (!allFlag) {
    const keys = [];
    if (ipArg) keys.push(`ip:${ipArg}`);
    if (deviceArg) keys.push(`device:${deviceArg}`);
    filter = { key: { $in: keys } };
  }

  const res = await AdminLockout.updateMany(filter, {
    $set: {
      attempts: 0,
      inFlight: 0,
      inFlightSince: null,
      lockedUntil: null,
    },
  });

  await appendAuditLog({
    action: "lockout.cli_unblocked",
    outcome: "success",
    ip: "cli",
    targetType: "admin_lockout",
    targetId: allFlag ? "all" : [ipArg, deviceArg].filter(Boolean).join(","),
    meta: { modifiedCount: res.modifiedCount },
  });

  console.log(`Unblocked ${res.modifiedCount} lockout record(s).`);
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error("admin:unblock failed:", err.message);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  process.exit(1);
});
