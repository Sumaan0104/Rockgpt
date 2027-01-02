import type { LanguageModelV3GenerateResult } from "@ai-sdk/provider";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV3 } from "ai/test";

const mockUsage = {
  inputTokens: { cacheRead: 0, cacheWrite: 0, noCache: 10, total: 10 },
  outputTokens: { reasoning: 0, text: 20, total: 20 },
};

const mockFinishReason = { raw: undefined, unified: "stop" as const };

function getResponseChunksByPrompt(
  _prompt: unknown,
  includeReasoning = false
) {
  return [
    ...(includeReasoning
      ? [
          { id: "r1", type: "reasoning-start" as const },
          { delta: "Thinking...", id: "r1", type: "reasoning-delta" as const },
          { id: "r1", type: "reasoning-end" as const },
        ]
      : []),
    { id: "1", type: "text-start" as const },
    { delta: "Hello, world!", id: "1", type: "text-delta" as const },
    { id: "1", type: "text-end" as const },
    {
      finishReason: mockFinishReason,
      type: "finish" as const,
      usage: mockUsage,
    },
  ];
}

const mockGenerateResult: LanguageModelV3GenerateResult = {
  content: [{ text: "Hello, world!", type: "text" }],
  finishReason: mockFinishReason,
  usage: mockUsage,
  warnings: [],
};

const titleGenerateResult: LanguageModelV3GenerateResult = {
  content: [{ text: "This is a test title", type: "text" }],
  finishReason: mockFinishReason,
  usage: mockUsage,
  warnings: [],
};

export const chatModel = new MockLanguageModelV3({
  doGenerate: mockGenerateResult,
  doStream: async ({ prompt }) => ({
    stream: simulateReadableStream({
      chunkDelayInMs: 500,
      chunks: getResponseChunksByPrompt(prompt),
      initialDelayInMs: 1000,
    }),
  }),
});

export const reasoningModel = new MockLanguageModelV3({
  doGenerate: mockGenerateResult,
  doStream: async ({ prompt }) => ({
    stream: simulateReadableStream({
      chunkDelayInMs: 500,
      chunks: getResponseChunksByPrompt(prompt, true),
      initialDelayInMs: 1000,
    }),
  }),
});

export const titleModel = new MockLanguageModelV3({
  doGenerate: titleGenerateResult,
  doStream: async () => ({
    stream: simulateReadableStream({
      chunkDelayInMs: 500,
      chunks: [
        { id: "1", type: "text-start" as const },
        { delta: "This is a test title", id: "1", type: "text-delta" as const },
        { id: "1", type: "text-end" as const },
        {
          finishReason: mockFinishReason,
          type: "finish" as const,
          usage: mockUsage,
        },
      ],
      initialDelayInMs: 1000,
    }),
  }),
});
