import mongoose from "mongoose";

const keyMetaSchema = new mongoose.Schema(
  {
    provider: { type: String, required: true },
    label: { type: String, default: "" },
    last4: { type: String, default: "" },
    rotatedAt: { type: Date, default: Date.now },
    rotatedBy: { type: String, default: "admin" },
  },
  { _id: false }
);

const appConfigSchema = new mongoose.Schema(
  {
    singletonKey: {
      type: String,
      default: "GLOBAL",
      unique: true,
      immutable: true,
    },
    model: {
      type: String,
      default: "openai/gpt-oss-20b",
      trim: true,
    },
    systemPromptOverride: {
      type: String,
      default: "",
      maxlength: 12000,
    },
    temperature: {
      type: Number,
      default: 0.4,
      min: 0,
      max: 1.5,
    },
    maxTokens: {
      type: Number,
      default: 4096,
      min: 128,
      max: 16384,
    },
    globalRateLimitPerMin: {
      type: Number,
      default: 200,
      min: 10,
      max: 10000,
    },
    userDailyLimit: {
      type: Number,
      default: 500,
      min: 1,
      max: 100000,
    },
    guestDailyLimit: {
      type: Number,
      default: 100,
      min: 0,
      max: 10000,
    },
    maintenanceMode: {
      type: Boolean,
      default: false,
    },
    maintenanceMessage: {
      type: String,
      default: "RockGPT is currently undergoing scheduled maintenance. Please check back shortly.",
      maxlength: 500,
    },
    features: {
      webSearch: { type: Boolean, default: true },
      vision: { type: Boolean, default: true },
      pdf: { type: Boolean, default: true },
      voice: { type: Boolean, default: true },
      googleAuth: { type: Boolean, default: true },
      signup: { type: Boolean, default: true },
    },
    monthlyBudgetUsd: {
      type: Number,
      default: 25,
      min: 0,
      max: 1000000,
    },
    spendingAlertThresholdUsd: {
      type: Number,
      default: 15,
      min: 0,
      max: 1000000,
    },
    encryptedProviderKeys: {
      groqEnc: { type: String, default: "" },
      geminiEnc: { type: String, default: "" },
    },
    keyMetadata: {
      type: [keyMetaSchema],
      default: [],
    },
  },
  { timestamps: true }
);

const AppConfig =
  mongoose.models.AppConfig || mongoose.model("AppConfig", appConfigSchema);
export default AppConfig;
