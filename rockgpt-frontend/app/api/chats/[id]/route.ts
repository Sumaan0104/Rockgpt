import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { globalStore } from "@/lib/store";
import { proxyBackendRequest } from "@/lib/backend-auth";
import { getClientIp } from "@/lib/security";

const patchChatSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  project_id: z.string().uuid().nullable().optional(),
  pinned: z.boolean().optional(),
});

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser(false);
  if (!user) {
    return NextResponse.json(
      { error: { code: "unauthorized", message: "Not authenticated" } },
      { status: 401 }
    );
  }

  const { id } = await params;
  const clientIp = getClientIp(request);

  // 1. Fetch from persistent MongoDB Atlas via Backend (for authenticated accounts)
  if (!user.email.startsWith("guest-")) {
    const backendResult = await proxyBackendRequest(`/api/chats/${id}`, {
      method: "GET",
      user,
      clientIp,
    });

    if (backendResult.ok && backendResult.data) {
      const data = backendResult.data;
      const chat = {
        id: data.id || data._id || id,
        title: data.title || "Untitled Conversation",
        user_id: user.id,
        project_id: null,
        mode: "chat" as const,
        created_at: data.createdAt ? new Date(data.createdAt) : new Date(),
        updated_at: data.updatedAt ? new Date(data.updatedAt) : new Date(),
      };
      const messages = (data.messages || []).map((m: any) => {
        const atts = m.attachments || (m.attachment ? [m.attachment] : []);
        const imgUrl = m.image || (atts.find((a: any) => a.type?.startsWith("image/") || /\.(png|jpe?g|webp|gif|svg)/i.test(a.url || a.name || ""))?.url) || (atts[0]?.url);
        return {
          id: m.id || m._id,
          chat_id: id,
          role: m.role,
          content: typeof m.content === "string" ? m.content : (m.content ? JSON.stringify(m.content) : ""),
          image: imgUrl || undefined,
          attachments: atts,
          sources: Array.isArray(m.sources) ? m.sources : [],
          feedback: m.feedback ?? null,
          created_at: m.createdAt ? new Date(m.createdAt) : new Date(),
        };
      });

      // Cache locally
      globalStore.saveChat(chat);
      messages.forEach((m: any) => globalStore.saveMessage(m));

      return NextResponse.json({
        chat,
        messages,
      });
    }

    if (backendResult.status === 401) {
      return NextResponse.json(
        { error: { code: "unauthorized", message: "Session expired. Please sign in again." } },
        { status: 401 }
      );
    }

    if (backendResult.status === 403 || backendResult.status === 404) {
      return NextResponse.json(
        { error: { code: "not_found", message: "Chat not found" } },
        { status: 404 }
      );
    }

    if (backendResult.status !== 503) {
      return NextResponse.json(
        { error: { code: "backend_error", message: backendResult.data?.error || "Failed to load chat." } },
        { status: backendResult.status || 502 }
      );
    }
  }

  // 2. Fallback to local store for guests or when backend is unreachable (503)
  const chat = globalStore.getChat(id);
  if (!chat) {
    return NextResponse.json(
      { error: { code: "not_found", message: "Chat not found" } },
      { status: 404 }
    );
  }

  if (chat.user_id !== user.id) {
    return NextResponse.json(
      { error: { code: "forbidden", message: "You do not have permission to access this chat" } },
      { status: 403 }
    );
  }

  const chatMessages = globalStore.getMessages(id);
  return NextResponse.json({
    chat,
    messages: chatMessages,
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser(false);
  if (!user) {
    return NextResponse.json(
      { error: { code: "unauthorized", message: "Not authenticated" } },
      { status: 401 }
    );
  }

  const { id } = await params;

  try {
    const json = await request.json().catch(() => ({}));
    const parsed = patchChatSchema.parse(json);

    // 1. Rename or Pin in persistent MongoDB Atlas via Render Backend
    const patchBody: Record<string, any> = {};
    if (parsed.title !== undefined) patchBody.title = parsed.title;
    if (parsed.pinned !== undefined) patchBody.pinned = parsed.pinned;

    if (Object.keys(patchBody).length > 0 && !user.email.startsWith("guest-")) {
      const clientIp = getClientIp(request);
      const bRes = await proxyBackendRequest(`/api/chats/${id}`, {
        method: "PATCH",
        body: patchBody,
        user,
        clientIp,
      });
      if (!bRes.ok && bRes.status !== 503) {
        return NextResponse.json(
          { error: { code: "update_failed", message: bRes.data?.error || "Chat not found or permission denied" } },
          { status: bRes.status }
        );
      }
    }

    const chat = globalStore.getChat(id);
    if (chat) {
      if (parsed.title !== undefined) chat.title = parsed.title;
      if (parsed.project_id !== undefined) chat.project_id = parsed.project_id;
      if (parsed.pinned !== undefined) (chat as any).pinned = parsed.pinned;
      chat.updated_at = new Date();
    }

    return NextResponse.json({
      chat: chat || { id, title: parsed.title || "Updated chat", pinned: parsed.pinned },
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: { code: "invalid_input", message: err.issues[0]?.message ?? "Invalid input" } },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: { code: "server_error", message: "Failed to update chat" } },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser(false);
  if (!user) {
    return NextResponse.json(
      { error: { code: "unauthorized", message: "Not authenticated" } },
      { status: 401 }
    );
  }

  const { id } = await params;

  if (!user.email.startsWith("guest-")) {
    const clientIp = getClientIp(request);
    const bRes = await proxyBackendRequest(`/api/chats/${id}`, {
      method: "DELETE",
      user,
      clientIp,
    });
    if (!bRes.ok && bRes.status !== 503) {
      return NextResponse.json(
        { error: { code: "delete_failed", message: bRes.data?.error || "Chat not found or permission denied" } },
        { status: bRes.status }
      );
    }
  }

  globalStore.deleteChat(id);
  return NextResponse.json({ success: true, message: "Chat deleted successfully." });
}
