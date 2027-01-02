import React, { useCallback, useEffect, useState } from "react";
import {
  LayoutDashboard,
  Users,
  MessageSquare,
  Sliders,
  Megaphone,
  KeyRound,
  ShieldCheck,
  ScrollText,
  Sun,
  Moon,
  Command,
  Menu,
  LogOut,
} from "lucide-react";
import {
  adminFetch,
  getAdminBasePath,
  SessionEndedError,
  setCsrfToken,
} from "./api";
import type { AdminSection, BootstrapResponse } from "./types";
import { AuthGate } from "./components/AuthGate";
import { CommandPalette, type PaletteCommand } from "./components/CommandPalette";
import { StepUpModal } from "./components/Modals";
import { OverviewSection } from "./sections/OverviewSection";
import { UsersSection } from "./sections/UsersSection";
import { ConversationsSection } from "./sections/ConversationsSection";
import { SettingsSection } from "./sections/SettingsSection";
import { AnnouncementsSection } from "./sections/AnnouncementsSection";
import { KeysCostSection } from "./sections/KeysCostSection";
import { SecuritySection } from "./sections/SecuritySection";
import { AuditSection } from "./sections/AuditSection";

const NAV_ITEMS: Array<{
  id: AdminSection;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
}> = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "users", label: "Users", icon: Users },
  { id: "conversations", label: "Conversations", icon: MessageSquare },
  { id: "settings", label: "AI Settings", icon: Sliders },
  { id: "announcements", label: "Announcements", icon: Megaphone },
  { id: "keys", label: "API & Cost", icon: KeyRound },
  { id: "security", label: "Security Centre", icon: ShieldCheck },
  { id: "audit", label: "Audit Log", icon: ScrollText },
];

