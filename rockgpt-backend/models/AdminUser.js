import mongoose from "mongoose";

const recoveryCodeSchema = new mongoose.Schema(
  {
    hash: { type: String, required: true },
    usedAt: { type: Date, default: null },
  },
  { _id: false }
);

const adminUserSchema = new mongoose.Schema(
  {
    singletonKey: {
      type: String,
      default: "PRIMARY_ADMIN",
      unique: true,
      immutable: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: true,
    },
    totpSecretEnc: {
      type: String,
      required: true,
    },
    lastUsedTotpStep: {
      type: Number,
      default: null,
    },
    recoveryCodes: {
      type: [recoveryCodeSchema],
      default: [],
    },
    tokenVersion: {
      type: Number,
      default: 0,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

const AdminUser =
  mongoose.models.AdminUser || mongoose.model("AdminUser", adminUserSchema);
export default AdminUser;
