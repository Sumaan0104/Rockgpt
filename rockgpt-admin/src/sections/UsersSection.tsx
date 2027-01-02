import React, { useCallback, useEffect, useState } from "react";
import { ArrowUpDown, Search, Trash2, Ban, RotateCcw, LogOut } from "lucide-react";
import { adminFetch } from "../api";
import type { UserRow } from "../types";
import { ConfirmModal } from "../components/Modals";

interface UsersSectionProps {
  onRequireStepUp: (
    title: string,
    description: string,
    runner: (totpCode: string) => Promise<void>
  ) => void;
  onNotify: (msg: string) => void;
}

export const UsersSection: React.FC<UsersSectionProps> = ({
  onRequireStepUp,
  onNotify,
}) => {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");
  const [sortBy, setSortBy] = useState<"createdAt" | "lastLoginAt" | "email" | "name">("createdAt");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: "20",
        q,
        filter,
        sortBy,
        sortDir,
      });
      const res = await adminFetch<{
        users: UserRow[];
        pagination: { total: number; totalPages: number };
      }>(`/users?${qs.toString()}`);
      setUsers(res.users);
      setTotal(res.pagination.total);
      setTotalPages(res.pagination.totalPages);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load users");
    } finally {
      setLoading(false);
    }
  }, [page, q, filter, sortBy, sortDir]);

  useEffect(() => {
    const t = window.setTimeout(() => load(), 160);
    return () => window.clearTimeout(t);
  }, [load]);

  const toggleSort = (col: typeof sortBy) => {
    if (sortBy === col) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortBy(col);
      setSortDir("desc");
    }
    setPage(1);
  };

  const patchUser = async (
    u: UserRow,
    action: "suspend" | "restore" | "force_logout" | "set_limit",
    extra?: { reason?: string; dailyLimitOverride?: number | null }
  ) => {
    try {
      await adminFetch(`/users/${u.id}`, {
        method: "PATCH",
        body: { action, ...extra },
      });
      onNotify(`Updated ${u.email} (${action})`);
      load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Action failed");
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
            placeholder="Search by name or email..."
            aria-label="Search users"
          />
        </div>

        <select
          className="select"
          style={{ width: 170 }}
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setPage(1);
          }}
          aria-label="Filter users"
        >
          <option value="all">All Users ({total})</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="google">Google Sign-In</option>
          <option value="verified">Verified</option>
        </select>
      </div>

      {error && (
        <div className="card">
          <span className="badge badge-err">{error}</span>
        </div>
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>
                <button type="button" onClick={() => toggleSort("name")} style={{ all: "unset", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 5 }}>
                  Name <ArrowUpDown size={12} />
                </button>
              </th>
              <th>
                <button type="button" onClick={() => toggleSort("email")} style={{ all: "unset", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 5 }}>
                  Email <ArrowUpDown size={12} />
                </button>
              </th>
              <th>Status</th>
              <th>Chats / Msgs</th>
              <th>Daily Limit</th>
              <th>
                <button type="button" onClick={() => toggleSort("lastLoginAt")} style={{ all: "unset", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 5 }}>
                  Last Login <ArrowUpDown size={12} />
                </button>
              </th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && users.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ textAlign: "center", color: "var(--muted)", padding: 28 }}>
                  Loading users...
                </td>
              </tr>
            ) : users.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ textAlign: "center", color: "var(--muted)", padding: 28 }}>
                  No users matched your filter.
                </td>
              </tr>
            ) : (
              users.map((u) => (
                <tr key={u.id}>
                  <td style={{ fontWeight: 500 }}>{u.name || "—"}</td>
                  <td className="mono">{u.email}</td>
                  <td>
                    {u.isSuspended ? (
                      <span className="badge badge-err">Suspended</span>
                    ) : u.isVerified ? (
                      <span className="badge badge-ok">{u.authProvider}</span>
                    ) : (
                      <span className="badge">{u.authProvider}</span>
                    )}
                  </td>
                  <td className="mono">
                    {u.chatCount} / {u.messageCount}
                  </td>
                  <td className="mono">
                    {u.dailyLimitOverride !== null ? u.dailyLimitOverride : "Default"}
                  </td>
                  <td className="mono">
                    {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : "—"}
                  </td>
                  <td>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {u.isSuspended ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => patchUser(u, "restore")}
                        >
                          <RotateCcw size={13} />
                          Restore
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            const reason = window.prompt(
                              `Suspension reason for ${u.email}:`,
                              "Policy violation"
                            );
                            if (reason !== null) patchUser(u, "suspend", { reason });
                          }}
                        >
                          <Ban size={13} />
                          Suspend
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          const raw = window.prompt(
                            `Custom daily limit for ${u.email} (leave empty for default):`,
                            u.dailyLimitOverride !== null ? String(u.dailyLimitOverride) : ""
                          );
                          if (raw === null) return;
                          const val = raw.trim() === "" ? null : Number(raw.trim());
                          if (val !== null && (!Number.isInteger(val) || val < 0)) {
                            onNotify("Invalid integer limit");
                            return;
                          }
                          patchUser(u, "set_limit", { dailyLimitOverride: val });
                        }}
                      >
                        Limit
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => patchUser(u, "force_logout")}
                        title="Revoke sessions"
                      >
                        <LogOut size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => setDeleteTarget(u)}
                        title="Delete user"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: 12.5, color: "var(--muted)" }}>
          Page {page} of {totalPages} · {total} total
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

      <ConfirmModal
        open={Boolean(deleteTarget)}
        danger
        title="Permanently Delete User?"
        description={
          deleteTarget
            ? `This will permanently erase ${deleteTarget.email} and all their chats, messages, and tokens. Fresh TOTP verification is required.`
            : ""
        }
        confirmLabel="Continue to TOTP"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (!target) return;
          onRequireStepUp(
            `Delete ${target.email}`,
            "Enter a fresh 6-digit TOTP code to permanently delete this user and their chats.",
            async (totp) => {
              await adminFetch(`/users/${target.id}`, {
                method: "DELETE",
                stepUpTotp: totp,
              });
              onNotify(`Deleted ${target.email}`);
              load();
            }
          );
        }}
      />
    </div>
  );
};
