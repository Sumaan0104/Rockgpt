import AppConfig from "../models/AppConfig.js";
import Announcement from "../models/Announcement.js";
import { decryptSecret } from "./crypto.js";

const CACHE_TTL_MS = 5000;
let cachedConfig = null;
let cachedConfigAt = 0;

let cachedAnnouncements = null;
let cachedAnnouncementsAt = 0;

const DEFAULT_CONFIG = {
  model: "openai/gpt-oss-20b",
  systemPromptOverride: "",
  temperature: 0.4,
  maxTokens: 4096,
  globalRateLimitPerMin: 200,
  userDailyLimit: 500,
  guestDailyLimit: 100,
  maintenanceMode: false,
  maintenanceMessage:
    "RockGPT is currently undergoing scheduled maintenance. Please check back shortly.",
  features: {
    webSearch: true,
    vision: true,
    pdf: true,
    voice: true,
    googleAuth: true,
    signup: true,
  },
  monthlyBudgetUsd: 25,
  spendingAlertThresholdUsd: 15,
};

export function invalidateRuntimeConfigCache() {
  cachedConfig = null;
  cachedConfigAt = 0;
  cachedAnnouncements = null;
  cachedAnnouncementsAt = 0;
}

export async function getRuntimeConfig() {
  const now = Date.now();
  if (cachedConfig && now - cachedConfigAt < CACHE_TTL_MS) {
    return cachedConfig;
  }

  try {
    const doc = await AppConfig.findOne({ singletonKey: "GLOBAL" }).lean();
    if (!doc) {
      cachedConfig = { ...DEFAULT_CONFIG };
      cachedConfigAt = now;
      return cachedConfig;
    }

    let groqApiKeyOverride = "";
    let geminiApiKeyOverride = "";
    try {
      if (doc.encryptedProviderKeys?.groqEnc) {
        groqApiKeyOverride = decryptSecret(doc.encryptedProviderKeys.groqEnc);
      }
      if (doc.encryptedProviderKeys?.geminiEnc) {
        geminiApiKeyOverride = decryptSecret(doc.encryptedProviderKeys.geminiEnc);
      }
    } catch {
      // Ignore corrupt key decryption failure; fall back cleanly to env var
    }

    cachedConfig = {
      model: doc.model || DEFAULT_CONFIG.model,
      systemPromptOverride: doc.systemPromptOverride || "",
      temperature:
        typeof doc.temperature === "number" ? doc.temperature : DEFAULT_CONFIG.temperature,
      maxTokens:
        typeof doc.maxTokens === "number" ? doc.maxTokens : DEFAULT_CONFIG.maxTokens,
      globalRateLimitPerMin:
        doc.globalRateLimitPerMin ?? DEFAULT_CONFIG.globalRateLimitPerMin,
      userDailyLimit: doc.userDailyLimit ?? DEFAULT_CONFIG.userDailyLimit,
      guestDailyLimit: doc.guestDailyLimit ?? DEFAULT_CONFIG.guestDailyLimit,
      maintenanceMode: Boolean(doc.maintenanceMode),
      maintenanceMessage:
        doc.maintenanceMessage || DEFAULT_CONFIG.maintenanceMessage,
      features: {
        ...DEFAULT_CONFIG.features,
        ...(doc.features || {}),
      },
      monthlyBudgetUsd: doc.monthlyBudgetUsd ?? DEFAULT_CONFIG.monthlyBudgetUsd,
      spendingAlertThresholdUsd:
        doc.spendingAlertThresholdUsd ?? DEFAULT_CONFIG.spendingAlertThresholdUsd,
      groqApiKeyOverride,
      geminiApiKeyOverride,
      keyMetadata: Array.isArray(doc.keyMetadata) ? doc.keyMetadata : [],
    };
    cachedConfigAt = now;
    return cachedConfig;
  } catch {
    return cachedConfig || { ...DEFAULT_CONFIG };
  }
}

export async function getActiveAnnouncements() {
  const now = Date.now();
  if (cachedAnnouncements && now - cachedAnnouncementsAt < CACHE_TTL_MS) {
    return cachedAnnouncements;
  }
  try {
    const nowDate = new Date(now);
    const list = await Announcement.find({
      isActive: true,
      $and: [
        { $or: [{ startsAt: null }, { startsAt: { $lte: nowDate } }] },
        { $or: [{ endsAt: null }, { endsAt: { $gte: nowDate } }] },
      ],
    })
      .sort({ createdAt: -1 })
      .limit(5)
      .select("_id title message severity dismissible startsAt endsAt createdAt")
      .lean();

    cachedAnnouncements = list.map((a) => ({
      id: String(a._id),
      title: String(a.title || ""),
      message: String(a.message || ""),
      severity: a.severity || "info",
      dismissible: a.dismissible !== false,
      startsAt: a.startsAt,
      endsAt: a.endsAt,
    }));
    cachedAnnouncementsAt = now;
    return cachedAnnouncements;
  } catch {
    return [];
  }
}
