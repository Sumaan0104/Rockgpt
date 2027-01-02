import React, { useCallback, useEffect, useState } from "react";
import { Eye, Search } from "lucide-react";
import { adminFetch } from "../api";
import type { ConversationRow, OpenedConversation } from "../types";

export const ConversationsSection: React.FC<{ onNotify: (msg: string) => void }> = ({
  onNotify,
}) => {
  const [rows, setRows] = useState<ConversationRow[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [reportedOnly, setReportedOnly] = useState(false);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [reasonTarget, setReasonTarget] = useState<ConversationRow | null>(null);
  const [reasonInput, setReasonInput] = useState("");
  const [opened, setOpened] = useState<OpenedConversation | null>(null);
  const [opening, setOpening] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: "20",
        reported: String(reportedOnly),
        q,
      });
      const res = await adminFetch<{
        conversations: ConversationRow[];
        pagination: { totalPages: number };
      }>(`/conversations?${qs.toString()}`);
      setRows(res.conversations);
      setTotalPages(res.pagination.totalPages);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to load conversations");
    } finally {
      setLoading(false);
    }
  }, [page, reportedOnly, q, onNotify]);

  useEffect(() => {
    const t = window.setTimeout(() => load(), 160);
    return () => window.clearTimeout(t);
  }, [load]);

  const submitOpen = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reasonTarget || reasonInput.trim().length < 5) return;
    setOpening(true);
    try {
      const res = await adminFetch<OpenedConversation>(
        `/conversations/${reasonTarget.id}/open`,
        {
          method: "POST",
          body: { reason: reasonInput.trim() },
        }
      );
      setOpened(res);
      setReasonTarget(null);
      setReasonInput("");
      onNotify("Conversation inspection logged to audit trail");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not open conversation");
    } finally {
      setOpening(false);
    }
  };

  return (
    <div style={{ display: "grid", gap: 14 }} className="fade-in">
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <div style={{ position: "relative", flex: "1 1 240px" }}>
          <Search
            size={15}
            style={{ position: "absolute", left: 11, top: 11, color: "var(--muted)" }}
          />
          <input
            className="input"
            style={{ paddingLeft: 34 }}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder="Search conversations by title..."
            aria-label="Search conversations"
          />
        </div>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 7, fontSize: 13 }}>
          <input
            type="checkbox"
            checked={reportedOnly}
            onChange={(e) => {
              setReportedOnly(e.target.checked);
              setPage(1);
            }}
          />
          Reported only
        </label>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Title</th>
              <th>User</th>
              <th>Messages</th>
              <th>Status</th>
              <th>Updated</th>
              <th>Inspect</th>
            </tr>
          </thead>
          <tbody>
            {loading && rows.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>
                  Loading conversations...
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>
                  No conversations found.
                </td>
              </tr>
            ) : (
              rows.map((c) => (
                <tr key={c.id}>
                  <td style={{ fontWeight: 500 }}>{c.title}</td>
                  <td className="mono">{c.userEmail}</td>
                  <td className="mono">{c.messageCount}</td>
                  <td>
                    {c.reported ? (
                      <span className="badge badge-warn">Reported</span>
                    ) : (
                      <span className="badge">Normal</span>
                    )}
                  </td>
                  <td className="mono">
                    {c.lastMessageAt ? new Date(c.lastMessageAt).toLocaleString() : "—"}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setReasonTarget(c);
                        setReasonInput(c.reported ? `Reviewing report: ${c.reportReason}` : "");
                      }}
                    >
                      <Eye size={13} />
                      Open
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: 12.5, color: "var(--muted)" }}>
          Page {page} of {totalPages}
        </span>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className="btn btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </button>
          <button type="button" className="btn btn-sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
            Next
          </button>
        </div>
      </div>

      {reasonTarget && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Inspection reason required">
          <div className="modal-box fade-in">
            <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>Audit Reason Required</h3>
            <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--sub)" }}>
              Opening "{reasonTarget.title}" ({reasonTarget.userEmail}) is recorded permanently in the audit log.
            </p>
            <form onSubmit={submitOpen}>
              <input
                type="text"
                autoFocus
                required
                minLength={5}
                className="input"
                value={reasonInput}
                onChange={(e) => setReasonInput(e.target.value)}
                placeholder="Reason for inspecting this conversation (min 5 chars)..."
              />
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
                <button type="button" className="btn" onClick={() => setReasonTarget(null)} disabled={opening}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={opening || reasonInput.trim().length < 5}>
                  {opening ? "Logging & Opening..." : "Log Reason & Open"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {opened && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Conversation transcript">
          <div className="modal-box fade-in" style={{ maxWidth: 680, maxHeight: "85vh", display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 16 }}>{opened.conversation.title}</h3>
                <div className="mono" style={{ fontSize: 12, color: "var(--muted)" }}>
                  Owner: {opened.conversation.ownerEmail} · Plain-text safe render
                </div>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => setOpened(null)}>
                Close
              </button>
            </div>

            <div style={{ overflowY: "auto", display: "grid", gap: 10, paddingRight: 4 }}>
              {opened.messages.length === 0 ? (
                <div style={{ color: "var(--muted)", fontSize: 13 }}>No messages stored.</div>
              ) : (
                opened.messages.map((m) => (
                  <div
                    key={m.id}
                    className="card"
                    style={{
                      padding: 12,
                      background: m.role === "user" ? "var(--panel-alt)" : "var(--bg)",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "var(--muted)", marginBottom: 6 }}>
                      <span className="mono">{m.role.toUpperCase()}</span>
                      <span className="mono">
                        {m.model || "—"} · {m.tokensIn}/{m.tokensOut} tok ·{" "}
                        {m.createdAt ? new Date(m.createdAt).toLocaleString() : ""}
                      </span>
                    </div>
                    <pre
                      style={{
                        margin: 0,
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                        fontFamily: "var(--font)",
                        fontSize: 13,
                        lineHeight: 1.5,
                      }}
                    >
                      {m.content}
                    </pre>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
