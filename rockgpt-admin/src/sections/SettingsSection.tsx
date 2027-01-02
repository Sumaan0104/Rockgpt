import React, { useCallback, useEffect, useState } from "react";
import { Save } from "lucide-react";
import { adminFetch } from "../api";
import type { AiSettings } from "../types";

interface SettingsSectionProps {
  onRequireStepUp: (
    title: string,
    description: string,
    runner: (totpCode: string) => Promise<void>
  ) => void;
  onNotify: (msg: string) => void;
}

export const SettingsSection: React.FC<SettingsSectionProps> = ({
  onRequireStepUp,
  onNotify,
}) => {
  const [form, setForm] = useState<AiSettings | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch<{ settings: AiSettings }>("/settings");
      setForm(res.settings);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to load AI settings");
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading || !form) {
    return <div className="card">Loading AI & security settings...</div>;
  }

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onRequireStepUp(
      "Save AI & Security Configuration",
      "Updating model routing, rate limits, feature switches, or maintenance mode requires a fresh TOTP code.",
      async (totp) => {
        await adminFetch("/settings", {
          method: "PUT",
          body: form,
          stepUpTotp: totp,
        });
        onNotify("Settings saved cleanly");
        load();
      }
    );
  };

  const toggleFeature = (key: keyof AiSettings["features"]) => {
    setForm((prev) =>
      prev
        ? { ...prev, features: { ...prev.features, [key]: !prev.features[key] } }
        : prev
    );
  };

  return (
    <form onSubmit={handleSave} style={{ display: "grid", gap: 16 }} className="fade-in">
      <div className="grid-2">
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <div style={{ fontWeight: 600, fontSize: 14 }}>Model & Generation Controls</div>

          <div>
            <label htmlFor="cfg-model" style={{ display: "block", fontSize: 12.5, color: "var(--muted)", marginBottom: 5 }}>
              Default Primary Model
            </label>
            <select
              id="cfg-model"
              className="select"
              value={form.model}
              onChange={(e) => setForm({ ...form, model: e.target.value })}
            >
              <option value="openai/gpt-oss-20b">openai/gpt-oss-20b (Fast Default)</option>
              <option value="openai/gpt-oss-120b">openai/gpt-oss-120b (Deep Reasoning)</option>
              <option value="qwen/qwen3.8-27b">qwen/qwen3.8-27b</option>
              <option value="gemini-2.5-flash">gemini-2.5-flash</option>
            </select>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div>
              <label htmlFor="cfg-temp" style={{ display: "block", fontSize: 12.5, color: "var(--muted)", marginBottom: 5 }}>
                Temperature ({form.temperature})
              </label>
              <input
                id="cfg-temp"
                type="number"
                step="0.05"
                min="0"
                max="1.5"
                className="input"
                value={form.temperature}
                onChange={(e) => setForm({ ...form, temperature: Number(e.target.value) })}
              />
            </div>

            <div>
              <label htmlFor="cfg-tokens" style={{ display: "block", fontSize: 12.5, color: "var(--muted)", marginBottom: 5 }}>
                Max Completion Tokens
              </label>
              <input
                id="cfg-tokens"
                type="number"
                min="128"
                max="16384"
                className="input"
                value={form.maxTokens}
                onChange={(e) => setForm({ ...form, maxTokens: Number(e.target.value) })}
              />
            </div>
          </div>

          <div>
            <label htmlFor="cfg-prompt" style={{ display: "block", fontSize: 12.5, color: "var(--muted)", marginBottom: 5 }}>
              System Prompt Addendum (appended safely to verified core instructions)
            </label>
            <textarea
              id="cfg-prompt"
              className="textarea"
              value={form.systemPromptOverride}
              onChange={(e) => setForm({ ...form, systemPromptOverride: e.target.value })}
              placeholder="Optional runtime instructions..."
            />
          </div>
        </div>

        <div className="card" style={{ display: "grid", gap: 12 }}>
          <div style={{ fontWeight: 600, fontSize: 14 }}>Rate Limits, Maintenance & Switches</div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
            <div>
              <label htmlFor="cfg-rpm" style={{ display: "block", fontSize: 12, color: "var(--muted)", marginBottom: 5 }}>
                Global Req/Min
              </label>
              <input
                id="cfg-rpm"
                type="number"
                min="10"
                max="10000"
                className="input"
                value={form.globalRateLimitPerMin}
                onChange={(e) =>
                  setForm({ ...form, globalRateLimitPerMin: Number(e.target.value) })
                }
              />
            </div>
            <div>
              <label htmlFor="cfg-ulim" style={{ display: "block", fontSize: 12, color: "var(--muted)", marginBottom: 5 }}>
                User Daily Limit
              </label>
              <input
                id="cfg-ulim"
                type="number"
                min="1"
                max="100000"
                className="input"
                value={form.userDailyLimit}
                onChange={(e) => setForm({ ...form, userDailyLimit: Number(e.target.value) })}
              />
            </div>
            <div>
              <label htmlFor="cfg-glim" style={{ display: "block", fontSize: 12, color: "var(--muted)", marginBottom: 5 }}>
                Guest Daily Limit
              </label>
              <input
                id="cfg-glim"
                type="number"
                min="0"
                max="10000"
                className="input"
                value={form.guestDailyLimit}
                onChange={(e) => setForm({ ...form, guestDailyLimit: Number(e.target.value) })}
              />
            </div>
          </div>

          <div style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, fontWeight: 500 }}>
              <input
                type="checkbox"
                checked={form.maintenanceMode}
                onChange={(e) => setForm({ ...form, maintenanceMode: e.target.checked })}
              />
              Enable Maintenance Mode (pauses public AI chat)
            </label>
            <input
              className="input"
              style={{ marginTop: 8 }}
              value={form.maintenanceMessage}
              onChange={(e) => setForm({ ...form, maintenanceMessage: e.target.value })}
              placeholder="Maintenance banner message..."
            />
          </div>

          <div style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }}>
            <div style={{ fontSize: 12.5, color: "var(--muted)", marginBottom: 8 }}>
              Feature Switches
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, fontSize: 13 }}>
              {(
                [
                  ["webSearch", "Live Web Search"],
                  ["vision", "Image Vision"],
                  ["pdf", "PDF Inspection"],
                  ["voice", "Voice Input"],
                  ["googleAuth", "Google OAuth"],
                  ["signup", "New Signups"],
                ] as const
              ).map(([k, label]) => (
                <label key={k} style={{ display: "flex", alignItems: "center", gap: 7 }}>
                  <input
                    type="checkbox"
                    checked={form.features[k]}
                    onChange={() => toggleFeature(k)}
                  />
                  {label}
                </label>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button type="submit" className="btn btn-primary">
          <Save size={15} />
          Save Settings (TOTP Step-Up)
        </button>
      </div>
    </form>
  );
};
