import mongoose from "mongoose";

const requestMetricSchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      default: "guest",
      index: true,
    },
    chatId: {
      type: String,
      default: "",
    },
    provider: {
      type: String,
      enum: ["groq", "gemini", "cache", "none"],
      default: "groq",
    },
    model: {
      type: String,
      default: "",
      index: true,
    },
    mode: {
      type: String,
      enum: ["fast", "think", "deep"],
      default: "fast",
    },
    tokensIn: {
      type: Number,
      default: 0,
      min: 0,
    },
    tokensOut: {
      type: Number,
      default: 0,
      min: 0,
    },
    estimatedCostUsd: {
      type: Number,
      default: 0,
      min: 0,
    },
    latencyMs: {
      type: Number,
      default: 0,
      min: 0,
    },
    status: {
      type: String,
      enum: ["ok", "error", "stopped"],
      default: "ok",
      index: true,
    },
    errorCode: {
      type: String,
      default: "",
      maxlength: 120,
    },
    createdAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  { timestamps: false }
);

requestMetricSchema.index({ createdAt: -1 });
requestMetricSchema.index({ status: 1, createdAt: -1 });

const RequestMetric =
  mongoose.models.RequestMetric ||
  mongoose.model("RequestMetric", requestMetricSchema);
export default RequestMetric;
