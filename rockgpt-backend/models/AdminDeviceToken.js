import mongoose from "mongoose";

const adminDeviceTokenSchema = new mongoose.Schema(
  {
    tokenHash: {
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
    expiresAt: {
      type: Date,
      required: true,
    },
    usedAt: {
      type: Date,
      default: null,
    },
    createdBy: {
      type: String,
      default: "cli",
    },
  },
  { timestamps: true }
);

adminDeviceTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 86400 });

const AdminDeviceToken =
  mongoose.models.AdminDeviceToken ||
  mongoose.model("AdminDeviceToken", adminDeviceTokenSchema);
export default AdminDeviceToken;
