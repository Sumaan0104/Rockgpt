import { NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, getSessionState, SESSION_COOKIE_NAME } from "@/lib/auth";
import { createChatStream, type StreamAttachment, type WebSource } from "@/lib/ai-stream";
import { inspectPdfAttachment, isPdfAttachment, type PdfInspectionResult } from "@/lib/pdf";
import { globalStore, type StoredMessage } from "@/lib/store";
import { proxyBackendRequest } from "@/lib/backend-auth";
import { generateUUID } from "@/lib/utils";
import { detectSecurityOrPersonalConcern, getClientIp, sanitizePayload } from "@/lib/security";

const postMessageSchema = z
  .object({
    content: z.string().max(40_000).optional().default(""),
    image: z.string().optional(),
    attachments: z.array(z.any()).max(8).optional(),
    fast: z.boolean().optional().default(false),
    mode: z.enum(["fast", "think", "deep"]).optional(),
    webSearch: z.boolean().optional().default(false),
    instructions: z.string().max(600).optional().default(""),
    isFirstTurn: z.boolean().optional().default(false),
  })
  .refine(
    (d) =>
      d.content.trim().length > 0 ||
      Boolean(d.image) ||
      (Array.isArray(d.attachments) && d.attachments.length > 0),
    { message: "Message content or attachment is required" }
  );

