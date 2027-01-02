import React, { useCallback, useEffect, useState } from "react";
import { ShieldOff, Trash2, Unlock } from "lucide-react";
import { adminFetch } from "../api";
import type { SecurityOverview } from "../types";

interface SecuritySectionProps {
  onRequireStepUp: (
    title: string,
    description: string,
    runner: (totpCode: string) => Promise<void>
  ) => void;
  onNotify: (msg: string) => void;
  onLogoutEverywhere: () => void;
}

export const SecuritySection: React.FC<SecuritySectionProps> = ({
  onRequireStepUp,
  onNotify,
  onLogoutEverywhere,
}) => {
  const [data, setData] = useState<SecurityOverview | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await adminFetch<SecurityOverview>("/security");
      setData(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to load security centre");
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  if (!data) return <div className="card">Loading Security Centre...</div>;

  return (
    <div style={{ display: "grid", gap: 16 }} className="fade-in">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div style={{ fontSize: 13, color: "var(--muted)" }}>
          Active sessions, trusted browser hardware cookies, lockouts, and auth telemetry.
        </div>
        <button type="button" className="btn btn-danger btn-sm" onClick={onLogoutEverywhere}>
          <ShieldOff size={14} />
          Log Out Everywhere
        </button>
      </div>

      <div className="card">
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>Trusted Devices</div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Label</th>
                <th>Enrolled IP</th>
                <th>Last Seen</th>
                <th>Status</th>
                <th>Revoke</th>
              </tr>
            </thead>
            <tbody>
              {data.devices.map((d) => (
                <tr key={d.id}>
                  <td>
                    {d.label} {d.isCurrent && <span className="badge badge-ok">Current</span>}
                  </td>
                  <td className="mono">{d.enrolledIp} / {d.lastSeenIp}</td>
                  <td className="mono">{new Date(d.lastSeenAt).toLocaleString()}</td>
                  <td>
                    {d.revokedAt ? (
                      <span className="badge badge-err">Revoked</span>
                    ) : (
                      <span className="badge badge-ok">Trusted</span>
                    )}
                  </td>
                  <td>
                    {!d.revokedAt && (
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() =>
                          onRequireStepUp(
                            "Revoke Trusted Device",
                            `Revoke "${d.label}" and terminate its admin sessions?`,
                            async (totp) => {
                              await adminFetch(`/security/devices/${d.id}`, {
                                method: "DELETE",
                                stepUpTotp: totp,
                              });
                              onNotify("Device revoked");
                              load();
                            }
                          )
                        }
                      >
                        <Trash2 size={13} />
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>Active Sessions</div>
          {data.sessions.length === 0 ? (
            <div style={{ color: "var(--muted)", fontSize: 13 }}>No active sessions.</div>
          ) : (
            <div style={{ display: "grid", gap: 8 }}>
              {data.sessions.map((s) => (
                <div
                  key={s.id}
                  style={{
                    border: "1px solid var(--line)",
                    borderRadius: 8,
                    padding: 10,
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <div>
                    <div className="mono" style={{ fontSize: 12.5 }}>
                      {s.ip} {s.isCurrent && <span className="badge badge-ok">You</span>}
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 3 }}>
                      Active: {new Date(s.lastActivityAt).toLocaleTimeString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() =>
                      onRequireStepUp(
                        "Revoke Admin Session",
                        `Terminate session from ${s.ip}?`,
                        async (totp) => {
                          await adminFetch(`/security/sessions/${s.id}`, {
                            method: "DELETE",
                            stepUpTotp: totp,
                          });
                          onNotify("Session terminated");
                          load();
                        }
                      )
                    }
                  >
                    Revoke
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>Lockouts & Counters</div>
          {data.lockouts.length === 0 ? (
            <div style={{ color: "var(--muted)", fontSize: 13 }}>No active lockouts or failures recorded.</div>
          ) : (
            <div style={{ display: "grid", gap: 8 }}>
              {data.lockouts.map((l) => (
                <div
                  key={l.id}
                  style={{
                    border: "1px solid var(--line)",
                    borderRadius: 8,
                    padding: 10,
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <div>
                    <div className="mono">{l.key}</div>
                    <div style={{ fontSize: 12, color: "var(--muted)" }}>
                      Attempts: {l.attempts} · {l.isLocked ? "LOCKED" : "Watching"}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      onRequireStepUp(
                        "Unblock Lockout Target",
                        `Clear lockout counter for ${l.key}?`,
                        async (totp) => {
                          await adminFetch("/security/unlock", {
                            method: "POST",
                            body: { key: l.key },
                            stepUpTotp: totp,
                          });
                          onNotify(`Unlocked ${l.key}`);
                          load();
                        }
                      )
                    }
                  >
                    <Unlock size={13} />
                    Unlock
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>Recent Auth & Security Events</div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Action</th>
                <th>Outcome</th>
                <th>IP</th>
              </tr>
            </thead>
            <tbody>
              {data.recentAuthEvents.map((ev) => (
                <tr key={ev.id}>
                  <td className="mono">{new Date(ev.ts).toLocaleString()}</td>
                  <td className="mono">{ev.action}</td>
                  <td>
                    <span
                      className={`badge ${
                        ev.outcome === "success"
                          ? "badge-ok"
                          : ev.outcome === "blocked"
                          ? "badge-err"
                          : "badge-warn"
                      }`}
                    >
                      {ev.outcome}
                    </span>
                  </td>
                  <td className="mono">{ev.ip}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
