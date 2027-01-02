import React, { useCallback, useEffect, useState } from "react";
import { KeyRound, Save } from "lucide-react";
import { adminFetch } from "../api";
import type { KeysOverview } from "../types";

interface KeysCostSectionProps {
  onRequireStepUp: (
    title: string,
    description: string,
    runner: (totpCode: string) => Promise<void>
  ) => void;
  onNotify: (msg: string) => void;
}

export const KeysCostSection: React.FC<KeysCostSectionProps> = ({
  onRequireStepUp,
  onNotify,
}) => {
  const [data, setData] = useState<KeysOverview | null>(null);
  const [budget, setBudget] = useState("25");
  const [alertThresh, setAlertThresh] = useState("15");

  const load = useCallback(async () => {
    try {
      const res = await adminFetch<KeysOverview>("/keys");
      setData(res);
      setBudget(String(res.budget.monthlyBudgetUsd));
      setAlertThresh(String(res.budget.spendingAlertThresholdUsd));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to load API keys & costs");
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  const rotateKey = (provider: "groq" | "gemini") => {
    const newKey = window.prompt(
      `Enter new ${provider.toUpperCase()} API key (stored AES-256-GCM encrypted on server; never echoed back):`
    );
    if (!newKey || newKey.trim().length < 12) return;
    onRequireStepUp(
      `Rotate ${provider.toUpperCase()} API Key`,
      "Confirm with a fresh 6-digit TOTP code to encrypt and store the rotated key.",
      async (totp) => {
        await adminFetch("/keys", {
          method: "PUT",
          body: { provider, newKey: newKey.trim() },
          stepUpTotp: totp,
        });
        onNotify(`${provider.toUpperCase()} key rotated`);
        load();
      }
    );
  };

  const clearOverride = (provider: "groq" | "gemini") => {
    onRequireStepUp(
      `Revert ${provider.toUpperCase()} Key to Environment`,
      "Clear DB encrypted override and fall back to environment variable?",
      async (totp) => {
        await adminFetch("/keys", {
          method: "PUT",
          body: { provider, clearOverride: true },
          stepUpTotp: totp,
        });
        onNotify(`${provider.toUpperCase()} reverted to environment`);
        load();
      }
    );
  };

  const saveBudget = (e: React.FormEvent) => {
    e.preventDefault();
    onRequireStepUp(
      "Update Spending Alert Thresholds",
      "Confirm budget changes with a fresh 6-digit TOTP code.",
      async (totp) => {
        await adminFetch("/keys", {
          method: "PUT",
          body: {
            provider: "budget",
            monthlyBudgetUsd: Number(budget),
            spendingAlertThresholdUsd: Number(alertThresh),
          },
          stepUpTotp: totp,
        });
        onNotify("Budget thresholds saved");
        load();
      }
    );
  };

  if (!data) return <div className="card">Loading API & cost telemetry...</div>;

  return (
    <div style={{ display: "grid", gap: 16 }} className="fade-in">
      <div className="grid-2">
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <div style={{ fontWeight: 600, fontSize: 14 }}>
            Provider API Keys (Last 4 Characters Only)
          </div>
          {data.keys.map((k) => (
            <div
              key={k.provider}
              style={{
                border: "1px solid var(--line)",
                borderRadius: 8,
                padding: 12,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
                flexWrap: "wrap",
              }}
            >
              <div>
                <div style={{ fontWeight: 500, fontSize: 13.5 }}>{k.label}</div>
                <div className="mono" style={{ color: "var(--muted)", marginTop: 3 }}>
                  {k.masked} · <span className="badge">{k.source}</span>
                </div>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button type="button" className="btn btn-sm" onClick={() => rotateKey(k.provider)}>
                  <KeyRound size={13} />
                  Rotate
                </button>
                {k.source === "encrypted_override" && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => clearOverride(k.provider)}
                  >
                    Use Env
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <form onSubmit={saveBudget} className="card" style={{ display: "grid", gap: 12 }}>
          <div style={{ fontWeight: 600, fontSize: 14 }}>Spending Alerts & Budget</div>
          <div style={{ fontSize: 13, color: "var(--sub)" }}>
            Estimated 30-day spend:{" "}
            <strong className="mono">${data.budget.current30dSpendUsd.toFixed(6)}</strong>{" "}
            {data.budget.alertTriggered && (
              <span className="badge badge-warn" style={{ marginLeft: 8 }}>Alert Triggered</span>
            )}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div>
              <label htmlFor="b-max" style={{ display: "block", fontSize: 12, color: "var(--muted)", marginBottom: 5 }}>
                Monthly Budget (USD)
              </label>
              <input
                id="b-max"
                type="number"
                step="0.5"
                min="0"
                className="input"
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="b-alert" style={{ display: "block", fontSize: 12, color: "var(--muted)", marginBottom: 5 }}>
                Alert Threshold (USD)
              </label>
              <input
                id="b-alert"
                type="number"
                step="0.5"
                min="0"
                className="input"
                value={alertThresh}
                onChange={(e) => setAlertThresh(e.target.value)}
              />
            </div>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button type="submit" className="btn btn-primary btn-sm">
              <Save size={14} />
              Save Budget
            </button>
          </div>
        </form>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Provider</th>
              <th>30d Requests</th>
              <th>Tokens In</th>
              <th>Tokens Out</th>
              <th>Est. Cost (USD)</th>
            </tr>
          </thead>
          <tbody>
            {data.breakdown.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>
                  No provider metrics recorded yet.
                </td>
              </tr>
            ) : (
              data.breakdown.map((b) => (
                <tr key={b.provider}>
                  <td className="mono">{b.provider}</td>
                  <td className="mono">{b.requests.toLocaleString()}</td>
                  <td className="mono">{b.tokensIn.toLocaleString()}</td>
                  <td className="mono">{b.tokensOut.toLocaleString()}</td>
                  <td className="mono">${b.costUsd.toFixed(6)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
