import mongoose from "mongoose";

const adminAuditLogSchema = new mongoose.Schema(
  {
    ts: {
      type: Date,
      default: Date.now,
      index: true,
      immutable: true,
    },
    action: {
      type: String,
      required: true,
      index: true,
      immutable: true,
    },
    outcome: {
      type: String,
      enum: ["success", "failure", "blocked"],
      required: true,
      index: true,
      immutable: true,
    },
    actorAdminId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AdminUser",
      default: null,
      immutable: true,
    },
    ip: {
      type: String,
      default: "unknown",
      immutable: true,
    },
    deviceId: {
      type: String,
      default: "",
      immutable: true,
    },
    targetType: {
      type: String,
      default: "",
      immutable: true,
    },
    targetId: {
      type: String,
      default: "",
      immutable: true,
    },
    reason: {
      type: String,
      default: "",
      maxlength: 500,
      immutable: true,
    },
    meta: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
      immutable: true,
    },
    prevHash: {
      type: String,
      default: "",
      immutable: true,
    },
    entryHash: {
      type: String,
      default: "",
      immutable: true,
    },
  },
  {
    timestamps: false,
    versionKey: false,
  }
);

function rejectMutation() {
  throw new Error("AdminAuditLog is append-only and cannot be modified or deleted.");
}

adminAuditLogSchema.pre(
  ["updateOne", "updateMany", "findOneAndUpdate", "deleteOne", "deleteMany", "findOneAndDelete"],
  rejectMutation
);

adminAuditLogSchema.index({ action: 1, ts: -1 });

const AdminAuditLog =
  mongoose.models.AdminAuditLog ||
  mongoose.model("AdminAuditLog", adminAuditLogSchema);
export default AdminAuditLog;
