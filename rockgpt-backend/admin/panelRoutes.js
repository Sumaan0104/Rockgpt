import express from "express";
import mongoose from "mongoose";
import { z } from "zod";
import User from "../models/User.js";
import Chat from "../models/Chat.js";
import Conversation from "../models/Conversation.js";
import Message from "../models/Message.js";
import RefreshToken from "../models/RefreshToken.js";
import AppConfig from "../models/AppConfig.js";
import Announcement from "../models/Announcement.js";
import RequestMetric from "../models/RequestMetric.js";
import AdminAuditLog from "../models/AdminAuditLog.js";
import AdminDevice from "../models/AdminDevice.js";
import AdminLockout from "../models/AdminLockout.js";
import AdminSession from "../models/AdminSession.js";
import AdminUser from "../models/AdminUser.js";
import { createEncryptedBackup } from "../scripts/backup_db.mjs";
import { encryptSecret } from "./crypto.js";
import { appendAuditLog } from "./audit.js";
import {
  getRuntimeConfig,
  invalidateRuntimeConfigCache,
} from "./runtimeConfig.js";
import {
  requireAdminSession,
  requireFreshTotpStepUp,
  requireTrustedDevice,
  verifySessionCsrf,
} from "./middleware.js";

function escapeCsvCell(val) {
  const s = String(val ?? "");
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function escapeRegex(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function maskLast4(val) {
  const str = String(val || "").trim();
  if (!str) return null;
  const tail = str.slice(-4);
  return {
    configured: true,
    last4: tail,
    masked: `••••${tail}`,
  };
}

export function createAdminPanelRouter() {
  const router = express.Router();

  // Strictly enforce device cookie + valid server-side session on ALL panel routes
  router.use(requireTrustedDevice, requireAdminSession);

  // Enforce CSRF + Origin verification on ALL state-changing routes
  router.use((req, res, next) => {
    if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method.toUpperCase())) {
      return verifySessionCsrf(req, res, next);
    }
    return next();
  });

  // 1. OVERVIEW
  router.get("/overview", async (req, res) => {
    try {
      const now = Date.now();
      const d24h = new Date(now - 24 * 3600 * 1000);
      const d7d = new Date(now - 7 * 24 * 3600 * 1000);
      const d14d = new Date(now - 14 * 24 * 3600 * 1000);
      const d30d = new Date(now - 30 * 24 * 3600 * 1000);

      const [
        totalUsers,
        active24h,
        active7d,
        suspendedUsers,
        totalChats,
        totalConvs,
        totalMessages,
        messages24h,
        metricAgg24h,
        metricAgg30d,
        dailySeriesAgg,
        runtimeCfg,
      ] = await Promise.all([
        User.countDocuments({}),
        User.countDocuments({ lastLoginAt: { $gte: d24h } }),
        User.countDocuments({ lastLoginAt: { $gte: d7d } }),
        User.countDocuments({ isSuspended: true }),
        Chat.countDocuments({ deletedAt: null }),
        Conversation.countDocuments({}),
        Message.countDocuments({}),
        Message.countDocuments({ createdAt: { $gte: d24h } }),
        RequestMetric.aggregate([
          { $match: { createdAt: { $gte: d24h } } },
          {
            $group: {
              _id: null,
              requests: { $sum: 1 },
              errors: {
                $sum: { $cond: [{ $eq: ["$status", "error"] }, 1, 0] },
              },
              tokensIn: { $sum: "$tokensIn" },
              tokensOut: { $sum: "$tokensOut" },
              costUsd: { $sum: "$estimatedCostUsd" },
              avgLatencyMs: { $avg: "$latencyMs" },
            },
          },
        ]),
        RequestMetric.aggregate([
          { $match: { createdAt: { $gte: d30d } } },
          {
            $group: {
              _id: null,
              requests: { $sum: 1 },
              errors: {
                $sum: { $cond: [{ $eq: ["$status", "error"] }, 1, 0] },
              },
              tokensIn: { $sum: "$tokensIn" },
              tokensOut: { $sum: "$tokensOut" },
              costUsd: { $sum: "$estimatedCostUsd" },
            },
          },
        ]),
        RequestMetric.aggregate([
          { $match: { createdAt: { $gte: d14d } } },
          {
            $group: {
              _id: {
                $dateToString: { format: "%Y-%m-%d", date: "$createdAt" },
              },
              requests: { $sum: 1 },
              errors: {
                $sum: { $cond: [{ $eq: ["$status", "error"] }, 1, 0] },
              },
              tokens: { $sum: { $add: ["$tokensIn", "$tokensOut"] } },
              costUsd: { $sum: "$estimatedCostUsd" },
            },
          },
          { $sort: { _id: 1 } },
        ]),
        getRuntimeConfig(),
      ]);

      const m24 = metricAgg24h[0] || {
        requests: 0,
        errors: 0,
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
        avgLatencyMs: 0,
      };
      const m30 = metricAgg30d[0] || {
        requests: 0,
        errors: 0,
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
      };

      const mem = process.memoryUsage();
      return res.json({
        stats: {
          totalUsers,
          active24h,
          active7d,
          suspendedUsers,
          totalChats: totalChats + totalConvs,
          totalMessages,
          messages24h,
          requests24h: m24.requests,
          errorRate24h:
            m24.requests > 0
              ? Number(((m24.errors / m24.requests) * 100).toFixed(2))
              : 0,
          avgLatencyMs24h: Math.round(m24.avgLatencyMs || 0),
          tokens24h: (m24.tokensIn || 0) + (m24.tokensOut || 0),
          tokensIn30d: m30.tokensIn || 0,
          tokensOut30d: m30.tokensOut || 0,
          cost24hUsd: Number((m24.costUsd || 0).toFixed(6)),
          cost30dUsd: Number((m30.costUsd || 0).toFixed(6)),
          budgetAlertTriggered:
            (m30.costUsd || 0) >= (runtimeCfg.spendingAlertThresholdUsd ?? 15),
          spendingAlertThresholdUsd: runtimeCfg.spendingAlertThresholdUsd,
        },
        series: dailySeriesAgg.map((d) => ({
          date: d._id,
          requests: d.requests,
          errors: d.errors,
          tokens: d.tokens,
          costUsd: Number((d.costUsd || 0).toFixed(6)),
        })),
        health: {
          status: mongoose.connection.readyState === 1 ? "healthy" : "degraded",
          dbState: mongoose.connection.readyState === 1 ? "connected" : "disconnected",
          uptimeSec: Math.round(process.uptime()),
          rssMb: Math.round(mem.rss / (1024 * 1024)),
          heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
          maintenanceMode: Boolean(runtimeCfg.maintenanceMode),
          activeModel: runtimeCfg.model,
        },
      });
    } catch (err) {
      return res.status(500).json({ error: "Failed to load overview metrics." });
    }
  });

  // 2. USERS MANAGEMENT
  router.get("/users", async (req, res) => {
    try {
      const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
      const limit = Math.min(100, Math.max(5, parseInt(String(req.query.limit || "20"), 10) || 20));
      const skip = (page - 1) * limit;
      const q = String(req.query.q || "").trim().slice(0, 100);
      const filterType = String(req.query.filter || "all");
      const sortBy = ["createdAt", "lastLoginAt", "email", "name"].includes(
        String(req.query.sortBy)
      )
        ? String(req.query.sortBy)
        : "createdAt";
      const sortDir = req.query.sortDir === "asc" ? 1 : -1;

      const mongoFilter = {};
      if (q) {
        const rx = new RegExp(escapeRegex(q), "i");
        mongoFilter.$or = [{ name: rx }, { email: rx }];
      }
      if (filterType === "suspended") mongoFilter.isSuspended = true;
      else if (filterType === "active") mongoFilter.isSuspended = { $ne: true };
      else if (filterType === "google") mongoFilter.googleId = { $nin: [null, ""] };
      else if (filterType === "verified") mongoFilter.isVerified = true;

      const [total, users] = await Promise.all([
        User.countDocuments(mongoFilter),
        User.find(mongoFilter)
          .sort({ [sortBy]: sortDir })
          .skip(skip)
          .limit(limit)
          .select(
            "name email googleId isVerified plan isSuspended suspendedReason suspendedAt dailyLimitOverride tokenVersion lastLoginAt createdAt"
          )
          .lean(),
      ]);

      const userIds = users.map((u) => u._id);
      const [chatCounts, msgCounts] = await Promise.all([
        Chat.aggregate([
          { $match: { userId: { $in: userIds }, deletedAt: null } },
          { $group: { _id: "$userId", count: { $sum: 1 } } },
        ]),
        Message.aggregate([
          { $match: { userId: { $in: userIds } } },
          { $group: { _id: "$userId", count: { $sum: 1 } } },
        ]),
      ]);

      const chatMap = new Map(chatCounts.map((c) => [String(c._id), c.count]));
      const msgMap = new Map(msgCounts.map((m) => [String(m._id), m.count]));

      return res.json({
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
        users: users.map((u) => ({
          id: String(u._id),
          name: String(u.name || ""),
          email: String(u.email || ""),
          authProvider: u.googleId ? "Google" : "Email OTP",
          isVerified: Boolean(u.isVerified),
          plan: String(u.plan || "free"),
          isSuspended: Boolean(u.isSuspended),
          suspendedReason: String(u.suspendedReason || ""),
          dailyLimitOverride:
            typeof u.dailyLimitOverride === "number" ? u.dailyLimitOverride : null,
          chatCount: chatMap.get(String(u._id)) || 0,
          messageCount: msgMap.get(String(u._id)) || 0,
          lastLoginAt: u.lastLoginAt,
          createdAt: u.createdAt,
        })),
      });
    } catch {
      return res.status(500).json({ error: "Failed to load users." });
    }
  });

  const patchUserSchema = z.object({
    action: z.enum(["suspend", "restore", "force_logout", "set_limit"]),
    reason: z.string().trim().max(300).optional().default(""),
    dailyLimitOverride: z.number().int().min(0).max(100000).nullable().optional(),
  });

  router.patch("/users/:id", async (req, res) => {
    const userId = req.params.id;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(404).json({ error: "User not found." });
    }
    const parsed = patchUserSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid request payload." });
    }

    const { action, reason, dailyLimitOverride } = parsed.data;
    const update = {};
    if (action === "suspend") {
      update.$set = {
        isSuspended: true,
        suspendedReason: reason || "Suspended by administrator",
        suspendedAt: new Date(),
      };
      update.$inc = { tokenVersion: 1 };
    } else if (action === "restore") {
      update.$set = {
        isSuspended: false,
        suspendedReason: "",
        suspendedAt: null,
      };
    } else if (action === "force_logout") {
      update.$inc = { tokenVersion: 1 };
    } else if (action === "set_limit") {
      update.$set = { dailyLimitOverride: dailyLimitOverride ?? null };
    }

    const user = await User.findByIdAndUpdate(userId, update, {
      returnDocument: "after",
    })
      .select("email isSuspended dailyLimitOverride tokenVersion")
      .lean();

    if (!user) return res.status(404).json({ error: "User not found." });

    if (action === "suspend" || action === "force_logout") {
      await RefreshToken.deleteMany({ userId }).catch(() => {});
    }

    await appendAuditLog({
      action: `user.${action}`,
      outcome: "success",
      actorAdminId: req.adminUser._id,
      ip: req.adminClientIp,
      deviceId: String(req.adminDevice._id),
      targetType: "user",
      targetId: String(user._id),
      reason,
      meta: { email: user.email, dailyLimitOverride },
    });

    return res.json({ ok: true, user });
  });

  // Destructive user deletion requires fresh TOTP step-up
  router.delete("/users/:id", requireFreshTotpStepUp, async (req, res) => {
    const userId = req.params.id;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(404).json({ error: "User not found." });
    }
    const target = await User.findById(userId).select("email").lean();
    if (!target) return res.status(404).json({ error: "User not found." });

    await Promise.all([
      Chat.deleteMany({ userId }),
      Conversation.deleteMany({ userId }),
      Message.deleteMany({ userId }),
      RefreshToken.deleteMany({ userId }),
      User.deleteOne({ _id: userId }),
    ]);

    await appendAuditLog({
      action: "user.deleted",
      outcome: "success",
      actorAdminId: req.adminUser._id,
      ip: req.adminClientIp,
      deviceId: String(req.adminDevice._id),
      targetType: "user",
      targetId: String(userId),
      meta: { deletedEmail: target.email },
    });

    return res.json({ ok: true });
  });

  // 3. CONVERSATIONS REVIEW (Opening requires mandatory logged reason!)
  router.get("/conversations", async (req, res) => {
    try {
      const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
      const limit = Math.min(50, Math.max(5, parseInt(String(req.query.limit || "20"), 10) || 20));
      const skip = (page - 1) * limit;
      const reportedOnly = req.query.reported === "true";
      const q = String(req.query.q || "").trim().slice(0, 100);

      const filter = { deletedAt: null };
      if (reportedOnly) filter.reported = true;
      if (q) filter.title = new RegExp(escapeRegex(q), "i");

      const [total, chats] = await Promise.all([
        Chat.countDocuments(filter),
        Chat.find(filter)
          .sort({ reported: -1, lastMessageAt: -1 })
          .skip(skip)
          .limit(limit)
          .select("_id userId title model reported reportReason reportedAt lastMessageAt createdAt")
          .lean(),
      ]);

      const userIds = Array.from(new Set(chats.map((c) => c.userId).filter(Boolean)));
      const [users, counts] = await Promise.all([
        User.find({ _id: { $in: userIds } }).select("_id email name").lean(),
        Message.aggregate([
          { $match: { chatId: { $in: chats.map((c) => c._id) } } },
          { $group: { _id: "$chatId", count: { $sum: 1 } } },
        ]),
      ]);

      const userMap = new Map(users.map((u) => [String(u._id), u]));
      const countMap = new Map(counts.map((c) => [String(c._id), c.count]));

      return res.json({
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
        conversations: chats.map((c) => {
          const u = userMap.get(String(c.userId));
          return {
            id: String(c._id),
            title: String(c.title || "Untitled Chat"),
            model: String(c.model || ""),
            userEmail: u ? String(u.email) : "unknown",
            userName: u ? String(u.name) : "User",
            messageCount: countMap.get(String(c._id)) || 0,
            reported: Boolean(c.reported),
            reportReason: String(c.reportReason || ""),
            reportedAt: c.reportedAt,
            lastMessageAt: c.lastMessageAt || c.createdAt,
          };
        }),
      });
    } catch {
      return res.status(500).json({ error: "Failed to load conversations." });
    }
  });

  const openChatSchema = z.object({
    reason: z.string().trim().min(5, "Reason (min 5 chars) is required").max(400),
  });

  router.post("/conversations/:id/open", async (req, res) => {
    const chatId = req.params.id;
    if (!mongoose.Types.ObjectId.isValid(chatId)) {
      return res.status(404).json({ error: "Conversation not found." });
    }
    const parsed = openChatSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: "Opening a conversation requires a valid reason (min 5 chars)." });
    }

    const chat =
      (await Chat.findById(chatId).lean()) ||
      (await Conversation.findById(chatId).lean());
    if (!chat) return res.status(404).json({ error: "Conversation not found." });

    await appendAuditLog({
      action: "conversation.opened",
      outcome: "success",
      actorAdminId: req.adminUser._id,
      ip: req.adminClientIp,
      deviceId: String(req.adminDevice._id),
      targetType: "chat",
      targetId: String(chatId),
      reason: parsed.data.reason,
    });

    const msgs = await Message.find({
      $or: [{ chatId: chat._id }, { conversationId: chat._id }],
    })
      .sort({ createdAt: 1 })
      .limit(500)
      .select("_id role content model status tokensIn tokensOut createdAt")
      .lean();

    const owner = chat.userId
      ? await User.findById(chat.userId).select("email name").lean()
      : null;

    return res.json({
      conversation: {
        id: String(chat._id),
        title: String(chat.title || "Conversation"),
        ownerEmail: owner ? String(owner.email) : "unknown",
        reported: Boolean(chat.reported),
        reportReason: String(chat.reportReason || ""),
      },
      messages: msgs.map((m) => ({
        id: String(m._id),
        role: m.role,
        // Returned strictly as plain string; UI renders safely via React text nodes
        content: String(m.content || ""),
        model: String(m.model || ""),
        status: m.status || "complete",
        tokensIn: m.tokensIn || 0,
        tokensOut: m.tokensOut || 0,
        createdAt: m.createdAt,
      })),
    });
  });

  // 4. AI SETTINGS & SECURITY SETTINGS
  router.get("/settings", async (req, res) => {
    const cfg = await getRuntimeConfig();
    return res.json({
      settings: {
        model: cfg.model,
        systemPromptOverride: cfg.systemPromptOverride,
        temperature: cfg.temperature,
        maxTokens: cfg.maxTokens,
        globalRateLimitPerMin: cfg.globalRateLimitPerMin,
        userDailyLimit: cfg.userDailyLimit,
        guestDailyLimit: cfg.guestDailyLimit,
        maintenanceMode: cfg.maintenanceMode,
        maintenanceMessage: cfg.maintenanceMessage,
        features: cfg.features,
      },
    });
  });

  const updateSettingsSchema = z.object({
    model: z.string().trim().min(2).max(120),
    systemPromptOverride: z.string().max(12000).optional().default(""),
    temperature: z.number().min(0).max(1.5),
    maxTokens: z.number().int().min(128).max(16384),
    globalRateLimitPerMin: z.number().int().min(10).max(10000),
    userDailyLimit: z.number().int().min(1).max(100000),
    guestDailyLimit: z.number().int().min(0).max(10000),
    maintenanceMode: z.boolean(),
    maintenanceMessage: z.string().trim().max(500).optional().default(""),
    features: z.object({
      webSearch: z.boolean(),
      vision: z.boolean(),
      pdf: z.boolean(),
      voice: z.boolean(),
      googleAuth: z.boolean(),
      signup: z.boolean(),
    }),
  });

  // Changing AI/rate/maintenance security settings requires fresh TOTP step-up
  router.put("/settings", requireFreshTotpStepUp, async (req, res) => {
    const parsed = updateSettingsSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid settings parameters." });
    }

    const updated = await AppConfig.findOneAndUpdate(
      { singletonKey: "GLOBAL" },
      { $set: parsed.data },
      { upsert: true, returnDocument: "after" }
    ).lean();
    invalidateRuntimeConfigCache();

    await appendAuditLog({
      action: "settings.updated",
      outcome: "success",
      actorAdminId: req.adminUser._id,
      ip: req.adminClientIp,
      deviceId: String(req.adminDevice._id),
      meta: {
        model: updated.model,
        maintenanceMode: updated.maintenanceMode,
        globalRateLimitPerMin: updated.globalRateLimitPerMin,
        userDailyLimit: updated.userDailyLimit,
        guestDailyLimit: updated.guestDailyLimit,
      },
    });

    return res.json({ ok: true, settings: parsed.data });
  });

  // 5. ANNOUNCEMENTS
  router.get("/announcements", async (req, res) => {
    const items = await Announcement.find({}).sort({ createdAt: -1 }).limit(100).lean();
    return res.json({
      announcements: items.map((a) => ({
        id: String(a._id),
        title: String(a.title),
        message: String(a.message),
        severity: a.severity,
        isActive: Boolean(a.isActive),
        dismissible: a.dismissible !== false,
        startsAt: a.startsAt,
        endsAt: a.endsAt,
        createdAt: a.createdAt,
      })),
    });
  });

  const announcementSchema = z.object({
    title: z.string().trim().min(2).max(140),
    message: z.string().trim().min(2).max(500),
    severity: z.enum(["info", "warning", "critical"]).default("info"),
    isActive: z.boolean().default(true),
    dismissible: z.boolean().default(true),
    startsAt: z.string().datetime().nullable().optional(),
    endsAt: z.string().datetime().nullable().optional(),
  });

  router.post("/announcements", async (req, res) => {
    const parsed = announcementSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid announcement fields." });
    }
    const created = await Announcement.create({
      ...parsed.data,
      startsAt: parsed.data.startsAt ? new Date(parsed.data.startsAt) : null,
      endsAt: parsed.data.endsAt ? new Date(parsed.data.endsAt) : null,
      createdByAdminId: req.adminUser._id,
    });
    invalidateRuntimeConfigCache();
    await appendAuditLog({
      action: "announcement.created",
      outcome: "success",
      actorAdminId: req.adminUser._id,
      ip: req.adminClientIp,
      deviceId: String(req.adminDevice._id),
      targetType: "announcement",
      targetId: String(created._id),
    });
    return res.status(201).json({ ok: true, id: String(created._id) });
  });

  router.patch("/announcements/:id", async (req, res) => {
    const id = req.params.id;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ error: "Announcement not found." });
    }
    const parsed = announcementSchema.partial().safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid announcement update." });
    }
    const patch = { ...parsed.data };
    if ("startsAt" in patch) patch.startsAt = patch.startsAt ? new Date(patch.startsAt) : null;
    if ("endsAt" in patch) patch.endsAt = patch.endsAt ? new Date(patch.endsAt) : null;

    const updated = await Announcement.findByIdAndUpdate(
      id,
      { $set: patch },
      { returnDocument: "after" }
    ).lean();
    if (!updated) return res.status(404).json({ error: "Announcement not found." });
    invalidateRuntimeConfigCache();
    return res.json({ ok: true });
  });

  router.delete("/announcements/:id", requireFreshTotpStepUp, async (req, res) => {
    const id = req.params.id;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ error: "Announcement not found." });
    }
    await Announcement.deleteOne({ _id: id });
    invalidateRuntimeConfigCache();
    await appendAuditLog({
      action: "announcement.deleted",
      outcome: "success",
      actorAdminId: req.adminUser._id,
      ip: req.adminClientIp,
      deviceId: String(req.adminDevice._id),
      targetType: "announcement",
      targetId: id,
    });
    return res.json({ ok: true });
  });

  // 6. API & COST (Masked last-4 chars only; never sends full keys to browser)
  router.get("/keys", async (req, res) => {
    const cfg = await getRuntimeConfig();
    const d30d = new Date(Date.now() - 30 * 24 * 3600 * 1000);
    const spendAgg = await RequestMetric.aggregate([
      { $match: { createdAt: { $gte: d30d } } },
      {
        $group: {
          _id: "$provider",
          requests: { $sum: 1 },
          tokensIn: { $sum: "$tokensIn" },
          tokensOut: { $sum: "$tokensOut" },
          costUsd: { $sum: "$estimatedCostUsd" },
        },
      },
    ]);

    const effectiveGroq = cfg.groqApiKeyOverride || process.env.GROQ_API_KEY || "";
    const effectiveGemini = cfg.geminiApiKeyOverride || process.env.GEMINI_API_KEY || "";
    const total30dSpend = spendAgg.reduce((acc, r) => acc + (r.costUsd || 0), 0);

    return res.json({
      keys: [
        {
          provider: "groq",
          label: "Groq Inference API",
          ...(maskLast4(effectiveGroq) || { configured: false, last4: null, masked: "Not configured" }),
          source: cfg.groqApiKeyOverride ? "encrypted_override" : "environment",
        },
        {
          provider: "gemini",
          label: "Gemini Vision & Fallback API",
          ...(maskLast4(effectiveGemini) || { configured: false, last4: null, masked: "Not configured" }),
          source: cfg.geminiApiKeyOverride ? "encrypted_override" : "environment",
        },
      ],
      budget: {
        monthlyBudgetUsd: cfg.monthlyBudgetUsd,
        spendingAlertThresholdUsd: cfg.spendingAlertThresholdUsd,
        current30dSpendUsd: Number(total30dSpend.toFixed(6)),
        alertTriggered: total30dSpend >= cfg.spendingAlertThresholdUsd,
      },
      breakdown: spendAgg.map((r) => ({
        provider: r._id || "unknown",
        requests: r.requests,
        tokensIn: r.tokensIn,
        tokensOut: r.tokensOut,
        costUsd: Number((r.costUsd || 0).toFixed(6)),
      })),
      rotationHistory: cfg.keyMetadata || [],
    });
  });

  const updateKeysSchema = z.object({
    provider: z.enum(["groq", "gemini", "budget"]),
    newKey: z.string().trim().max(300).optional(),
    clearOverride: z.boolean().optional(),
    monthlyBudgetUsd: z.number().min(0).max(1000000).optional(),
    spendingAlertThresholdUsd: z.number().min(0).max(1000000).optional(),
  });

  router.put("/keys", requireFreshTotpStepUp, async (req, res) => {
    const parsed = updateKeysSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid API key configuration payload." });
    }
    const { provider, newKey, clearOverride, monthlyBudgetUsd, spendingAlertThresholdUsd } =
      parsed.data;

    const setUpdate = {};
    const pushMeta = [];

    if (provider === "groq") {
      if (clearOverride) {
        setUpdate["encryptedProviderKeys.groqEnc"] = "";
      } else if (newKey && newKey.length >= 12) {
        setUpdate["encryptedProviderKeys.groqEnc"] = encryptSecret(newKey);
        pushMeta.push({
          provider: "groq",
          label: "Groq Inference API",
          last4: newKey.slice(-4),
          rotatedAt: new Date(),
          rotatedBy: req.adminUser.email,
        });
      }
    } else if (provider === "gemini") {
      if (clearOverride) {
        setUpdate["encryptedProviderKeys.geminiEnc"] = "";
      } else if (newKey && newKey.length >= 12) {
        setUpdate["encryptedProviderKeys.geminiEnc"] = encryptSecret(newKey);
        pushMeta.push({
          provider: "gemini",
          label: "Gemini API",
          last4: newKey.slice(-4),
          rotatedAt: new Date(),
          rotatedBy: req.adminUser.email,
        });
      }
    }

    if (typeof monthlyBudgetUsd === "number") setUpdate.monthlyBudgetUsd = monthlyBudgetUsd;
    if (typeof spendingAlertThresholdUsd === "number")
      setUpdate.spendingAlertThresholdUsd = spendingAlertThresholdUsd;

    const mongoUpdate = {};
    if (Object.keys(setUpdate).length) mongoUpdate.$set = setUpdate;
    if (pushMeta.length) {
      mongoUpdate.$push = { keyMetadata: { $each: pushMeta, $slice: -25 } };
    }

    await AppConfig.findOneAndUpdate(
      { singletonKey: "GLOBAL" },
      mongoUpdate,
      { upsert: true }
    );
    invalidateRuntimeConfigCache();

    await appendAuditLog({
      action: "keys.updated",
      outcome: "success",
      actorAdminId: req.adminUser._id,
      ip: req.adminClientIp,
      deviceId: String(req.adminDevice._id),
      meta: {
        provider,
        rotated: Boolean(newKey),
        clearedOverride: Boolean(clearOverride),
        last4: newKey ? newKey.slice(-4) : undefined,
      },
    });

    return res.json({ ok: true });
  });

  // 7. SECURITY CENTRE
  router.get("/security", async (req, res) => {
    const now = new Date();
    const [attempts, lockouts, sessions, devices] = await Promise.all([
      AdminAuditLog.find({
        action: { $regex: /^auth\.|^security\.|^device\./ },
      })
        .sort({ ts: -1 })
        .limit(50)
        .lean(),
      AdminLockout.find({
        $or: [{ lockedUntil: { $gt: now } }, { attempts: { $gt: 0 } }],
      })
        .sort({ updatedAt: -1 })
        .limit(50)
        .lean(),
      AdminSession.find({ revokedAt: null, expiresAt: { $gt: now } })
        .sort({ lastActivityAt: -1 })
        .lean(),
      AdminDevice.find({}).sort({ lastSeenAt: -1 }).limit(50).lean(),
    ]);

    return res.json({
      recentAuthEvents: attempts.map((a) => ({
        id: String(a._id),
        ts: a.ts,
        action: a.action,
        outcome: a.outcome,
        ip: a.ip,
        deviceId: a.deviceId,
      })),
      lockouts: lockouts.map((l) => ({
        id: String(l._id),
        key: l.key,
        targetType: l.targetType,
        targetValue: l.targetValue,
        attempts: l.attempts,
        lockedUntil: l.lockedUntil,
        isLocked: Boolean(l.lockedUntil && new Date(l.lockedUntil) > now),
      })),
      sessions: sessions.map((s) => ({
        id: String(s._id),
        ip: s.ip,
        userAgent: s.userAgent,
        lastActivityAt: s.lastActivityAt,
        expiresAt: s.expiresAt,
        isCurrent: String(s._id) === String(req.adminSession._id),
      })),
      devices: devices.map((d) => ({
        id: String(d._id),
        label: d.label,
        userAgent: d.userAgent,
        enrolledIp: d.enrolledIp,
        lastSeenIp: d.lastSeenIp,
        lastSeenAt: d.lastSeenAt,
        revokedAt: d.revokedAt,
        isCurrent: String(d._id) === String(req.adminDevice._id),
      })),
    });
  });

  router.post("/security/unlock", requireFreshTotpStepUp, async (req, res) => {
    const key = String(req.body?.key || "").trim();
    if (!key) return res.status(400).json({ error: "Lockout key required." });
    await AdminLockout.updateOne(
      { key },
      { $set: { attempts: 0, inFlight: 0, inFlightSince: null, lockedUntil: null } }
    );
    await appendAuditLog({
      action: "lockout.admin_unblocked",
      outcome: "success",
      actorAdminId: req.adminUser._id,
      ip: req.adminClientIp,
      deviceId: String(req.adminDevice._id),
      targetId: key,
    });
    return res.json({ ok: true });
  });

  router.delete("/security/sessions/:id", requireFreshTotpStepUp, async (req, res) => {
    const id = req.params.id;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ error: "Session not found." });
    }
    await AdminSession.updateOne({ _id: id }, { $set: { revokedAt: new Date() } });
    await appendAuditLog({
      action: "session.revoked",
      outcome: "success",
      actorAdminId: req.adminUser._id,
      ip: req.adminClientIp,
      deviceId: String(req.adminDevice._id),
      targetId: id,
    });
    return res.json({ ok: true });
  });

  router.delete("/security/devices/:id", requireFreshTotpStepUp, async (req, res) => {
    const id = req.params.id;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ error: "Device not found." });
    }
    const dev = await AdminDevice.findByIdAndUpdate(
      id,
      { $set: { revokedAt: new Date() } },
      { returnDocument: "after" }
    ).lean();
    if (!dev) return res.status(404).json({ error: "Device not found." });
    await AdminSession.updateMany(
      { deviceId: id, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
    await appendAuditLog({
      action: "device.revoked",
      outcome: "success",
      actorAdminId: req.adminUser._id,
      ip: req.adminClientIp,
      deviceId: String(req.adminDevice._id),
      targetType: "admin_device",
      targetId: id,
    });
    return res.json({ ok: true });
  });

  // 8. AUDIT LOG (Filter + Step-up verified Export)
  router.get("/audit", async (req, res) => {
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(100, Math.max(10, parseInt(String(req.query.limit || "30"), 10) || 30));
    const skip = (page - 1) * limit;
    const filter = {};
    if (req.query.action) filter.action = new RegExp(escapeRegex(String(req.query.action)), "i");
    if (["success", "failure", "blocked"].includes(String(req.query.outcome))) {
      filter.outcome = String(req.query.outcome);
    }

    const [total, logs] = await Promise.all([
      AdminAuditLog.countDocuments(filter),
      AdminAuditLog.find(filter).sort({ ts: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    ]);

    return res.json({
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      logs: logs.map((l) => ({
        id: String(l._id),
        ts: l.ts,
        action: l.action,
        outcome: l.outcome,
        ip: l.ip,
        deviceId: l.deviceId,
        targetType: l.targetType,
        targetId: l.targetId,
        reason: l.reason,
        meta: l.meta,
      })),
    });
  });

  router.post("/audit/export", requireFreshTotpStepUp, async (req, res) => {
    const format = req.body?.format === "json" ? "json" : "csv";
    const logs = await AdminAuditLog.find({}).sort({ ts: -1, _id: -1 }).limit(5000).lean();

    await appendAuditLog({
      action: "audit.exported",
      outcome: "success",
      actorAdminId: req.adminUser._id,
      ip: req.adminClientIp,
      deviceId: String(req.adminDevice._id),
      meta: { format, rowCount: logs.length },
    });

    if (format === "json") {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="rockgpt-audit-log.json"');
      return res.send(JSON.stringify(logs, null, 2));
    }

    const header = "timestamp,action,outcome,ip,deviceId,targetType,targetId,reason";
    const rows = logs.map((l) =>
      [
        l.ts ? new Date(l.ts).toISOString() : "",
        l.action,
        l.outcome,
        l.ip,
        l.deviceId,
        l.targetType,
        l.targetId,
        l.reason,
      ]
        .map(escapeCsvCell)
        .join(",")
    );
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="rockgpt-audit-log.csv"');
    return res.send([header, ...rows].join("\n"));
  });

  // Encrypted backup trigger (Step-up TOTP required)
  router.post("/backup", requireFreshTotpStepUp, async (req, res) => {
    try {
      const backup = await createEncryptedBackup({ verifyRoundTrip: true });
      await appendAuditLog({
        action: "backup.created",
        outcome: "success",
        actorAdminId: req.adminUser._id,
        ip: req.adminClientIp,
        deviceId: String(req.adminDevice._id),
        meta: { fileName: backup.fileName, sizeBytes: backup.sizeBytes },
      });
      return res.json({
        ok: true,
        backup: {
          fileName: backup.fileName,
          sizeBytes: backup.sizeBytes,
          createdAt: backup.createdAt,
          counts: backup.counts,
        },
      });
    } catch {
      return res.status(500).json({ error: "Backup creation failed." });
    }
  });

  return router;
}
