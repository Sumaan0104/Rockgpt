import mongoose from "mongoose";

const adminPendingChallengeSchema = new mongoose.Schema(
  {
    tokenHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    adminId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AdminUser",
      required: true,
    },
    deviceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AdminDevice",
      required: true,
    },
    ip: {
      type: String,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    consumedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

adminPendingChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 3600 });

const AdminPendingChallenge =
  mongoose.models.AdminPendingChallenge ||
  mongoose.model("AdminPendingChallenge", adminPendingChallengeSchema);
export default AdminPendingChallenge;
