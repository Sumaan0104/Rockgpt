import React, { useEffect, useState } from "react";
import { Lock, ShieldCheck, KeyRound, AlertTriangle } from "lucide-react";
import { adminFetch, getAdminBasePath, LockedOutError, setCsrfToken } from "../api";
import type { BootstrapResponse } from "../types";

interface AuthGateProps {
  initialStep: "password" | "totp";
  onAuthenticated: (data: BootstrapResponse) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  initialStep,
  onAuthenticated,
}) => {
  const [step, setStep] = useState<"password" | "totp">(initialStep);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockSeconds, setLockSeconds] = useState<number>(0);

  useEffect(() => {
    setStep(initialStep);
  }, [initialStep]);

  useEffect(() => {
    if (lockSeconds <= 0) return;
    const t = window.setInterval(() => {
      setLockSeconds((s) => (s > 1 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [lockSeconds]);

  const formatTimer = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${h}h ${m}m ${s}s`;
  };

  const handleStep1 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      await adminFetch("/auth/login", {
        method: "POST",
        body: { email, password },
      });
      setPassword("");
      setStep("totp");
    } catch (err) {
      if (err instanceof LockedOutError) {
        setLockSeconds(err.remainingSeconds || 21600);
      }
      setError(err instanceof Error ? err.message : "Invalid credentials.");
    } finally {
      setLoading(false);
    }
  };

  const handleStep2 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch<BootstrapResponse>("/auth/verify", {
        method: "POST",
        body: { code },
      });
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      setCode("");
      onAuthenticated(res);
    } catch (err) {
      if (err instanceof LockedOutError) {
        setLockSeconds(err.remainingSeconds || 21600);
      }
      setError(err instanceof Error ? err.message : "Invalid credentials.");
    } finally {
      setLoading(false);
    }
  };

  const base = getAdminBasePath();

  return (
    <div className="auth-wrap fade-in">
      <div className="auth-card">
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 18 }}>
          <img src={`${base}/brand-logo.png`} alt="RockGPT" className="brand-mark" />
          <div>
            <div style={{ fontWeight: 600, fontSize: 16 }}>RockGPT Console</div>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>
              Trusted Device · Hardware & 2FA Protected
            </div>
          </div>
        </div>

        {lockSeconds > 0 && (
          <div
            role="alert"
            className="badge-err"
            style={{
              padding: "10px 12px",
              borderRadius: 8,
              fontSize: 13,
              marginBottom: 14,
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <AlertTriangle size={16} />
            <span>
              Blocked for security. Try again in{" "}
              <strong className="mono">{formatTimer(lockSeconds)}</strong>.
            </span>
          </div>
        )}

        {error && lockSeconds <= 0 && (
          <div
            role="alert"
            className="badge-err"
            style={{
              padding: "10px 12px",
              borderRadius: 8,
              fontSize: 13,
              marginBottom: 14,
            }}
          >
            {error}
          </div>
        )}

        {step === "password" ? (
          <form onSubmit={handleStep1} style={{ display: "grid", gap: 13 }}>
            <div>
              <label
                htmlFor="admin-email"
                style={{ display: "block", fontSize: 12.5, color: "var(--sub)", marginBottom: 6 }}
              >
                Administrator Email
              </label>
              <input
                id="admin-email"
                type="email"
                required
                autoComplete="username"
                className="input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@domain.com"
              />
            </div>

            <div>
              <label
                htmlFor="admin-password"
                style={{ display: "block", fontSize: 12.5, color: "var(--sub)", marginBottom: 6 }}
              >
                Password
              </label>
              <input
                id="admin-password"
                type="password"
                required
                autoComplete="current-password"
                className="input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 14 characters"
              />
            </div>

            <button
              type="submit"
              disabled={loading || lockSeconds > 0}
              className="btn btn-primary"
              style={{ marginTop: 4 }}
            >
              <Lock size={15} />
              {loading ? "Verifying..." : "Continue to 2FA"}
            </button>
          </form>
        ) : (
          <form onSubmit={handleStep2} style={{ display: "grid", gap: 13 }}>
            <div style={{ fontSize: 13, color: "var(--sub)", lineHeight: 1.5 }}>
              Enter the 6-digit code from your authenticator app or a single-use recovery code.
            </div>

            <div>
              <label
                htmlFor="admin-totp"
                style={{ display: "block", fontSize: 12.5, color: "var(--sub)", marginBottom: 6 }}
              >
                2FA Code / Recovery Code
              </label>
              <input
                id="admin-totp"
                type="text"
                required
                autoFocus
                autoComplete="one-time-code"
                className="input mono"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="123456 or XXXX-XXXX-XXXX"
              />
            </div>

            <button
              type="submit"
              disabled={loading || lockSeconds > 0}
              className="btn btn-primary"
            >
              <ShieldCheck size={15} />
              {loading ? "Authenticating..." : "Verify & Open Console"}
            </button>

            <button
              type="button"
              className="btn"
              onClick={() => {
                setStep("password");
                setError(null);
                setCode("");
              }}
            >
              <KeyRound size={14} />
              Restart Step 1
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
