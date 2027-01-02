import React, { useCallback, useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { adminFetch } from "../api";
import type { AnnouncementItem } from "../types";

interface AnnouncementsSectionProps {
  onRequireStepUp: (
    title: string,
    description: string,
    runner: (totpCode: string) => Promise<void>
  ) => void;
  onNotify: (msg: string) => void;
}

export const AnnouncementsSection: React.FC<AnnouncementsSectionProps> = ({
  onRequireStepUp,
  onNotify,
}) => {
  const [items, setItems] = useState<AnnouncementItem[]>([]);
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [severity, setSeverity] = useState<"info" | "warning" | "critical">("info");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await adminFetch<{ announcements: AnnouncementItem[] }>("/announcements");
      setItems(res.announcements);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to load announcements");
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  const createAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await adminFetch("/announcements", {
        method: "POST",
        body: {
          title,
          message,
          severity,
          isActive: true,
          dismissible: true,
          startsAt: startsAt ? new Date(startsAt).toISOString() : null,
          endsAt: endsAt ? new Date(endsAt).toISOString() : null,
        },
      });
      setTitle("");
      setMessage("");
      setStartsAt("");
      setEndsAt("");
      onNotify("Announcement created");
      load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to create banner");
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (item: AnnouncementItem) => {
    await adminFetch(`/announcements/${item.id}`, {
      method: "PATCH",
      body: { isActive: !item.isActive },
    });
    load();
  };

  const removeItem = (item: AnnouncementItem) => {
    onRequireStepUp(
      "Delete Announcement",
      `Delete announcement banner "${item.title}"?`,
      async (totp) => {
        await adminFetch(`/announcements/${item.id}`, {
          method: "DELETE",
          stepUpTotp: totp,
        });
        onNotify("Announcement removed");
        load();
      }
    );
  };

  return (
    <div style={{ display: "grid", gap: 16 }} className="fade-in">
      <form onSubmit={createAnnouncement} className="card" style={{ display: "grid", gap: 12 }}>
        <div style={{ fontWeight: 600, fontSize: 14 }}>Create & Schedule Banner</div>
        <div className="grid-2">
          <div>
            <label htmlFor="ann-title" style={{ display: "block", fontSize: 12, color: "var(--muted)", marginBottom: 5 }}>
              Title
            </label>
            <input
              id="ann-title"
              className="input"
              required
              minLength={2}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., RockGPT v5 Upgrade"
            />
          </div>
          <div>
            <label htmlFor="ann-sev" style={{ display: "block", fontSize: 12, color: "var(--muted)", marginBottom: 5 }}>
              Severity
            </label>
            <select
              id="ann-sev"
              className="select"
              value={severity}
              onChange={(e) => setSeverity(e.target.value as "info" | "warning" | "critical")}
            >
              <option value="info">Info</option>
              <option value="warning">Warning</option>
              <option value="critical">Critical</option>
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="ann-msg" style={{ display: "block", fontSize: 12, color: "var(--muted)", marginBottom: 5 }}>
            Message
          </label>
          <input
            id="ann-msg"
            className="input"
            required
            minLength={2}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Banner copy shown at the top of the RockGPT chat app..."
          />
        </div>

        <div className="grid-2">
          <div>
            <label htmlFor="ann-start" style={{ display: "block", fontSize: 12, color: "var(--muted)", marginBottom: 5 }}>
              Starts At (optional)
            </label>
            <input
              id="ann-start"
              type="datetime-local"
              className="input"
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="ann-end" style={{ display: "block", fontSize: 12, color: "var(--muted)", marginBottom: 5 }}>
              Ends At (optional)
            </label>
            <input
              id="ann-end"
              type="datetime-local"
              className="input"
              value={endsAt}
              onChange={(e) => setEndsAt(e.target.value)}
            />
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            <Plus size={15} />
            {saving ? "Publishing..." : "Publish Banner"}
          </button>
        </div>
      </form>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Title</th>
              <th>Message</th>
              <th>Severity</th>
              <th>Schedule</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>
                  No announcements scheduled.
                </td>
              </tr>
            ) : (
              items.map((a) => (
                <tr key={a.id}>
                  <td style={{ fontWeight: 500 }}>{a.title}</td>
                  <td style={{ maxWidth: 320 }}>{a.message}</td>
                  <td>
                    <span
                      className={`badge ${
                        a.severity === "critical"
                          ? "badge-err"
                          : a.severity === "warning"
                          ? "badge-warn"
                          : ""
                      }`}
                    >
                      {a.severity}
                    </span>
                  </td>
                  <td className="mono">
                    {a.startsAt ? new Date(a.startsAt).toLocaleDateString() : "Now"} →{" "}
                    {a.endsAt ? new Date(a.endsAt).toLocaleDateString() : "∞"}
                  </td>
                  <td>
                    <button type="button" className="btn btn-sm" onClick={() => toggleActive(a)}>
                      {a.isActive ? "Active" : "Paused"}
                    </button>
                  </td>
                  <td>
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => removeItem(a)}>
                      <Trash2 size={13} />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
