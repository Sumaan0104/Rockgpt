import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    passwordHash: {
      type: String,
      default: null,
    },
    password: {
      type: String,
      default: null,
    },
    googleId: {
      type: String,
      default: null,
    },
    twoFactorEnabled: {
      type: Boolean,
      default: false,
    },
    isVerified: {
      type: Boolean,
      default: false,
    },
    plan: {
      type: String,
      lowercase: true,
      enum: ["free", "plus", "pro", "Free", "Plus", "Pro"],
      default: "free",
    },
    planExpiresAt: {
      type: Date,
      default: null,
    },
    totpSecret: {
      type: String,
      default: null,
    },
    is2faEnabled: {
      type: Boolean,
      default: false,
    },
    failedOtpAttempts: {
      type: Number,
      default: 0,
    },
    lockedUntil: {
      type: Date,
      default: null,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    isSuspended: {
      type: Boolean,
      default: false,
      index: true,
    },
    suspendedReason: {
      type: String,
      default: "",
      maxlength: 300,
    },
    suspendedAt: {
      type: Date,
      default: null,
    },
    dailyLimitOverride: {
      type: Number,
      default: null,
      min: 0,
      max: 100000,
    },
    tokenVersion: {
      type: Number,
      default: 0,
    },
    settings: {
      instructions: {
        type: String,
        maxlength: 600,
        default: "",
      },
      fast: {
        type: Boolean,
        default: true,
      },
      mode: {
        type: String,
        enum: ["fast", "think", "deep"],
        default: "fast",
      },
      textSize: {
        type: String,
        enum: ["s", "m", "l"],
        default: "m",
      },
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

const User = mongoose.models.User || mongoose.model("User", userSchema);
export default User;
