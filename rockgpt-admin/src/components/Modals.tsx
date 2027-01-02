import React, { useState } from "react";
import { AlertTriangle, ShieldAlert } from "lucide-react";

interface StepUpModalProps {
  open: boolean;
  title: string;
  description: string;
  loading?: boolean;
  error?: string | null;
  onCancel: () => void;
  onSubmit: (code: string) => void;
}

export const StepUpModal: React.FC<StepUpModalProps> = ({
  open,
  title,
  description,
  loading,
  error,
  onCancel,
  onSubmit,
}) => {
  const [code, setCode] = useState("");
  if (!open) return null;

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onCancel();
      }}
    >
      <div className="modal-box fade-in">
        <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 10 }}>
          <ShieldAlert size={18} />
          <h3 style={{ margin: 0, fontSize: 16 }}>{title}</h3>
        </div>
        <p style={{ margin: "0 0 14px", fontSize: 13, color: "var(--sub)", lineHeight: 1.5 }}>
          {description}
        </p>

        {error && (
          <div
            role="alert"
            className="badge-err"
            style={{ padding: "8px 10px", borderRadius: 8, fontSize: 12.5, marginBottom: 12 }}
          >
            {error}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim()) onSubmit(code.trim());
          }}
        >
          <label
            htmlFor="stepup-code"
            style={{ display: "block", fontSize: 12.5, color: "var(--sub)", marginBottom: 6 }}
          >
            Fresh 6-digit TOTP Code (or Recovery Code)
          </label>
          <input
            id="stepup-code"
            type="text"
            required
            autoFocus
            className="input mono"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="123456"
          />
          <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 6 }}>
            Warning: a wrong code ends this session immediately and counts toward lockout.
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
            <button type="button" className="btn" onClick={onCancel} disabled={loading}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={loading || !code.trim()}>
              {loading ? "Verifying..." : "Confirm with TOTP"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  danger,
  loading,
  onCancel,
  onConfirm,
}) => {
  if (!open) return null;
  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onCancel();
      }}
    >
      <div className="modal-box fade-in">
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
          {danger && <AlertTriangle size={18} color="var(--status-err)" />}
          <h3 style={{ margin: 0, fontSize: 16 }}>{title}</h3>
        </div>
        <p style={{ margin: "0 0 18px", fontSize: 13.5, color: "var(--sub)", lineHeight: 1.55 }}>
          {description}
        </p>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" className="btn" onClick={onCancel} disabled={loading}>
            Cancel
          </button>
          <button
            type="button"
            className={`btn ${danger ? "btn-danger" : "btn-primary"}`}
            onClick={onConfirm}
            disabled={loading}
          >
            {loading ? "Working..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