export const activeGenerations = new Map<string, { abort: () => void; text: string }>();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const clientIp = getClientIp(request);

  // Per-IP burst flood protection (DDoS mitigation)
  const ipRateLimit = checkRateLimit(`msg:ip:${clientIp}`, 90, 60_000);
  if (!ipRateLimit.allowed) {
    return NextResponse.json(
      { error: { code: "rate_limited", message: "Slow down a moment" } },
      { status: 429, headers: { "Retry-After": String(ipRateLimit.retryAfter ?? 60) } }
    );
  }

  // Enforce server-side 3-minute free guest session expiry & user session resolution
  const sessionState = await getSessionState(true);
  const user = sessionState.user;

  if (!user) {
    return NextResponse.json(
      { error: { code: "unauthorized", message: "Not authenticated" } },
      { status: 401 }
    );
  }

  if (sessionState.isGuest && sessionState.guestExpired) {
    return NextResponse.json(
      {
        error: {
          code: "guest_expired",
          message: "Your free session has ended. Please sign in or create an account to continue chatting.",
        },
        guestExpired: true,
      },
      { status: 403 }
    );
  }

  const { id: chatId } = await params;

  const userRateLimit = checkRateLimit(`msg:${user.id}`, 60, 60_000);
  if (!userRateLimit.allowed) {
    return NextResponse.json(
      { error: { code: "rate_limited", message: "Slow down a moment" } },
      { status: 429, headers: { "Retry-After": String(userRateLimit.retryAfter ?? 60) } }
    );
  }

  let content: string;
  let image: string | undefined;
  let attachments: StreamAttachment[] | undefined;
  let fast = false;
  let mode: "fast" | "think" | "deep" = "fast";
  let webSearch = false;
  let instructions = "";
  let isFirstTurn = false;

  try {
    const rawJson = await request.json();
    const json = sanitizePayload(rawJson);
    const parsed = postMessageSchema.parse(json);
    content = parsed.content.trim();
    image = parsed.image;
    attachments = parsed.attachments;
    mode = parsed.mode ?? (parsed.fast ? "fast" : "think");
    fast = mode === "fast";
    webSearch = Boolean(parsed.webSearch);
    instructions = parsed.instructions;
    isFirstTurn = parsed.isFirstTurn;
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: { code: "invalid_input", message: err.issues[0]?.message ?? "Invalid message" } },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: { code: "bad_request", message: "Malformed request" } },
      { status: 400 }
    );
  }

  let chat = globalStore.getChat(chatId);
  if (chat && chat.user_id !== user.id) {
    return NextResponse.json(
      { error: { code: "forbidden", message: "You do not have permission to post to this chat" } },
      { status: 403 }
    );
  }

  const isAuthenticatedUser = !user.email.startsWith("guest-");

  // Hydrate existing multi-turn conversation from MongoDB when Lambda instance doesn't have it cached
  if (!chat && isAuthenticatedUser && !isFirstTurn) {
    try {
      const hydrateRes = await proxyBackendRequest(`/api/chats/${chatId}`, {
        method: "GET",
        user,
        timeoutMs: 3000,
        clientIp,
      });
      if (hydrateRes.ok && hydrateRes.data) {
        const hData = hydrateRes.data;
        chat = globalStore.saveChat({
          id: hData.id || hData._id || chatId,
          user_id: user.id,
          title: hData.title || (content || attachments?.[0]?.name || "Conversation").slice(0, 42),
          mode: "chat",
          created_at: hData.createdAt ? new Date(hData.createdAt) : new Date(),
          updated_at: hData.updatedAt ? new Date(hData.updatedAt) : new Date(),
        });
        for (const m of hData.messages || []) {
          globalStore.saveMessage({
            id: m.id || m._id || generateUUID(),
            chat_id: chatId,
            role: m.role,
            content: typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? ""),
            attachments: m.attachments || (m.attachment ? [m.attachment] : []),
            feedback: m.feedback ?? null,
            created_at: m.createdAt ? new Date(m.createdAt) : new Date(),
          });
        }
      }
    } catch {}
  }

  if (!chat) {
    chat = globalStore.saveChat({
      id: chatId,
      user_id: user.id,
      title: (content || attachments?.[0]?.name || "Image Analysis").slice(0, 42),
      mode: "chat",
      created_at: new Date(),
      updated_at: new Date(),
    });
  }

  const inspectedAttachments: StreamAttachment[] = [];
  const pdfErrors: string[] = [];

  if (Array.isArray(attachments) && attachments.length > 0) {
    const results = await Promise.all(
      attachments.map(async (att): Promise<{ streamAtt: StreamAttachment; pdfRes?: PdfInspectionResult }> => {
        if (isPdfAttachment(att)) {
          const pdfRes = await inspectPdfAttachment(att, content);
          if (!pdfRes.ok) {
            return { streamAtt: att, pdfRes };
          }
          return {
            streamAtt: {
              ...att,
              name: pdfRes.name,
              type: "application/pdf",
              size: pdfRes.byteSize,
              text: pdfRes.formattedText,
              historyText: pdfRes.historyExcerpt,
              pdfInspected: true,
              pdfMeta: {
                totalPages: pdfRes.totalPages,
                isLikelyScanned: pdfRes.isLikelyScanned,
                needsMultimodal: pdfRes.needsMultimodal,
                nonWsChars: pdfRes.nonWsChars,
                truncated: pdfRes.truncated,
                base64Data: pdfRes.base64Data,
              },
            },
            pdfRes,
          };
        }
        return { streamAtt: att };
      })
    );

    for (const item of results) {
      if (item.pdfRes && !item.pdfRes.ok) {
        pdfErrors.push(item.pdfRes.error);
      } else {
        inspectedAttachments.push(item.streamAtt);
      }
    }
  }

  const storedAttachments = inspectedAttachments.map((a) => {
    const isPdf = isPdfAttachment(a);
    const rawUrl = String(a?.url || a?.dataUrl || "");
    const storedText = a?.historyText || (a?.text ? String(a.text).slice(0, 8000) : "");
    return {
      name: a?.name || "",
      type: a?.type || "",
      url: isPdf && rawUrl.startsWith("data:") ? "" : rawUrl,
      ...(storedText ? { text: storedText } : {}),
      ...(a?.size ? { size: a.size } : {}),
    };
  });

  globalStore.saveMessage({
    id: generateUUID(),
    chat_id: chatId,
    role: "user",
    content,
    image,
    attachments: storedAttachments,
    created_at: new Date(),
  });

  const userSavePromise = isAuthenticatedUser && pdfErrors.length === 0
    ? proxyBackendRequest(`/api/chats/${chatId}/messages`, {
        method: "POST",
        user,
        body: { role: "user", content, image, attachments: storedAttachments },
        timeoutMs: 8000,
        clientIp,
      })
    : null;

  const encoder = new TextEncoder();
  let aborted = false;

  const stream = new ReadableStream({
    async start(controller) {
      const abortController = new AbortController();
      const generationRecord = {
        abort: () => {
          aborted = true;
          abortController.abort();
        },
        text: "",
        sources: [] as WebSource[],
        status: "complete" as "complete" | "stopped" | "error",
      };
      activeGenerations.set(chatId, generationRecord);
      const reqStartedAt = Date.now();
      let timingInfo: { searchMs?: number; firstTokenMs?: number; model?: string } = {};

      try {
        controller.enqueue(
          encoder.encode(`event: start\ndata: ${JSON.stringify({ chat_id: chatId })}\n\n`)
        );

        // Fail honestly if any uploaded PDF failed validation/parsing (corrupt, encrypted, oversized)
        if (pdfErrors.length > 0) {
          const errMsg = `**Unable to read PDF attachment:**\n${pdfErrors.map((e) => `- ${e}`).join("\n")}`;
          generationRecord.text = errMsg;
          generationRecord.status = "error";
          controller.enqueue(encoder.encode(`event: delta\ndata: ${JSON.stringify({ chunk: errMsg })}\n\n`));
          controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify({ message_id: generateUUID() })}\n\n`));
          return;
        }

        // Security & Personal Privacy Guardrail check before LLM invocation
        const securityRefusal = detectSecurityOrPersonalConcern(content);
        if (securityRefusal) {
          generationRecord.text = securityRefusal;
          const parts = securityRefusal.split(/(\s+)/);
          for (const chunk of parts) {
            if (aborted) break;
            if (!chunk) continue;
            controller.enqueue(encoder.encode(`event: delta\ndata: ${JSON.stringify({ chunk })}\n\n`));
          }
        } else {
          const rawHistory = globalStore.getMessages(chatId).slice(-16);
          const prevMessages = rawHistory.map((m: StoredMessage, idx: number) => {
            const isLastStored = idx === rawHistory.length - 1;
            let textContent = m.content || "";
            if (!isLastStored && Array.isArray(m.attachments)) {
              for (const att of m.attachments) {
                if (att?.text && String(att.text).trim()) {
                  textContent += `\n\n[Prior Attachment Context — ${att.name || "document"}]:\n${String(att.text).slice(0, 2800)}`;
                }
              }
            }
            return {
              role: m.role as "user" | "assistant",
              content: textContent,
            };
          });

          let lastStatusLabel = "";
          const textStream = await createChatStream({
            messages: prevMessages.length
              ? prevMessages
              : [{ role: "user", content: content || "Analyze this attachment." }],
            user: {
              id: user.id,
              email: user.email,
              name: user.name || "User",
              backend_token: (user as any).backend_token || null,
            },
            chatId,
            fast,
            mode,
            webSearch,
            instructions,
            image,
            attachments: inspectedAttachments,
            onStatus: (label) => {
              if (aborted || !label || label === lastStatusLabel) return;
              lastStatusLabel = label;
              try {
                controller.enqueue(encoder.encode(`event: status\ndata: ${JSON.stringify({ label })}\n\n`));
              } catch {}
            },
            onSources: (srcs) => {
              if (aborted || !srcs?.length) return;
              generationRecord.sources = srcs;
              try {
                controller.enqueue(encoder.encode(`event: sources\ndata: ${JSON.stringify({ sources: srcs })}\n\n`));
              } catch {}
            },
            onTiming: (t) => {
              timingInfo = { ...timingInfo, ...t };
            },
          });

          for await (const chunk of textStream) {
            if (aborted) {
              generationRecord.status = "stopped";
              break;
            }
            generationRecord.text += chunk;
            try {
              controller.enqueue(
                encoder.encode(`event: delta\ndata: ${JSON.stringify({ chunk })}\n\n`)
              );
            } catch {
              aborted = true;
              generationRecord.status = "stopped";
              break;
            }
          }
        }

        // Ensure parallel user message save finished before assistant save
        let userSaveAllowed = true;
        if (userSavePromise) {
          const userSaveRes = await userSavePromise;
          if (!userSaveRes.ok && (userSaveRes.status === 401 || userSaveRes.status === 403 || userSaveRes.status === 404)) {
            userSaveAllowed = false;
            controller.enqueue(
              encoder.encode(
                `event: error\ndata: ${JSON.stringify({
                  message: userSaveRes.data?.error || "Conversation access denied.",
                })}\n\n`
              )
            );
          }
        }

        // Persist assistant message EVEN IF stopped or errored midway
        const finalText = generationRecord.text.trim();
        if (finalText && userSaveAllowed) {
          let assistantMsgId = generateUUID();
          const finalStatus = aborted ? "stopped" : generationRecord.status;
          const approxTokIn = Math.max(1, Math.ceil(content.length / 4));
          const approxTokOut = Math.max(1, Math.ceil(finalText.length / 4));

          if (!user.email.startsWith("guest-")) {
            try {
              const saved = await proxyBackendRequest(`/api/chats/${chatId}/messages`, {
                method: "POST",
                user,
                body: {
                  role: "assistant",
                  content: finalText,
                  sources: generationRecord.sources,
                  status: finalStatus,
                  model: timingInfo.model || (mode === "deep" ? "openai/gpt-oss-120b" : "openai/gpt-oss-20b"),
                  tokensIn: approxTokIn,
                  tokensOut: approxTokOut,
                  latencyMs: Date.now() - reqStartedAt,
                },
                timeoutMs: 8000,
                clientIp,
              });
              if (saved.ok && (saved.data?.id || saved.data?._id)) {
                assistantMsgId = saved.data.id || saved.data._id;
              }
            } catch {}
          }

          globalStore.saveMessage({
            id: assistantMsgId,
            chat_id: chatId,
            role: "assistant",
            content: finalText,
            feedback: null,
            tokens_out: Math.ceil(finalText.length / 4),
            created_at: new Date(),
          });

          if (!aborted) {
            try {
              controller.enqueue(
                encoder.encode(`event: done\ndata: ${JSON.stringify({ message_id: assistantMsgId })}\n\n`)
              );
            } catch {}
          }
        }

        console.log(
          `[VERCEL CHAT TIMINGS] mode=${mode} webSearch=${webSearch} searchMs=${timingInfo.searchMs ?? 0} firstTokenMs=${timingInfo.firstTokenMs ?? Date.now() - reqStartedAt} totalMs=${Date.now() - reqStartedAt} model=${timingInfo.model || "n/a"} sources=${generationRecord.sources.length}`
        );
      } catch (streamErr) {
        generationRecord.status = "error";
        console.error("Stream generation error:", streamErr);
        // Save any partial response before reporting error
        const partial = generationRecord.text.trim();
        if (partial && !user.email.startsWith("guest-")) {
          proxyBackendRequest(`/api/chats/${chatId}/messages`, {
            method: "POST",
            user,
            body: {
              role: "assistant",
              content: partial,
              sources: generationRecord.sources,
              status: "error",
            },
            timeoutMs: 6000,
            clientIp,
          }).catch(() => {});
        }
        try {
          controller.enqueue(
            encoder.encode(`event: error\ndata: ${JSON.stringify({ message: "Generation failed" })}\n\n`)
          );
        } catch {}
      } finally {
        activeGenerations.delete(chatId);
        try {
          controller.close();
        } catch {}
      }
    },
  });

  const headers = new Headers({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });

  if (sessionState.newCookieToken) {
    const expDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toUTCString();
    const secFlag = process.env.NODE_ENV === "production" ? "; Secure" : "";
    headers.set(
      "Set-Cookie",
      `${SESSION_COOKIE_NAME}=${sessionState.newCookieToken}; Path=/; HttpOnly; SameSite=Lax; Expires=${expDate}${secFlag}`
    );
  }

  return new Response(stream, { headers });
}
