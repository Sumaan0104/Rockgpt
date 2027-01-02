import "dotenv/config";
import readline from "readline";
import mongoose from "mongoose";
import AdminUser from "../models/AdminUser.js";
import {
  MIN_ADMIN_PASSWORD_LENGTH,
  encryptSecret,
  generateRecoveryCodes,
  hashAdminPassword,
} from "../admin/crypto.js";
import { buildOtpAuthUri, generateTotpSecret } from "../admin/totp.js";
import { appendAuditLog } from "../admin/audit.js";

function getArgValue(name) {
  const pref = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(pref));
  return hit ? hit.slice(pref.length).trim() : null;
}

function promptQuestion(rl, label, { mask = false } = {}) {
  return new Promise((resolve) => {
    if (!mask || !process.stdin.isTTY) {
      rl.question(label, (ans) => resolve(ans));
      return;
    }
    process.stdout.write(label);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (ch) => {
      if (ch === "\r" || ch === "\n" || ch === "\u0004") {
        stdin.setRawMode(false);
        stdin.removeListener("data", onData);
        process.stdout.write("\n");
        resolve(value);
      } else if (ch === "\u0003") {
        process.exit(1);
      } else if (ch === "\u007f" || ch === "\b") {
        value = value.slice(0, -1);
      } else {
        value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) {
    console.error("Error: MONGODB_URI is not set in environment.");
    process.exit(1);
  }
  if ((process.env.JWT_SECRET || "").length < 32 && (process.env.ADMIN_ENC_KEY || "").length < 32) {
    console.error("Error: ADMIN_ENC_KEY or JWT_SECRET (min 32 chars) is required.");
    process.exit(1);
  }

  await mongoose.connect(uri);

  const existing = await AdminUser.findOne({ singletonKey: "PRIMARY_ADMIN" }).lean();
  if (existing) {
    console.error(
      `Refused: an admin account (${existing.email}) already exists. Single-admin policy forbids creating a second account.`
    );
    await mongoose.disconnect();
    process.exit(1);
  }

  let email = getArgValue("email");
  let password = getArgValue("password");

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    if (!email) {
      email = (await promptQuestion(rl, "Admin email: ")).trim();
    }
    if (!password) {
      password = await promptQuestion(
        rl,
        `Admin password (min ${MIN_ADMIN_PASSWORD_LENGTH} chars): `,
        { mask: true }
      );
      const confirm = await promptQuestion(rl, "Confirm admin password: ", { mask: true });
      if (password !== confirm) {
        console.error("Error: Passwords do not match.");
        process.exit(1);
      }
    }
  } finally {
    rl.close();
  }

  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    console.error("Error: Invalid email format.");
    await mongoose.disconnect();
    process.exit(1);
  }
  if (String(password || "").length < MIN_ADMIN_PASSWORD_LENGTH) {
    console.error(`Error: Password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters.`);
    await mongoose.disconnect();
    process.exit(1);
  }

  const passwordHash = await hashAdminPassword(password);
  const totpSecret = generateTotpSecret();
  const totpSecretEnc = encryptSecret(totpSecret);
  const { plainCodes, hashedCodes } = generateRecoveryCodes(10);

  const created = await AdminUser.create({
    singletonKey: "PRIMARY_ADMIN",
    email: cleanEmail,
    passwordHash,
    totpSecretEnc,
    recoveryCodes: hashedCodes,
    tokenVersion: 0,
  });

  await appendAuditLog({
    action: "admin.created",
    outcome: "success",
    actorAdminId: created._id,
    ip: "cli",
    targetType: "admin_user",
    targetId: String(created._id),
    reason: "Created primary admin account via CLI",
  });

  const otpauthUri = buildOtpAuthUri({ secretBase32: totpSecret, email: cleanEmail });

  console.log("\n==============================================================");
  console.log("  RockGPT Primary Admin Created (Store Offline Immediately)");
  console.log("==============================================================");
  console.log(`Email       : ${cleanEmail}`);
  console.log(`TOTP Secret : ${totpSecret}`);
  console.log(`OTPAuth URI : ${otpauthUri}`);
  console.log("\n10 Single-Use Recovery Codes (shown ONCE):");
  plainCodes.forEach((c, idx) => console.log(`  ${String(idx + 1).padStart(2, " ")}. ${c}`));
  console.log("==============================================================\n");

  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error("admin:create failed:", err.message);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  process.exit(1);
});
