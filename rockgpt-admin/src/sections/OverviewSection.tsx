import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, HardDriveDownload } from "lucide-react";
import { adminFetch } from "../api";
import type { OverviewData } from "../types";
import { UsageChart } from "../components/UsageChart";

interface OverviewSectionProps {
  onRequireStepUp: (
    title: string,
    description: string,
    runner: (totpCode: string) => Promise<void>
  ) => void;
  onNotify: (msg: string) => void;
}

export const OverviewSection: React.FC<OverviewSectionProps> = ({
  onRequireStepUp,
  onNotify,
}) => {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch<OverviewData>("/overview");
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load overview");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleBackup = () => {
    onRequireStepUp(
      "Create Encrypted Database Backup",
      "Triggers an AES-256-GCM compressed backup snapshot verified round-trip.",
      async (totp) => {
        const res = await adminFetch<{
          backup: { fileName: string; sizeBytes: number };
        }>("/backup", { method: "POST", stepUpTotp: totp });
        onNotify(
          `Encrypted backup saved (${res.backup.fileName}, ${Math.round(
            res.backup.sizeBytes / 1024
          )} KB)`
        );
      }
    );
  };

  if (loading && !data) {
    return (
      <div className="kpi-grid fade-in">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="card" style={{ height: 96, opacity: 0.5 }} />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="card fade-in">
        <div className="badge badge-err">Error</div>
        <p style={{ marginTop: 10, fontSize: 13.5 }}>{error}</p>
        <button type="button" className="btn btn-sm" onClick={load}>
          Retry
        </button>
      </div>
    );
  }

  if (!data) return null;
  const s = data.stats;
  const h = data.health;

  return (
    <div style={{ display: "grid", gap: 16 }} className="fade-in">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span className={`badge ${h.status === "healthy" ? "badge-ok" : "badge-err"}`}>
            {h.status === "healthy" ? "System Healthy" : "Degraded"}
          </span>
          <span className="badge mono">DB: {h.dbState}</span>
          {h.maintenanceMode && <span className="badge badge-warn">Maintenance Active</span>}
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className="btn btn-sm" onClick={handleBackup}>
            <HardDriveDownload size={14} />
            Encrypted Backup
          </button>
          <button type="button" className="btn btn-sm" onClick={load} disabled={loading}>
            <RefreshCw size={14} />
            Refresh
          </button>
        </div>
      </div>

      {s.budgetAlertTriggered && (
        <div className="card" style={{ borderColor: "var(--status-warn)" }}>
          <span className="badge badge-warn">Spending Alert</span>
          <p style={{ margin: "8px 0 0", fontSize: 13 }}>
            Estimated 30-day API spend (${s.cost30dUsd.toFixed(4)}) has reached your alert threshold of $
            {s.spendingAlertThresholdUsd.toFixed(2)}.
          </p>
        </div>
      )}

      <div className="kpi-grid">
        <div className="card">
          <div style={{ fontSize: 12, color: "var(--muted)" }}>Total Users (24h Active)</div>
          <div style={{ fontSize: 24, fontWeight: 600, marginTop: 6 }}>
            {s.totalUsers.toLocaleString()}
          </div>
          <div style={{ fontSize: 12, color: "var(--sub)", marginTop: 4 }}>
            {s.active24h} active in 24h · {s.active7d} in 7d
          </div>
        </div>

        <div className="card">
          <div style={{ fontSize: 12, color: "var(--muted)" }}>Total Messages (24h)</div>
          <div style={{ fontSize: 24, fontWeight: 600, marginTop: 6 }}>
            {s.totalMessages.toLocaleString()}
          </div>
          <div style={{ fontSize: 12, color: "var(--sub)", marginTop: 4 }}>
            {s.messages24h.toLocaleString()} today across {s.totalChats.toLocaleString()} chats
          </div>
        </div>

        <div className="card">
          <div style={{ fontSize: 12, color: "var(--muted)" }}>30d Tokens & Est. Cost</div>
          <div style={{ fontSize: 24, fontWeight: 600, marginTop: 6 }}>
            ${s.cost30dUsd.toFixed(4)}
          </div>
          <div style={{ fontSize: 12, color: "var(--sub)", marginTop: 4 }}>
            {(s.tokensIn30d + s.tokensOut30d).toLocaleString()} total tokens
          </div>
        </div>

        <div className="card">
          <div style={{ fontSize: 12, color: "var(--muted)" }}>24h Error Rate & Latency</div>
          <div style={{ fontSize: 24, fontWeight: 600, marginTop: 6 }}>
            {s.errorRate24h}%
          </div>
          <div style={{ fontSize: 12, color: "var(--sub)", marginTop: 4 }}>
            {s.avgLatencyMs24h} ms avg · {s.requests24h} AI calls
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 12 }}>
            14-Day AI Request & Error Volume
          </div>
          <UsageChart series={data.series} />
        </div>

        <div className="card">
          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 12 }}>
            Server Telemetry
          </div>
          <div style={{ display: "grid", gap: 10, fontSize: 13 }}>
            <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "1px solid var(--line)", paddingBottom: 8 }}>
              <span style={{ color: "var(--muted)" }}>Active Default Model</span>
              <span className="mono">{h.activeModel}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "1px solid var(--line)", paddingBottom: 8 }}>
              <span style={{ color: "var(--muted)" }}>Process Uptime</span>
              <span className="mono">{Math.floor(h.uptimeSec / 60)}m {h.uptimeSec % 60}s</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "1px solid var(--line)", paddingBottom: 8 }}>
              <span style={{ color: "var(--muted)" }}>Memory (RSS / Heap)</span>
              <span className="mono">{h.rssMb} MB / {h.heapUsedMb} MB</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span style={{ color: "var(--muted)" }}>Suspended Users</span>
              <span className="mono">{s.suspendedUsers}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
