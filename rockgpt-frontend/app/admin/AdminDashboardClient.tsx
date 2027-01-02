"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";

interface UserSummary {
  totalUsers: number;
  verifiedUsers: number;
  gmailUsers: number;
  googleUsers: number;
  emailOtpUsers: number;
  activeLast24h: number;
  activeLast7d: number;
  joinedLast7d: number;
  totalChats: number;
  totalMessages: number;
  testAccountsHidden: number;
}

interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  isGmail: boolean;
  authProvider: "Google" | "Email OTP";
  isVerified: boolean;
  isTestAccount: boolean;
  chatCount: number;
  messageCount: number;
  lastLoginAt: string | null;
  lastActivityAt: string | null;
  createdAt: string | null;
}

interface UsersApiResponse {
  success?: boolean;
  error?: string;
  summary?: UserSummary;
  pagination?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  users?: AdminUserRow[];
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? "");
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 16);
  }
}

export default function AdminDashboardClient() {
  const [adminKey, setAdminKey] = useState("");
  const [keyInput, setKeyInput] = useState("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "gmail" | "google" | "otp" | "verified">("all");
  const [includeTest, setIncludeTest] = useState(false);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [authStatus, setAuthStatus] = useState<"checking" | "authorized" | "locked">("checking");
  const [authMessage, setAuthMessage] = useState<string>("");
  const [currentAccountEmail, setCurrentAccountEmail] = useState<string | null>(null);
  const [data, setData] = useState<UsersApiResponse | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string>("");

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 220);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    fetch("/api/me", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.user?.email) setCurrentAccountEmail(d.user.email);
      })
      .catch(() => {});
  }, []);

  const fetchUsers = useCallback(
    async (explicitKey?: string) => {
      setLoading(true);
      const activeKey = explicitKey !== undefined ? explicitKey : adminKey;
      try {
        const params = new URLSearchParams({
          page: String(page),
          limit: "50",
          filter,
          includeTest: String(includeTest),
        });
        if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());

        const headers: Record<string, string> = {};
        if (activeKey.trim()) headers["x-admin-key"] = activeKey.trim();

        const res = await fetch(`/api/admin/users?${params.toString()}`, {
          method: "GET",
          headers,
          credentials: "include",
          cache: "no-store",
        });

        const json: UsersApiResponse = await res.json().catch(() => ({}));
        if (!res.ok) {
          setAuthStatus("locked");
          setAuthMessage(json.error || `Access denied (HTTP ${res.status})`);
          setData(null);
          return false;
        }

        setData(json);
        setAuthStatus("authorized");
        setAuthMessage("");
        return true;
      } catch {
        setAuthStatus("locked");
        setAuthMessage("Could not reach RockGPT backend. Please retry.");
        return false;
      } finally {
        setLoading(false);
      }
    },
    [adminKey, debouncedSearch, filter, includeTest, page]
  );

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  const handleUnlockWithKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyInput.trim()) return;
    setAdminKey(keyInput.trim());
    const ok = await fetchUsers(keyInput.trim());
    if (ok) {
      setKeyInput("");
    }
  };

  const handleCopyAllEmails = async (onlyGmail = true) => {
    const list = (data?.users || [])
      .filter((u) => (onlyGmail ? u.isGmail : true))
      .map((u) => u.email);
    if (!list.length) {
      setCopyFeedback("No matching emails on this page.");
      setTimeout(() => setCopyFeedback(""), 2400);
      return;
    }
    try {
      await navigator.clipboard.writeText(list.join("\n"));
      setCopyFeedback(`Copied ${list.length} ${onlyGmail ? "Gmail" : "email"} address(es)`);
    } catch {
      setCopyFeedback("Clipboard permission blocked.");
    }
    setTimeout(() => setCopyFeedback(""), 2600);
  };

  const handleCopySingle = async (email: string) => {
    try {
      await navigator.clipboard.writeText(email);
      setCopyFeedback(`Copied ${email}`);
      setTimeout(() => setCopyFeedback(""), 2000);
    } catch {}
  };

  const handleExportCsv = () => {
    const rows = data?.users || [];
    if (!rows.length) return;
    const header = ["Name", "Email", "Gmail", "Auth Provider", "Verified", "Chats", "Messages", "Last Activity", "Joined"];
    const lines = [
      header.map(escapeCsvCell).join(","),
      ...rows.map((u) =>
        [
          u.name,
          u.email,
          u.isGmail ? "Yes" : "No",
          u.authProvider,
          u.isVerified ? "Verified" : "Pending",
          u.chatCount,
          u.messageCount,
          u.lastActivityAt || "",
          u.createdAt || "",
        ]
          .map(escapeCsvCell)
          .join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `rockgpt-users-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const s = data?.summary;
  const users = data?.users || [];
  const pag = data?.pagination;

  return (
    <div style={styles.root}>
      <header style={styles.header}>
        <div style={styles.headerInner}>
          <Link href="/" style={styles.brand}>
            <img src="/assets/logo-sm.webp?v=20261125" alt="RockGPT" width={28} height={28} style={{ borderRadius: 6 }} />
            <span style={{ fontWeight: 700, fontSize: 16 }}>RockGPT</span>
            <span style={styles.ownerBadge}>OWNER ADMIN</span>
          </Link>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {currentAccountEmail && (
              <span style={{ fontSize: 12, color: "#a1a1aa" }}>{currentAccountEmail}</span>
            )}
            {adminKey && (
              <button
                type="button"
                onClick={() => {
                  setAdminKey("");
                  setData(null);
                  setAuthStatus("locked");
                }}
                style={styles.btnGhost}
              >
                Lock Key
              </button>
            )}
            <Link href="/" style={styles.btnSecondary}>
              Back to Chat
            </Link>
          </div>
        </div>
      </header>

      <main style={styles.main}>
        {authStatus !== "authorized" ? (
          <section style={styles.gateCard} aria-label="Owner verification">
            <h1 style={{ fontSize: 22, fontWeight: 700, margin: "0 0 8px" }}>
              Owner Analytics &amp; Registered Users
            </h1>
            <p style={{ color: "#a1a1aa", fontSize: 14, lineHeight: 1.6, margin: "0 0 18px" }}>
              Protected telemetry view for RockGPT registered users and Gmail accounts.
            </p>

            {authMessage && !loading && (
              <div style={styles.alertBox} role="status">
                {authMessage}
              </div>
            )}

            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 22 }}>
              <Link href="/" style={styles.btnPrimary}>
                Sign in with Owner Account →
              </Link>
              <button type="button" onClick={() => fetchUsers()} style={styles.btnSecondary} disabled={loading}>
                {loading ? "Checking session..." : "Retry Session Check"}
              </button>
            </div>

            <form onSubmit={handleUnlockWithKey} style={styles.keyForm}>
              <label htmlFor="admin-secret-input" style={{ display: "block", fontSize: 12, color: "#a1a1aa", marginBottom: 6 }}>
                Or unlock directly using your Admin Access Key (`ADMIN_SECRET`):
              </label>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input
                  id="admin-secret-input"
                  type="password"
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value)}
                  placeholder="Enter ADMIN_SECRET..."
                  autoComplete="off"
                  style={styles.input}
                />
                <button type="submit" style={styles.btnPrimary} disabled={loading || !keyInput.trim()}>
                  Unlock Dashboard
                </button>
              </div>
            </form>
          </section>
        ) : (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 18 }}>
              <div>
                <h1 style={{ fontSize: 24, fontWeight: 700, margin: 0 }}>Registered RockGPT Users</h1>
                <p style={{ fontSize: 13, color: "#a1a1aa", margin: "4px 0 0" }}>
                  Live directory synced from MongoDB Atlas ({s?.testAccountsHidden ?? 0} test accounts filtered out by default)
                </p>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                {copyFeedback && <span style={{ fontSize: 12, color: "#4ade80", marginRight: 4 }}>{copyFeedback}</span>}
                <button type="button" onClick={() => handleCopyAllEmails(true)} style={styles.btnSecondary}>
                  Copy Gmails
                </button>
                <button type="button" onClick={handleExportCsv} style={styles.btnSecondary} disabled={!users.length}>
                  Export CSV
                </button>
                <button type="button" onClick={() => fetchUsers()} style={styles.btnPrimary} disabled={loading}>
                  {loading ? "Refreshing..." : "Refresh"}
                </button>
              </div>
            </div>

            {s && (
              <section style={styles.statsGrid} aria-label="User summary statistics">
                <div style={styles.statCard}>
                  <span style={styles.statLabel}>Total Real Users</span>
                  <strong style={styles.statVal}>{s.totalUsers}</strong>
                  <span style={styles.statSub}>{s.verifiedUsers} verified</span>
                </div>
                <div style={styles.statCard}>
                  <span style={styles.statLabel}>Gmail Users</span>
                  <strong style={styles.statVal}>{s.gmailUsers}</strong>
                  <span style={styles.statSub}>
                    {s.totalUsers > 0 ? Math.round((s.gmailUsers / s.totalUsers) * 100) : 0}% of signups
                  </span>
                </div>
                <div style={styles.statCard}>
                  <span style={styles.statLabel}>Sign-In Methods</span>
                  <strong style={styles.statVal}>
                    {s.googleUsers} / {s.emailOtpUsers}
                  </strong>
                  <span style={styles.statSub}>Google OAuth / Email OTP</span>
                </div>
                <div style={styles.statCard}>
                  <span style={styles.statLabel}>Active (24h / 7d)</span>
                  <strong style={styles.statVal}>
                    {s.activeLast24h} / {s.activeLast7d}
                  </strong>
                  <span style={styles.statSub}>{s.joinedLast7d} joined last 7d</span>
                </div>
                <div style={styles.statCard}>
                  <span style={styles.statLabel}>Conversations</span>
                  <strong style={styles.statVal}>{s.totalChats}</strong>
                  <span style={styles.statSub}>{s.totalMessages} saved messages</span>
                </div>
              </section>
            )}

            <section style={styles.toolbar} aria-label="Search and filter users">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name or Gmail..."
                aria-label="Search users"
                style={{ ...styles.input, minWidth: 220, flex: "1 1 240px" }}
              />
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {(
                  [
                    ["all", "All Real"],
                    ["gmail", "Gmail Only"],
                    ["google", "Google"],
                    ["otp", "Email OTP"],
                    ["verified", "Verified"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setFilter(key);
                      setPage(1);
                    }}
                    style={filter === key ? styles.pillActive : styles.pill}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, color: "#a1a1aa", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={includeTest}
                  onChange={(e) => {
                    setIncludeTest(e.target.checked);
                    setPage(1);
                  }}
                />
                Include test accounts
              </label>
            </section>

            <div style={styles.tableWrap}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={styles.th}>#</th>
                    <th style={styles.th}>Name</th>
                    <th style={styles.th}>Gmail / Email</th>
                    <th style={styles.th}>Auth</th>
                    <th style={styles.th}>Status</th>
                    <th style={styles.th}>Chats</th>
                    <th style={styles.th}>Messages</th>
                    <th style={styles.th}>Last Active</th>
                    <th style={styles.th}>Joined</th>
                  </tr>
                </thead>
                <tbody>
                  {users.length === 0 ? (
                    <tr>
                      <td colSpan={9} style={{ ...styles.td, textAlign: "center", color: "#a1a1aa", padding: "32px 16px" }}>
                        {loading ? "Loading registered users..." : "No users match the selected filters."}
                      </td>
                    </tr>
                  ) : (
                    users.map((u, idx) => (
                      <tr key={u.id} style={styles.tr}>
                        <td style={{ ...styles.td, color: "#71717a" }}>
                          {((pag?.page || 1) - 1) * (pag?.limit || 50) + idx + 1}
                        </td>
                        <td style={styles.td}>
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <span style={styles.avatar}>{(u.name[0] || "U").toUpperCase()}</span>
                            <span style={{ fontWeight: 600 }}>{u.name}</span>
                          </div>
                        </td>
                        <td style={styles.td}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            <button
                              type="button"
                              onClick={() => handleCopySingle(u.email)}
                              title="Click to copy email"
                              style={styles.emailBtn}
                            >
                              {u.email}
                            </button>
                            {u.isGmail && <span style={styles.gmailTag}>Gmail</span>}
                            {u.isTestAccount && <span style={styles.testTag}>Test</span>}
                          </div>
                        </td>
                        <td style={styles.td}>
                          <span style={u.authProvider === "Google" ? styles.googleBadge : styles.otpBadge}>
                            {u.authProvider}
                          </span>
                        </td>
                        <td style={styles.td}>
                          <span style={{ color: u.isVerified ? "#4ade80" : "#fbbf24", fontSize: 12.5, fontWeight: 600 }}>
                            {u.isVerified ? "Verified" : "Pending"}
                          </span>
                        </td>
                        <td style={styles.td}>{u.chatCount}</td>
                        <td style={styles.td}>{u.messageCount}</td>
                        <td style={{ ...styles.td, color: "#a1a1aa", fontSize: 12.5 }}>{formatDate(u.lastActivityAt)}</td>
                        <td style={{ ...styles.td, color: "#a1a1aa", fontSize: 12.5 }}>{formatDate(u.createdAt)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {pag && pag.totalPages > 1 && (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 14, fontSize: 13, color: "#a1a1aa" }}>
                <span>
                  Showing page {pag.page} of {pag.totalPages} ({pag.total} total)
                </span>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    disabled={pag.page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    style={styles.btnSecondary}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={pag.page >= pag.totalPages}
                    onClick={() => setPage((p) => p + 1)}
                    style={styles.btnSecondary}
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  root: {
    minHeight: "100vh",
    backgroundColor: "#090a0f",
    color: "#f4f4f5",
    fontFamily: "var(--font-instrument-sans), -apple-system, BlinkMacSystemFont, sans-serif",
  },
  header: {
    borderBottom: "1px solid rgba(255,255,255,0.1)",
    backgroundColor: "rgba(9,10,15,0.9)",
    position: "sticky",
    top: 0,
    zIndex: 20,
    backdropFilter: "blur(10px)",
  },
  headerInner: {
    maxWidth: 1200,
    margin: "0 auto",
    padding: "12px 18px",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    flexWrap: "wrap",
  },
  brand: {
    display: "inline-flex",
    alignItems: "center",
    gap: 10,
    color: "#fff",
    textDecoration: "none",
  },
  ownerBadge: {
    fontSize: 10.5,
    fontWeight: 700,
    letterSpacing: "0.06em",
    padding: "2px 8px",
    borderRadius: 9999,
    backgroundColor: "rgba(56,189,248,0.14)",
    color: "#38bdf8",
    border: "1px solid rgba(56,189,248,0.3)",
  },
  main: {
    maxWidth: 1200,
    margin: "0 auto",
    padding: "24px 18px 56px",
  },
  gateCard: {
    maxWidth: 580,
    margin: "48px auto",
    padding: 28,
    borderRadius: 16,
    backgroundColor: "#12131a",
    border: "1px solid rgba(255,255,255,0.1)",
  },
  alertBox: {
    padding: "10px 14px",
    borderRadius: 10,
    backgroundColor: "rgba(239,68,68,0.12)",
    border: "1px solid rgba(239,68,68,0.3)",
    color: "#fca5a5",
    fontSize: 13,
    marginBottom: 16,
  },
  keyForm: {
    paddingTop: 18,
    borderTop: "1px solid rgba(255,255,255,0.08)",
  },
  statsGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
    gap: 12,
    marginBottom: 18,
  },
  statCard: {
    padding: "14px 16px",
    borderRadius: 12,
    backgroundColor: "#12131a",
    border: "1px solid rgba(255,255,255,0.09)",
    display: "flex",
    flexDirection: "column",
    gap: 4,
  },
  statLabel: { fontSize: 12, color: "#a1a1aa", fontWeight: 500 },
  statVal: { fontSize: 22, fontWeight: 700, color: "#fff" },
  statSub: { fontSize: 12, color: "#71717a" },
  toolbar: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 10,
    marginBottom: 14,
  },
  input: {
    padding: "9px 12px",
    borderRadius: 9,
    border: "1px solid rgba(255,255,255,0.14)",
    backgroundColor: "#12131a",
    color: "#f4f4f5",
    fontSize: 13.5,
    outline: "none",
    flex: "1 1 220px",
  },
  pill: {
    padding: "7px 12px",
    borderRadius: 9999,
    border: "1px solid rgba(255,255,255,0.12)",
    backgroundColor: "#12131a",
    color: "#a1a1aa",
    fontSize: 12.5,
    fontWeight: 500,
    cursor: "pointer",
  },
  pillActive: {
    padding: "7px 12px",
    borderRadius: 9999,
    border: "1px solid rgba(255,255,255,0.45)",
    backgroundColor: "#fff",
    color: "#090a0f",
    fontSize: 12.5,
    fontWeight: 600,
    cursor: "pointer",
  },
  btnPrimary: {
    padding: "9px 15px",
    borderRadius: 9,
    border: "none",
    backgroundColor: "#fff",
    color: "#090a0f",
    fontSize: 13,
    fontWeight: 600,
    textDecoration: "none",
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
  },
  btnSecondary: {
    padding: "8px 13px",
    borderRadius: 9,
    border: "1px solid rgba(255,255,255,0.15)",
    backgroundColor: "#161822",
    color: "#f4f4f5",
    fontSize: 13,
    fontWeight: 500,
    textDecoration: "none",
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
  },
  btnGhost: {
    padding: "7px 10px",
    borderRadius: 8,
    border: "1px solid rgba(239,68,68,0.3)",
    backgroundColor: "transparent",
    color: "#fca5a5",
    fontSize: 12,
    cursor: "pointer",
  },
  tableWrap: {
    width: "100%",
    overflowX: "auto",
    borderRadius: 12,
    border: "1px solid rgba(255,255,255,0.09)",
    backgroundColor: "#12131a",
  },
  table: {
    width: "100%",
    borderCollapse: "collapse",
    minWidth: 780,
    fontSize: 13.5,
  },
  th: {
    textAlign: "left",
    padding: "11px 14px",
    borderBottom: "1px solid rgba(255,255,255,0.09)",
    color: "#a1a1aa",
    fontWeight: 600,
    fontSize: 12,
    textTransform: "uppercase",
    letterSpacing: "0.04em",
    whiteSpace: "nowrap",
  },
  tr: {
    borderBottom: "1px solid rgba(255,255,255,0.05)",
  },
  td: {
    padding: "11px 14px",
    verticalAlign: "middle",
    whiteSpace: "nowrap",
  },
  avatar: {
    width: 26,
    height: 26,
    borderRadius: "50%",
    backgroundColor: "rgba(56,189,248,0.16)",
    color: "#38bdf8",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: 12,
    fontWeight: 700,
  },
  emailBtn: {
    background: "none",
    border: "none",
    padding: 0,
    color: "#e4e4e7",
    fontSize: 13.5,
    cursor: "pointer",
    textDecoration: "underline",
    textDecorationColor: "rgba(255,255,255,0.2)",
  },
  gmailTag: {
    fontSize: 10.5,
    fontWeight: 600,
    padding: "1px 6px",
    borderRadius: 6,
    backgroundColor: "rgba(234,67,53,0.15)",
    color: "#fca5a5",
  },
  testTag: {
    fontSize: 10.5,
    fontWeight: 600,
    padding: "1px 6px",
    borderRadius: 6,
    backgroundColor: "rgba(251,191,36,0.15)",
    color: "#fcd34d",
  },
  googleBadge: {
    fontSize: 11.5,
    fontWeight: 600,
    padding: "2px 8px",
    borderRadius: 9999,
    backgroundColor: "rgba(56,189,248,0.12)",
    color: "#7dd3fc",
  },
  otpBadge: {
    fontSize: 11.5,
    fontWeight: 600,
    padding: "2px 8px",
    borderRadius: 9999,
    backgroundColor: "rgba(168,85,247,0.14)",
    color: "#d8b4fe",
  },
};