export const App: React.FC = () => {
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    try {
      return localStorage.getItem("rockgpt_admin_theme") === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  });
  const [bootState, setBootState] = useState<BootstrapResponse | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [section, setSection] = useState<AdminSection>("overview");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [stepUpState, setStepUpState] = useState<{
    open: boolean;
    title: string;
    description: string;
    loading: boolean;
    error: string | null;
    runner: ((code: string) => Promise<void>) | null;
  }>({
    open: false,
    title: "",
    description: "",
    loading: false,
    error: null,
    runner: null,
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("rockgpt_admin_theme", theme);
    } catch {}
  }, [theme]);

  const notify = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(t);
  }, [toast]);

  const loadBootstrap = useCallback(async () => {
    try {
      const res = await adminFetch<BootstrapResponse>("/auth/csrf");
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      setBootState(res);
      setBootError(null);
    } catch (err) {
      setBootError(err instanceof Error ? err.message : "Failed to initialize");
    }
  }, []);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (bootState?.authenticated) {
          setPaletteOpen((o) => !o);
        }
      }
      if (e.key === "Escape") {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [bootState?.authenticated]);

  const requestStepUp = useCallback(
    (
      title: string,
      description: string,
      runner: (totpCode: string) => Promise<void>
    ) => {
      setStepUpState({
        open: true,
        title,
        description,
        loading: false,
        error: null,
        runner,
      });
    },
    []
  );

  const executeStepUp = async (code: string) => {
    const runner = stepUpState.runner;
    if (!runner) return;
    setStepUpState((s) => ({ ...s, loading: true, error: null }));
    try {
      await runner(code);
      setStepUpState({
        open: false,
        title: "",
        description: "",
        loading: false,
        error: null,
        runner: null,
      });
    } catch (err) {
      if (err instanceof SessionEndedError) {
        setStepUpState({
          open: false,
          title: "",
          description: "",
          loading: false,
          error: null,
          runner: null,
        });
        notify(err.message);
        loadBootstrap();
        return;
      }
      setStepUpState((s) => ({
        ...s,
        loading: false,
        error: err instanceof Error ? err.message : "Verification failed",
      }));
    }
  };

  const handleLogout = async () => {
    try {
      await adminFetch("/auth/logout", { method: "POST" });
    } catch {}
    await loadBootstrap();
  };

  const handleLogoutEverywhere = () => {
    requestStepUp(
      "Log Out Everywhere",
      "Enter a fresh 6-digit TOTP code to revoke all active admin sessions immediately.",
      async (totp) => {
        await adminFetch("/auth/logout-all", {
          method: "POST",
          stepUpTotp: totp,
        });
        notify("All admin sessions terminated");
        loadBootstrap();
      }
    );
  };

  const commands: PaletteCommand[] = [
    ...NAV_ITEMS.map((item) => ({
      id: `nav-${item.id}`,
      label: `Go to ${item.label}`,
      hint: "View",
      action: () => setSection(item.id),
    })),
    {
      id: "toggle-theme",
      label: theme === "dark" ? "Switch to Light Theme" : "Switch to Dark Theme",
      hint: "Theme",
      action: () => setTheme((t) => (t === "dark" ? "light" : "dark")),
    },
    {
      id: "logout-current",
      label: "Log out of this session",
      hint: "Session",
      action: handleLogout,
    },
    {
      id: "logout-all",
      label: "Log out everywhere",
      hint: "2FA Step-Up",
      action: handleLogoutEverywhere,
    },
  ];

  if (bootError) {
    return (
      <div className="auth-wrap">
        <div className="auth-card">
          <div className="badge badge-err">Connection Error</div>
          <p style={{ marginTop: 10, fontSize: 13.5 }}>{bootError}</p>
          <button type="button" className="btn btn-primary" onClick={loadBootstrap}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!bootState) {
    return (
      <div className="auth-wrap">
        <div style={{ color: "var(--muted)", fontSize: 13 }}>Verifying trusted device...</div>
      </div>
    );
  }

  if (!bootState.authenticated) {
    return (
      <AuthGate
        initialStep={bootState.step || "password"}
        onAuthenticated={(data) => {
          setBootState(data);
        }}
      />
    );
  }

  const base = getAdminBasePath();
  const activeNav = NAV_ITEMS.find((n) => n.id === section);

  return (
    <div className="layout">
      <div
        className={`sidebar-backdrop ${mobileMenuOpen ? "open" : ""}`}
        onClick={() => setMobileMenuOpen(false)}
      />

      <aside className={`sidebar ${mobileMenuOpen ? "open" : ""}`} aria-label="Admin navigation">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "4px 8px 16px" }}>
            <img src={`${base}/brand-logo.png`} alt="RockGPT" className="brand-mark" />
            <div>
              <div style={{ fontWeight: 600, fontSize: 14.5 }}>RockGPT Admin</div>
              <div className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
                ASVS Level 2
              </div>
            </div>
          </div>

          <nav style={{ display: "grid", gap: 3 }}>
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-item transition-fast ${section === item.id ? "active" : ""}`}
                  onClick={() => {
                    setSection(item.id);
                    setMobileMenuOpen(false);
                  }}
                >
                  <Icon size={16} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div style={{ borderTop: "1px solid var(--line)", paddingTop: 12, display: "grid", gap: 8 }}>
          <div className="mono" style={{ fontSize: 11.5, color: "var(--muted)", padding: "0 6px" }}>
            {bootState.admin?.email}
          </div>
          <button type="button" className="btn btn-sm" onClick={handleLogout} style={{ justifyContent: "flex-start" }}>
            <LogOut size={14} />
            Log Out
          </button>
        </div>
      </aside>

      <div className="main-col">
        <header className="topbar">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button
              type="button"
              className="btn btn-sm mobile-menu-btn"
              onClick={() => setMobileMenuOpen((o) => !o)}
              aria-label="Toggle navigation"
            >
              <Menu size={16} />
            </button>
            <h1 style={{ margin: 0, fontSize: 15.5, fontWeight: 600 }}>
              {activeNav?.label || "Console"}
            </h1>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setPaletteOpen(true)}
              aria-label="Open command palette"
            >
              <Command size={13} />
              <span>Ctrl+K</span>
            </button>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
              aria-label="Toggle color theme"
            >
              {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
            </button>
          </div>
        </header>

        <main className="content-scroll">
          {section === "overview" && (
            <OverviewSection onRequireStepUp={requestStepUp} onNotify={notify} />
          )}
          {section === "users" && (
            <UsersSection onRequireStepUp={requestStepUp} onNotify={notify} />
          )}
          {section === "conversations" && <ConversationsSection onNotify={notify} />}
          {section === "settings" && (
            <SettingsSection onRequireStepUp={requestStepUp} onNotify={notify} />
          )}
          {section === "announcements" && (
            <AnnouncementsSection onRequireStepUp={requestStepUp} onNotify={notify} />
          )}
          {section === "keys" && (
            <KeysCostSection onRequireStepUp={requestStepUp} onNotify={notify} />
          )}
          {section === "security" && (
            <SecuritySection
              onRequireStepUp={requestStepUp}
              onNotify={notify}
              onLogoutEverywhere={handleLogoutEverywhere}
            />
          )}
          {section === "audit" && (
            <AuditSection onRequireStepUp={requestStepUp} onNotify={notify} />
          )}
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        commands={commands}
      />

      <StepUpModal
        open={stepUpState.open}
        title={stepUpState.title}
        description={stepUpState.description}
        loading={stepUpState.loading}
        error={stepUpState.error}
        onCancel={() =>
          setStepUpState((s) => ({ ...s, open: false, runner: null, error: null }))
        }
        onSubmit={executeStepUp}
      />

      {toast && (
        <div
          role="status"
          className="card fade-in"
          style={{
            position: "fixed",
            right: 20,
            bottom: 20,
            zIndex: 70,
            padding: "10px 14px",
            fontSize: 13,
            borderColor: "var(--line-strong)",
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
};
