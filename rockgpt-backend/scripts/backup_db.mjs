import "dotenv/config";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { fileURLToPath } from "url";
import mongoose from "mongoose";
import User from "../models/User.js";
import Chat from "../models/Chat.js";
import Conversation from "../models/Conversation.js";
import Message from "../models/Message.js";
import AdminUser from "../models/AdminUser.js";
import AdminDevice from "../models/AdminDevice.js";
import AdminAuditLog from "../models/AdminAuditLog.js";
import AppConfig from "../models/AppConfig.js";
import Announcement from "../models/Announcement.js";
import RequestMetric from "../models/RequestMetric.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BACKUPS_DIR = path.join(__dirname, "../backups");

function getBackupEncryptionKey() {
  const secret = String(
    process.env.BACKUP_ENCRYPTION_KEY ||
      process.env.ADMIN_ENC_KEY ||
      process.env.JWT_SECRET ||
      ""
  ).trim();
  if (secret.length < 32) {
    throw new Error(
      "BACKUP_ENCRYPTION_KEY, ADMIN_ENC_KEY, or JWT_SECRET (>=32 chars) is required for encrypted backups."
    );
  }
  return Buffer.from(
    crypto.hkdfSync(
      "sha256",
      Buffer.from(secret, "utf8"),
      Buffer.from("rockgpt-backup-salt-v1", "utf8"),
      Buffer.from("aes-256-gcm-daily-backup", "utf8"),
      32
    )
  );
}

export function encryptBackupBuffer(plainBuffer) {
  const key = getBackupEncryptionKey();
  const gz = zlib.gzipSync(plainBuffer, { level: 9 });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(gz), cipher.final()]);
  const tag = cipher.getAuthTag();
  // Binary envelope: MAGIC(8) | IV(12) | TAG(16) | CIPHERTEXT
  const magic = Buffer.from("RGBKP001", "ascii");
  return Buffer.concat([magic, iv, tag, enc]);
}

export function decryptBackupBuffer(encBuffer) {
  if (!Buffer.isBuffer(encBuffer) || encBuffer.length < 36) {
    throw new Error("Invalid backup envelope");
  }
  const magic = encBuffer.subarray(0, 8).toString("ascii");
  if (magic !== "RGBKP001") {
    throw new Error("Unsupported backup format magic");
  }
  const key = getBackupEncryptionKey();
  const iv = encBuffer.subarray(8, 20);
  const tag = encBuffer.subarray(20, 36);
  const ct = encBuffer.subarray(36);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const gz = Buffer.concat([decipher.update(ct), decipher.final()]);
  return zlib.gunzipSync(gz);
}

export async function createEncryptedBackup({ verifyRoundTrip = true, retentionDays = 14 } = {}) {
  if (mongoose.connection.readyState !== 1) {
    throw new Error("MongoDB connection is required for backup.");
  }
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });

  const collections = {
    users: await User.find({}).lean(),
    chats: await Chat.find({}).lean(),
    conversations: await Conversation.find({}).lean(),
    messages: await Message.find({}).lean(),
    adminUsers: await AdminUser.find({}).lean(),
    adminDevices: await AdminDevice.find({}).lean(),
    adminAuditLogs: await AdminAuditLog.find({}).lean(),
    appConfigs: await AppConfig.find({}).lean(),
    announcements: await Announcement.find({}).lean(),
    requestMetrics: await RequestMetric.find({}).sort({ createdAt: -1 }).limit(10000).lean(),
  };

  const payload = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    counts: Object.fromEntries(
      Object.entries(collections).map(([k, v]) => [k, v.length])
    ),
    collections,
  };

  const jsonBuf = Buffer.from(JSON.stringify(payload), "utf8");
  const encryptedBuf = encryptBackupBuffer(jsonBuf);

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const fileName = `rockgpt-backup-${stamp}.enc`;
  const filePath = path.join(BACKUPS_DIR, fileName);
  fs.writeFileSync(filePath, encryptedBuf, { mode: 0o600 });

  if (verifyRoundTrip) {
    const readBack = decryptBackupBuffer(fs.readFileSync(filePath));
    const parsedBack = JSON.parse(readBack.toString("utf8"));
    if (parsedBack?.schemaVersion !== 1 || !parsedBack?.collections?.users) {
      throw new Error("Backup verification round-trip failed");
    }
  }

  // Enforce retention policy
  const cutoff = Date.now() - retentionDays * 86400 * 1000;
  for (const name of fs.readdirSync(BACKUPS_DIR)) {
    if (!name.endsWith(".enc")) continue;
    const p = path.join(BACKUPS_DIR, name);
    try {
      const st = fs.statSync(p);
      if (st.mtimeMs < cutoff) fs.unlinkSync(p);
    } catch {}
  }

  return {
    fileName,
    filePath,
    sizeBytes: encryptedBuf.length,
    counts: payload.counts,
    createdAt: payload.createdAt,
  };
}

// CLI execution entrypoint
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  (async () => {
    const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
    if (!uri) {
      console.error("Missing MONGODB_URI environment variable.");
      process.exit(1);
    }
    await mongoose.connect(uri);
    const verifyOnlyFile = process.argv.find((a) => a.startsWith("--verify-file="));
    if (verifyOnlyFile) {
      const target = verifyOnlyFile.split("=")[1];
      const dec = decryptBackupBuffer(fs.readFileSync(target));
      const data = JSON.parse(dec.toString("utf8"));
      console.log("Verified backup:", { createdAt: data.createdAt, counts: data.counts });
    } else {
      const res = await createEncryptedBackup({ verifyRoundTrip: true });
      console.log("Encrypted backup created and verified:", {
        fileName: res.fileName,
        sizeBytes: res.sizeBytes,
        counts: res.counts,
      });
    }
    await mongoose.disconnect();
  })().catch((err) => {
    console.error("Backup failed:", err.message);
    process.exit(1);
  });
}
