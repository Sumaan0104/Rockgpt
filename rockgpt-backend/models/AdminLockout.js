import mongoose from "mongoose";

const adminLockoutSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    targetType: {
      type: String,
      enum: ["ip", "device"],
      required: true,
      index: true,
    },
    targetValue: {
      type: String,
      required: true,
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    inFlight: {
      type: Number,
      default: 0,
      min: 0,
    },
    inFlightSince: {
      type: Date,
      default: null,
    },
    lockedUntil: {
      type: Date,
      default: null,
      index: true,
    },
    lastFailedAt: {
      type: Date,
      default: null,
    },
    lastAttemptIp: {
      type: String,
      default: "",
    },
    evaluationsCount: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

const AdminLockout =
  mongoose.models.AdminLockout ||
  mongoose.model("AdminLockout", adminLockoutSchema);
export default AdminLockout;
