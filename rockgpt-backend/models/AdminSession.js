import mongoose from "mongoose";

const adminSessionSchema = new mongoose.Schema(
  {
    sessionHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    adminId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AdminUser",
      required: true,
      index: true,
    },
    deviceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AdminDevice",
      required: true,
      index: true,
    },
    csrfSecret: {
      type: String,
      required: true,
    },
    ip: {
      type: String,
      default: "unknown",
    },
    userAgent: {
      type: String,
      default: "",
      maxlength: 300,
    },
    tokenVersion: {
      type: Number,
      default: 0,
    },
    lastActivityAt: {
      type: Date,
      default: Date.now,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    revokedAt: {
      type: Date,
      default: null,
      index: true,
    },
  },
  { timestamps: true }
);

adminSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 86400 });

const AdminSession =
  mongoose.models.AdminSession ||
  mongoose.model("AdminSession", adminSessionSchema);
export default AdminSession;
