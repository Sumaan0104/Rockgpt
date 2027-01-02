import mongoose from "mongoose";

const adminDeviceSchema = new mongoose.Schema(
  {
    cookieHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    label: {
      type: String,
      default: "Trusted Browser",
      maxlength: 100,
    },
    userAgent: {
      type: String,
      default: "",
      maxlength: 300,
    },
    enrolledIp: {
      type: String,
      default: "unknown",
    },
    lastSeenIp: {
      type: String,
      default: "unknown",
    },
    lastSeenAt: {
      type: Date,
      default: Date.now,
    },
    revokedAt: {
      type: Date,
      default: null,
      index: true,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
  },
  { timestamps: true }
);

const AdminDevice =
  mongoose.models.AdminDevice ||
  mongoose.model("AdminDevice", adminDeviceSchema);
export default AdminDevice;
