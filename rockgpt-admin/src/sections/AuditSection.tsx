import React, { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { adminFetch } from "../api";
import type { AuditLogRow } from "../types";

interface AuditSectionProps {
  onRequireStepUp: (
    title: string,
    description: string,
    runner: (totpCode: string) => Promise<void>
  ) => void;
  onNotify: (msg: string) => void;
}

export const AuditSection: React.FC<AuditSectionProps> = ({
  onRequireStepUp,
  onNotify,
}) => {
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [actionFilter, setActionFilter] = useState("");
  const [outcome, setOutcome] = useState("");

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: "30",
        ...(actionFilter ? { action: actionFilter } : {}),
        ...(outcome ? { outcome } : {}),
      });
      const res = await adminFetch<{
        logs: AuditLogRow[];
        pagination: { totalPages: number };
      }>(`/audit?${qs.toString()}`);
      setLogs(res.logs);
      setTotalPages(res.pagination.totalPages);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to load audit log");
    }
  }, [page, actionFilter, outcome, onNotify]);

  useEffect(() => {
    const t = window.setTimeout(() => load(), 160);
    return () => window.clearTimeout(t);
  }, [load]);

  const exportAudit = (format: "csv" | "json") => {
    onRequireStepUp(
      `Export Audit Log (${format.toUpperCase()})`,
      "Exporting the append-only security audit log requires fresh TOTP verification.",
      async (totp) => {
        const res = await adminFetch<Response>("/audit/export", {
          method: "POST",
          body: { format },
          stepUpTotp: totp,
          rawResponse: true,
        });
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `rockgpt-audit-log.${format}`;
        a.click();
        URL.revokeObjectURL(url);
        onNotify(`Exported audit log as ${format.toUpperCase()}`);
      }
    );
  };

  return (
    <div style={{ display: "grid", gap: 14 }} className="fade-in">
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <input
          className="input"
          style={{ flex: "1 1 220px" }}
          value={actionFilter}
          onChange={(e) => {
            setActionFilter(e.target.value);
            setPage(1);
          }}
          placeholder="Filter by action (e.g. auth., user., settings.)..."
          aria-label="Filter audit action"
        />
        <select
          className="select"
          style={{ width: 150 }}
          value={outcome}
          onChange={(e) => {
            setOutcome(e.target.value);
            setPage(1);
          }}
          aria-label="Filter outcome"
        >
          <option value="">All Outcomes</option>
          <option value="success">Success</option>
          <option value="failure">Failure</option>
          <option value="blocked">Blocked</option>
        </select>

        <button type="button" className="btn btn-sm" onClick={() => exportAudit("csv")}>
          <Download size={14} />
          Export CSV
        </button>
        <button type="button" className="btn btn-sm" onClick={() => exportAudit("json")}>
          <Download size={14} />
          Export JSON
        </button>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Timestamp</th>
              <th>Action</th>
              <th>Outcome</th>
              <th>IP</th>
              <th>Target / Reason</th>
            </tr>
          </thead>
          <tbody>
            {logs.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>
                  No audit records found.
                </td>
              </tr>
            ) : (
              logs.map((l) => (
                <tr key={l.id}>
                  <td className="mono">{new Date(l.ts).toLocaleString()}</td>
                  <td className="mono">{l.action}</td>
                  <td>
                    <span
                      className={`badge ${
                        l.outcome === "success"
                          ? "badge-ok"
                          : l.outcome === "blocked"
                          ? "badge-err"
                          : "badge-warn"
                      }`}
                    >
                      {l.outcome}
                    </span>
                  </td>
                  <td className="mono">{l.ip}</td>
                  <td style={{ maxWidth: 360 }}>
                    {l.reason || (l.targetType ? `${l.targetType}:${l.targetId}` : "—")}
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
    </div>
  );
};
