import mongoose from "mongoose";

const messageSchema = new mongoose.Schema(
  {
    chatId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Chat",
      index: true,
    },
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      index: true,
    },
    role: {
      type: String,
      enum: ["user", "assistant", "system"],
      required: true,
    },
    content: {
      type: String,
      default: "",
    },
    attachments: [
      {
        name: { type: String, default: "" },
        type: { type: String, default: "" },
        url: { type: String, default: "" },
        text: { type: String, default: "" },
        size: { type: Number, default: 0 },
      },
    ],
    attachment: {
      name: { type: String, default: "" },
      kind: { type: String, default: "" },
      dataUrl: { type: String, default: "" },
    },
    feedback: {
      type: String,
      enum: ["up", "down", null],
      default: null,
    },
    sources: [
      {
        title: { type: String, default: "" },
        url: { type: String, default: "" },
        domain: { type: String, default: "" },
      },
    ],
    status: {
      type: String,
      enum: ["complete", "stopped", "error"],
      default: "complete",
    },
    model: {
      type: String,
      default: "",
    },
    tokensIn: {
      type: Number,
      default: 0,
    },
    tokensOut: {
      type: Number,
      default: 0,
    },
    estimatedCostUsd: {
      type: Number,
      default: 0,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
    strict: false,
  }
);

// Compound indexes for instant chronological message loading across both chatId and legacy conversationId
messageSchema.index({ chatId: 1, createdAt: 1 });
messageSchema.index({ conversationId: 1, createdAt: 1 });
messageSchema.index({ content: "text" });

const Message = mongoose.models.Message || mongoose.model("Message", messageSchema);
export default Message;
