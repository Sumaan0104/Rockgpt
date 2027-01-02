"use client";

import React, { useEffect, useRef, useState, useCallback, memo } from "react";
import { renderMarkdown } from "@/lib/markdown";

const MemoMarkdown = memo(function MemoMarkdown({
  content,
  isStreaming,
}: {
  content: string;
  isStreaming: boolean;
}) {
  return (
    <div
      dangerouslySetInnerHTML={{
        __html: renderMarkdown(content, isStreaming),
      }}
    />
  );
});

type AiMode = "fast" | "think" | "deep";

type UserData = {
  id?: string;
  name?: string;
  email?: string;
  theme?: "dark" | "light";
  settings?: {
    instructions?: string;
    fast?: boolean;
    mode?: AiMode;
    textSize?: "s" | "m" | "l";
  };
};

type ChatItem = {
  id: string;
  _id?: string;
  title: string;
  pinned?: boolean;
  clientId?: string;
  created_at?: string;
  updated_at?: string;
  createdAt?: string;
  updatedAt?: string;
  msgs?: MessageItem[];
  messages?: MessageItem[];
  t?: number;
};

type MessageItem = {
  id?: string;
  _id?: string;
  role: "user" | "assistant";
  content: string;
  image?: string;
  attachments?: { name?: string; type?: string; size?: number; url?: string; dataUrl?: string; text?: string }[];
  files?: { name: string; type: string; size?: number; url?: string; dataUrl?: string; text?: string }[];
  sources?: { title: string; url: string; domain: string }[];
  isError?: boolean;
  feedback?: "up" | "down" | null;
  fb?: "up" | "dn" | null;
  createdAt?: string;
};

type TrayAttachment = {
  id: string;
  name: string;
  type: string;
  size?: number;
  status?: string;
  url?: string;
  dataUrl?: string;
  text?: string;
  file?: File;
};

function formatCompactFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isPdfLikeFile(f?: { name?: string; type?: string; dataUrl?: string; url?: string } | null): boolean {
  if (!f) return false;
  const t = String(f.type || "").toLowerCase();
  const n = String(f.name || "").toLowerCase();
  const src = String(f.dataUrl || f.url || "").toLowerCase();
  return t === "application/pdf" || n.endsWith(".pdf") || src.startsWith("data:application/pdf");
}

// ═══ SVG SPRITE ICONS ═══
const PIN_SVG = (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 4h6l-1 6 3 3v1H7v-1l3-3zM12 14v6" />
  </svg>
);

const REN_SVG = (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 20h8M16.5 3.5a2.1 2.1 0 013 3L8 18l-4 1 1-4z" />
  </svg>
);

const BIN_SVG = (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" />
  </svg>
);

const EDIT_SVG = (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 20h8M16.5 3.5a2.1 2.1 0 013 3L8 18l-4 1 1-4z" />
  </svg>
);

const COPY_SVG = (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect x="9" y="9" width="11" height="11" rx="2.5" />
    <path d="M5 15V6.5A2.5 2.5 0 017.5 4H15" />
  </svg>
);

const GOOGLE_SVG = (
  <svg width="20" height="20" viewBox="0 0 48 48">
    <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3c-1.6 4.7-6.1 8-11.3 8-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.6-.4-3.9z" />
    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
    <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z" />
  </svg>
);

const FUP_OPTIONS = [
  "Explain more",
  "Give an example",
  "Make it shorter",
  "Translate to Hindi",
];

// Helper to check if element is visible in viewport
const isSeen = (el: HTMLElement | null) => {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return el.getClientRects().length > 0 && r.width > 0 && r.right > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
};

// ═══ 6-BOX AUTO-ADVANCING OTP COMPONENT ═══
function OtpBoxes({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (val: string) => void;
  disabled?: boolean;
}) {
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    const firstEmpty = value.length < 6 ? value.length : 0;
    inputRefs.current[firstEmpty]?.focus();
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>, idx: number) => {
    const char = e.target.value.replace(/\D/g, "");
    if (!char) {
      const arr = value.split("");
      arr[idx] = "";
      onChange(arr.join("").trimEnd());
      return;
    }
    const lastChar = char.slice(-1);
    const arr = value.padEnd(6, " ").split("");
    arr[idx] = lastChar;
    const newVal = arr.join("").trimEnd();
    onChange(newVal);
    if (idx < 5 && lastChar) {
      inputRefs.current[idx + 1]?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, idx: number) => {
    if (e.key === "Backspace") {
      if (!value[idx] && idx > 0) {
        inputRefs.current[idx - 1]?.focus();
      }
    } else if (e.key === "ArrowLeft" && idx > 0) {
      e.preventDefault();
      inputRefs.current[idx - 1]?.focus();
    } else if (e.key === "ArrowRight" && idx < 5) {
      e.preventDefault();
      inputRefs.current[idx + 1]?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const paste = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (paste) {
      onChange(paste);
      const nextFocus = Math.min(paste.length, 5);
      inputRefs.current[nextFocus]?.focus();
    }
  };

  return (
    <div className="otp-digit-grid" onPaste={handlePaste} role="group" aria-label="6-digit verification code">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <input
          key={i}
          ref={(el) => {
            inputRefs.current[i] = el;
          }}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={1}
          autoComplete="one-time-code"
          data-lpignore="true"
          disabled={disabled}
          value={value[i] || ""}
          onChange={(e) => handleChange(e, i)}
          onKeyDown={(e) => handleKeyDown(e, i)}
          className="otp-digit-box"
          aria-label={`Digit ${i + 1}`}
        />
      ))}
    </div>
  );
}

// ═══ SECURITY SHIELD LOGO (MATCHING USER IMAGE 2) ═══
function ShieldLogo({ size = 28 }: { size?: number }) {
  return (
    <div className="shield" role="img" aria-label="RockGPT Security Shield">
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="#ffffff"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 2.5L4.5 5.5v5.5c0 5.25 3.5 10 7.5 11 4-1 7.5-5.75 7.5-11V5.5L12 2.5z" />
      </svg>
    </div>
  );
}

// ═══ PROGRESSIVE "THINKING..." / "WORKING..." ANIMATED INDICATOR ═══
function ThinkingIndicator({
  hasImage,
  isImageGen,
  aiMode = "fast",
  statusLabel,
}: {
  hasImage?: boolean;
  isImageGen?: boolean;
  aiMode?: AiMode;
  statusLabel?: string | null;
}) {
  const [stageIdx, setStageIdx] = useState(0);

  const stages = hasImage
    ? ["Inspecting image...", "Working...", "Analyzing details..."]
    : isImageGen
    ? ["Thinking...", "Imagining visual...", "Working...", "Rendering artwork..."]
    : aiMode === "fast"
    ? ["Thinking quickly...", "Working..."]
    : aiMode === "deep"
    ? ["Deep analysis...", "Exploring edge cases...", "Working...", "Synthesizing full guide..."]
    : ["Thinking...", "Analyzing step by step...", "Working...", "Structuring answer..."];

  useEffect(() => {
    setStageIdx(0);
    const id = setInterval(() => {
      setStageIdx((prev) => (prev + 1) % stages.length);
    }, 1050);
    return () => clearInterval(id);
  }, [hasImage, isImageGen, aiMode, stages.length]);

  const label = statusLabel?.trim() || stages[stageIdx % stages.length];

  return (
    <div className="thinking" role="status" aria-live="polite" aria-label={label}>
      <span className="dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span key={label} className="tlabel">
        {label}
      </span>
    </div>
  );
}

// ═══ RESPONSE ACTION BUTTONS BAR (PROPER LIKE/DISLIKE + CREATIVE ANIMATIONS) ═══
function ResponseActionsBar({
  messageId,
  content,
  feedback,
  onFeedbackChange,
  isLast,
  isStreaming,
  onRegenerate,
  onToast,
}: {
  messageId?: string;
  content: string;
  feedback?: "up" | "down" | null;
  onFeedbackChange?: (val: "up" | "down" | null) => void;
  isLast: boolean;
  isStreaming: boolean;
  onRegenerate?: () => void;
  onToast: (msg: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [animating, setAnimating] = useState<"up" | "dn" | null>(null);
  const animTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (animTimerRef.current) clearTimeout(animTimerRef.current);
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const triggerClickAnim = (kind: "up" | "dn") => {
    if (animTimerRef.current) clearTimeout(animTimerRef.current);
    setAnimating(null);
    requestAnimationFrame(() => {
      setAnimating(kind);
      animTimerRef.current = setTimeout(() => setAnimating(null), 650);
    });
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      onToast("Copied to clipboard!");
      setTimeout(() => setCopied(false), 1400);
    } catch {
      onToast("Couldn't copy");
    }
  };

  const handleShare = async () => {
    try {
      if (typeof navigator !== "undefined" && navigator.share) {
        await navigator.share({ title: "RockGPT Response", text: content });
        return;
      }
      await navigator.clipboard.writeText(content);
      onToast("Copied response for sharing");
    } catch {}
  };

  const handleSpeech = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      onToast("Text-to-speech not supported");
      return;
    }
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    window.speechSynthesis.cancel();
    const plain = content
      .replace(/```[\s\S]*?```/g, " code block ")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[`*#>_$]/g, "")
      .trim();

    if (!plain) return;
    const utter = new SpeechSynthesisUtterance(plain);
    utter.lang = navigator.language || "en-US";
    utter.onstart = () => setSpeaking(true);
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utter);
  };

  const handleLike = () => {
    const next = feedback === "up" ? null : "up";
    onFeedbackChange?.(next);
    if (next === "up") triggerClickAnim("up");
    if (messageId) {
      fetch(`/api/messages/${messageId}/feedback`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ feedback: next }),
      }).catch(() => {});
    }
    onToast(next ? "Appreciate your response" : "Feedback removed");
  };

  const handleDislike = () => {
    const next = feedback === "down" ? null : "down";
    onFeedbackChange?.(next);
    if (next === "down") triggerClickAnim("dn");
    if (messageId) {
      fetch(`/api/messages/${messageId}/feedback`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ feedback: next }),
      }).catch(() => {});
    }
    onToast(next ? "We will try to improve" : "Feedback removed");
  };

  return (
    <div className="acts" role="toolbar" aria-label="Response toolbar">
      {/* 1. Copy */}
      <button
        type="button"
        className={`ab ${copied ? "ok" : ""}`}
        onClick={handleCopy}
        title="Copy"
        aria-label="Copy"
      >
        <svg className="cp" viewBox="0 0 24 24">
          <rect x="9" y="9" width="11" height="11" rx="2.5" />
          <path d="M5 15V6.5A2.5 2.5 0 017.5 4H15" />
        </svg>
        <svg className="ck" viewBox="0 0 24 24">
          <polyline points="20 6 9 17 4 12" />
        </svg>
      </button>

      {/* 2. Speaker / Read aloud */}
      <button
        type="button"
        className={`ab ${speaking ? "sel" : ""}`}
        data-k="sp"
        onClick={handleSpeech}
        title={speaking ? "Stop" : "Read aloud"}
        aria-label="Read aloud"
      >
        <svg viewBox="0 0 24 24">
          <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4 4 0 010 6M18 6.5a8 8 0 010 11" />
        </svg>
      </button>

      {/* 3. Proper Thumbs Up Button + Spark Burst */}
      <button
        type="button"
        className={`ab ${feedback === "up" ? "sel" : ""} ${animating === "up" ? "anim-up" : ""}`}
        data-k="up"
        onClick={handleLike}
        title="Good response"
        aria-label="Good response"
        aria-pressed={feedback === "up"}
      >
        {animating === "up" && (
          <>
            <span className="fb-ring" aria-hidden="true" />
            <span className="fb-sparks" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
          </>
        )}
        <svg viewBox="0 0 24 24">
          <path d="M7 10v12" />
          <path
            className="thumb-body"
            d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"
          />
        </svg>
      </button>

      {/* 4. Proper Thumbs Down Button + Smooth Tilt Animation */}
      <button
        type="button"
        className={`ab ${feedback === "down" ? "sel" : ""} ${animating === "dn" ? "anim-dn" : ""}`}
        data-k="dn"
        onClick={handleDislike}
        title="Bad response"
        aria-label="Bad response"
        aria-pressed={feedback === "down"}
      >
        {animating === "dn" && <span className="fb-ring" aria-hidden="true" />}
        <svg viewBox="0 0 24 24">
          <path d="M17 14V2" />
          <path
            className="thumb-body"
            d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"
          />
        </svg>
      </button>

      {/* 5. Share */}
      <button
        type="button"
        className="ab"
        data-k="sh"
        onClick={handleShare}
        title="Share response"
        aria-label="Share response"
      >
        <svg viewBox="0 0 24 24">
          <path d="M12 15V4M8 8l4-4 4 4M5 13v5a2 2 0 002 2h10a2 2 0 002-2v-5" />
        </svg>
      </button>

      {/* 6. Regenerate (on last assistant message) */}
      {isLast && onRegenerate && (
        <button
          type="button"
          className="ab"
          data-k="rg"
          onClick={onRegenerate}
          disabled={isStreaming}
          title="Regenerate"
          aria-label="Regenerate"
        >
          <svg viewBox="0 0 24 24">
            <polyline points="23 4 23 10 17 10" />
            <path d="M20.49 15a9 9 0 11-2.12-9.36L23 10" />
          </svg>
        </button>
      )}

      {/* Animated Inline Feedback Status Pill */}
      {feedback === "up" && (
        <span className="fb-note" key="fb-up">
          <svg viewBox="0 0 24 24">
            <polyline points="20 6 9 17 4 12" />
          </svg>
          Appreciate your response
        </span>
      )}
      {feedback === "down" && (
        <span className="fb-note" key="fb-dn">
          <svg viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 8v4M12 16h.01" />
          </svg>
          We will try to improve
        </span>
      )}
    </div>
  );
}

// ═══ MAIN ROCKGPT APPLICATION COMPONENT ═══
export function RockGPTApp() {
  // Splash & Intro State
  const [showIntro, setShowIntro] = useState(true);
  const [flown, setFlown] = useState(false);

  // User & Theme State
  const [user, setUser] = useState<UserData | null>(null);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [settings, setSettings] = useState<{
    enter: boolean;
    intro: boolean;
    size: "s" | "m" | "l";
    scroll: boolean;
    instr: string;
    fast?: boolean;
  }>({
    enter: true,
    intro: true,
    size: "m",
    scroll: true,
    instr: "",
    fast: false,
  });
  const [aiMode, setAiMode] = useState<AiMode>("fast");
  const fastMode = aiMode === "fast";
  const [composerNudge, setComposerNudge] = useState(false);

  // Layout & Sidebar
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [showSearchInput, setShowSearchInput] = useState(false);
  const [appMeta, setAppMeta] = useState<{
    maintenanceMode?: boolean;
    maintenanceMessage?: string;
    announcements?: Array<{ id: string; title: string; message: string; severity: string; dismissible?: boolean }>;
  } | null>(null);
  const [dismissedAnnouncements, setDismissedAnnouncements] = useState<Record<string, boolean>>({});
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");

  // Chats & Active Conversation
  const [chats, setChats] = useState<ChatItem[]>([]);
  const [chatNextCursor, setChatNextCursor] = useState<string | null>(null);
  const [activeChat, setActiveChat] = useState<ChatItem | null>(null);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [thinkingContext, setThinkingContext] = useState<{
    hasImage?: boolean;
    isImageGen?: boolean;
    statusLabel?: string | null;
  }>({});
  const [showScrollDown, setShowScrollDown] = useState(false);

  // Composer State
  const [inputValue, setInputValue] = useState("");
  const [webSearchEnabled, setWebSearchEnabled] = useState(false);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [attachments, setAttachments] = useState<TrayAttachment[]>([]);
  const plusMenuRef = useRef<HTMLDivElement | null>(null);
  const streamSourcesRef = useRef<{ title: string; url: string; domain: string }[]>([]);

  // Modals & Overlays
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authMode, setAuthMode] = useState<"in" | "up" | "code" | "forgot" | "reset">("in");
  const [authName, setAuthName] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authPassword2, setAuthPassword2] = useState("");
  const [authOtpCode, setAuthOtpCode] = useState("");
  const [authShowPw, setAuthShowPw] = useState(false);
  const [authRememberSession, setAuthRememberSession] = useState(true);
  const [authAgreeTos, setAuthAgreeTos] = useState(true);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSuccessMsg, setAuthSuccessMsg] = useState<string | null>(null);
  const [authResendSeconds, setAuthResendSeconds] = useState(0);
  const [sessionEndedNotice, setSessionEndedNotice] = useState(false);

  // Guest Session Countdown Timer (3 Minutes = 180s Free Session)
  const GUEST_SESSION_SECONDS = 180;
  const [guestTimeLeft, setGuestTimeLeft] = useState<number | null>(null);

  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showPricingModal, setShowPricingModal] = useState(false);
  const [lightboxImg, setLightboxImg] = useState<{ url: string; alt: string } | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState<{ id: string; msg: string; act?: { label: string; fn: () => void } }[]>([]);

  // DOM & Streaming Refs
  const scRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const introRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const introIconRef = useRef<HTMLImageElement | null>(null);
  const sMarkRef = useRef<HTMLDivElement | null>(null);
  const hMarkRef = useRef<HTMLDivElement | null>(null);
  const abortCtrlRef = useRef<AbortController | null>(null);
  const lastAiMarkRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const micRecRef = useRef<any>(null);
  const introRanRef = useRef(false);
  const flyInRanRef = useRef(false);
  const guestExpiryPopupFiredRef = useRef(false);
  const coldStartNoticedRef = useRef(false);
  const streamTargetRef = useRef("");
  const streamShownLenRef = useRef(0);
  const streamDoneRef = useRef(false);
  const streamRafRef = useRef<number | null>(null);
  const userRef = useRef<UserData | null>(null);
  const settingsSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // Toast Dispatcher
  const showToast = useCallback((msg: string, act?: { label: string; fn: () => void }) => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev.slice(-3), { id, msg, act }]);
    const duration = act ? 6000 : 2600;
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, duration);
  }, []);

  // Credentialed fetch wrapper with Render cold-start "waking up" notice when first request is slow (>2.8s)
  const apiFetch = useCallback(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      let wakeTimer: ReturnType<typeof setTimeout> | null = null;
      if (!coldStartNoticedRef.current) {
        wakeTimer = setTimeout(() => {
          if (!coldStartNoticedRef.current) {
            coldStartNoticedRef.current = true;
            showToast("Server is waking up, please wait a moment…");
          }
        }, 2800);
      }
      try {
        const res = await fetch(input, { credentials: "include", ...init });
        coldStartNoticedRef.current = true;
        return res;
      } finally {
        if (wakeTimer) clearTimeout(wakeTimer);
      }
    },
    [showToast]
  );

  // Auth Mode Switcher (Clears all password/OTP/toggle fields so zero credentials ever leak across views)
  const switchAuthMode = useCallback(
    (mode: "in" | "up" | "code" | "forgot" | "reset", preserveEmail = false) => {
      setAuthMode(mode);
      setAuthError(null);
      setAuthSuccessMsg(null);
      setAuthPassword("");
      setAuthPassword2("");
      setAuthOtpCode("");
      setAuthShowPw(false);
      if (!preserveEmail) {
        setAuthEmail("");
        setAuthName("");
      }
    },
    []
  );

  // Auth Modal Opener (Guarantees fresh state, zero prefill, and optional session-ended notice)
  const openAuthModal = useCallback(
    (mode: "in" | "up" = "in", errorMsg?: string, endedNotice = false) => {
      setAuthMode(mode);
      setAuthEmail("");
      setAuthPassword("");
      setAuthPassword2("");
      setAuthName("");
      setAuthOtpCode("");
      setAuthShowPw(false);
      setAuthError(errorMsg || null);
      setAuthSuccessMsg(null);
      setSessionEndedNotice(endedNotice);
      setShowAuthModal(true);
    },
    []
  );

  // Theme Synchronizer (including mobile theme-color meta tag)
  const applyTheme = useCallback((t: "dark" | "light") => {
    setTheme(t);
    if (typeof document !== "undefined") {
      document.documentElement.dataset.theme = t;
      const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (meta) meta.content = t === "light" ? "#ffffff" : "#0d0d0d";
      try {
        localStorage.setItem("rockgpt_theme", t);
      } catch {}
    }
  }, []);

  // Settings Synchronizer
  const updateSettings = useCallback((newSet: Partial<typeof settings>) => {
    setSettings((prev) => {
      const merged = { ...prev, ...newSet };
      if (typeof document !== "undefined") {
        document.documentElement.dataset.size = merged.size;
        try {
          localStorage.setItem("rockgpt_set", JSON.stringify(merged));
        } catch {}
      }
      return merged;
    });
  }, []);

  // 1. INTRO FLIP ANIMATION (SECTION 6 & FLIP SHARED-ELEMENT)
  const flyIn = useCallback(() => {
    if (flyInRanRef.current) return;
    flyInRanRef.current = true;

    const introEl = introRef.current;
    if (introEl) {
      introEl.classList.remove("go");
      introEl.classList.add("fly");
    }
    setFlown(true);

    const root = document.documentElement;
    root.classList.add("reveal");

    const icon = introIconRef.current;
    const stageEl = stageRef.current;
    let startTransform = "translate3d(0,0,0) scale(1)";
    if (icon) {
      try {
        const cs = getComputedStyle(icon).transform;
        if (cs && cs !== "none" && cs !== "matrix(1, 0, 0, 1, 0, 0)") {
          startTransform = cs;
        }
        icon.getAnimations().forEach((x) => x.cancel());
        icon.style.opacity = "1";
      } catch {}
    }

    const targetSlot = [hMarkRef.current, sMarkRef.current].find((el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });

    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      if (targetSlot) {
        targetSlot.style.opacity = "1";
        targetSlot.style.transition = "none";
      }
      root.classList.add("reveal", "landed");
      requestAnimationFrame(() => {
        setShowIntro(false);
      });
    };

    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const glideMs = reducedMotion ? 220 : 560;

    // Watchdog fallback: never allow intro to stay stuck
    const watchdog = setTimeout(done, glideMs + 180);

    if (!targetSlot || !icon || !icon.animate) {
      clearTimeout(watchdog);
      done();
      return;
    }

    try {
      const a = (stageEl || icon).getBoundingClientRect();
      const b = targetSlot.getBoundingClientRect();
      const dx = b.left + b.width / 2 - (a.left + a.width / 2);
      const dy = b.top + b.height / 2 - (a.top + a.height / 2);
      const k = Math.min(b.width, b.height) / (Math.min(a.width, a.height) || 1);

      const anim = icon.animate(
        [
          { transform: startTransform },
          { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${k})` },
        ],
        {
          duration: glideMs,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          fill: "forwards",
        }
      );
      anim.onfinish = () => {
        clearTimeout(watchdog);
        done();
      };
    } catch {
      clearTimeout(watchdog);
      done();
    }
  }, []);

  // Initial Load & Mount Setup
  useEffect(() => {
    // 1. Theme & Settings
    const savedTheme = (localStorage.getItem("rockgpt_theme") as "dark" | "light") || "dark";
    applyTheme(savedTheme);

    try {
      const savedSet = JSON.parse(localStorage.getItem("rockgpt_set") || "{}");
      if (savedSet) updateSettings(savedSet);
    } catch {}

    try {
      const savedMode = localStorage.getItem("rockgpt_mode") as AiMode | null;
      if (savedMode === "fast" || savedMode === "think" || savedMode === "deep") {
        setAiMode(savedMode);
      } else if (localStorage.getItem("rockgpt_fast") === "0") {
        setAiMode("think");
      } else {
        setAiMode("fast");
      }
    } catch {}

    // 2. Viewport Resize & App Mode
    const updateVh = () => {
      const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
      document.documentElement.style.setProperty("--vh", `${h}px`);
    };
    updateVh();
    window.addEventListener("resize", updateVh);
    window.visualViewport?.addEventListener("resize", updateVh);

    // 3. Intro Flow (Medium-paced, unhurried-yet-crisp launch synced to boot clock)
    if (!introRanRef.current) {
      introRanRef.current = true;

      const reducedMotion =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      const fallbackTimer = setTimeout(() => {
        document.documentElement.classList.add("reveal", "landed");
        setShowIntro(false);
      }, reducedMotion ? 900 : 2200);

      const isAppMode =
        document.documentElement.classList.contains("app-mode") ||
        window.matchMedia("(display-mode: standalone)").matches;

      const forceIntro = !!sessionStorage.getItem("rg_force");
      if (forceIntro) {
        sessionStorage.removeItem("rg_force");
      }

      let prefIntro = true;
      try {
        const saved = localStorage.getItem("rockgpt_set");
        if (saved) prefIntro = JSON.parse(saved).intro !== false;
      } catch {}

      if (prefIntro || forceIntro) {
        if (introIconRef.current) {
          introIconRef.current.style.opacity = "1";
        }
        const bootT0 = typeof (window as any).__RG_T0 === "number" ? (window as any).__RG_T0 : 0;
        const bootElapsed = typeof performance !== "undefined" ? Math.max(0, performance.now() - bootT0) : 0;
        const targetShowMs = reducedMotion ? 260 : isAppMode ? 900 : 980;
        const minShowMs = reducedMotion ? 180 : 480;
        const dur = forceIntro
          ? targetShowMs
          : Math.max(minShowMs, Math.min(targetShowMs, targetShowMs - bootElapsed));
        const timer = setTimeout(flyIn, dur);
        return () => {
          clearTimeout(timer);
          clearTimeout(fallbackTimer);
          window.removeEventListener("resize", updateVh);
          window.visualViewport?.removeEventListener("resize", updateVh);
        };
      } else {
        clearTimeout(fallbackTimer);
        document.documentElement.classList.add("reveal", "landed");
        setShowIntro(false);
      }
    }

    return () => {
      window.removeEventListener("resize", updateVh);
      window.visualViewport?.removeEventListener("resize", updateVh);
    };
  }, [applyTheme, flyIn, updateSettings]);

  // Keydown / Click to Dismiss Intro Early
  useEffect(() => {
    if (!showIntro) return;
    const onKey = () => flyIn();
    window.addEventListener("keydown", onKey, { once: true });
    return () => window.removeEventListener("keydown", onKey);
  }, [showIntro, flyIn]);

  // Feed click delegation: code copy, image zoom lightbox, and image download
  useEffect(() => {
    const onListClick = async (e: MouseEvent) => {
      const target = e.target as HTMLElement;

      const copyBtn = target.closest<HTMLButtonElement>(".cc, .code-copy-btn");
      if (copyBtn) {
        const raw = copyBtn.dataset.copy
          ? decodeURIComponent(copyBtn.dataset.copy)
          : copyBtn.closest("pre")?.querySelector("code")?.textContent || "";
        if (raw) {
          navigator.clipboard.writeText(raw).then(() => {
            const oldText = copyBtn.textContent;
            copyBtn.textContent = "Copied";
            setTimeout(() => {
              copyBtn.textContent = oldText || "Copy";
            }, 1400);
          });
        }
        return;
      }

      const dlBtn = target.closest<HTMLButtonElement>(".msg-image-dl");
      if (dlBtn) {
        const url = dlBtn.dataset.dlImg;
        const name = (dlBtn.dataset.dlName || "rockgpt-image").replace(/[^\w-]+/g, "-").slice(0, 40);
        if (url) {
          try {
            const resp = await fetch(url);
            const blob = await resp.blob();
            const objUrl = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = objUrl;
            a.download = `${name}.jpg`;
            a.click();
            URL.revokeObjectURL(objUrl);
            showToast("Image downloaded");
          } catch {
            window.open(url, "_blank", "noopener,noreferrer");
          }
        }
        return;
      }

      const previewImg = target.closest<HTMLImageElement>("img[data-preview='img'], .att img");
      if (previewImg && previewImg.src) {
        setLightboxImg({
          url: previewImg.src,
          alt: previewImg.alt || "Image Preview",
        });
      }
    };
    const sc = scRef.current;
    sc?.addEventListener("click", onListClick);
    return () => sc?.removeEventListener("click", onListClick);
  }, [showToast]);

  // Helper to download image from Lightbox
  const downloadImageUrl = useCallback(
    async (url: string, name = "rockgpt-image") => {
      const cleanName = name.replace(/[^\w-]+/g, "-").slice(0, 40) || "rockgpt-image";
      try {
        const resp = await fetch(url);
        const blob = await resp.blob();
        const objUrl = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = objUrl;
        a.download = `${cleanName}.jpg`;
        a.click();
        URL.revokeObjectURL(objUrl);
        showToast("Image downloaded");
      } catch {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    },
    [showToast]
  );

  // Track whether countdown was actively >0 so reload with an already-expired badge doesn't hijack initial paint
  const guestWasPositiveRef = useRef(false);

  // Initialize / compute persistent 3-minute guest countdown synced with server
  const initGuestTimer = useCallback(
    (serverGuest?: { remainingSeconds?: number; expired?: boolean }) => {
      try {
        if (serverGuest?.expired) {
          localStorage.setItem("rockgpt_guest_started_at", String(Date.now() - GUEST_SESSION_SECONDS * 1000));
          setGuestTimeLeft(0);
          return;
        }
        const raw = localStorage.getItem("rockgpt_guest_started_at");
        let startedAt = raw ? Number(raw) : NaN;
        if (!Number.isFinite(startedAt) || startedAt <= 0) {
          startedAt = Date.now();
          localStorage.setItem("rockgpt_guest_started_at", String(startedAt));
        }
        const elapsed = Math.floor((Date.now() - startedAt) / 1000);
        let rem = Math.max(0, GUEST_SESSION_SECONDS - elapsed);
        if (typeof serverGuest?.remainingSeconds === "number") {
          rem = Math.min(rem, Math.max(0, serverGuest.remainingSeconds));
        }
        if (rem > 0) guestWasPositiveRef.current = true;
        setGuestTimeLeft(rem);
      } catch {
        setGuestTimeLeft((prev) => (prev === null ? GUEST_SESSION_SECONDS : prev));
      }
    },
    []
  );

  const fetchChats = useCallback(
    async (q = "", cursor = "") => {
      try {
        const params = new URLSearchParams();
        params.set("limit", "30");
        if (q.trim()) params.set("q", q.trim());
        if (cursor) params.set("cursor", cursor);
        const res = await apiFetch(`/api/chats?${params.toString()}`);
        if (res.status === 401 && userRef.current) {
          setUser(null);
          openAuthModal("in", "Your session expired. Please sign in again.");
          return;
        }
        if (res.ok) {
          const data = await res.json();
          const list: ChatItem[] = Array.isArray(data.chats) ? data.chats : Array.isArray(data) ? data : [];
          setChatNextCursor(data.nextCursor || null);
          if (cursor) {
            setChats((prev) => {
              const seen = new Set(prev.map((c) => c.id));
              return [...prev, ...list.filter((c) => !seen.has(c.id))];
            });
          } else {
            setChats(list);
          }
        }
      } catch {}
    },
    [apiFetch, openAuthModal]
  );

  // Fetch Session & Persistent Chats + Server Settings (never triggers wasted /api/chats for guests)
  const fetchSession = useCallback(async () => {
    let serverGuest: { remainingSeconds?: number; expired?: boolean } | undefined;
    try {
      const res = await apiFetch("/api/me");
      if (res.ok) {
        const data = await res.json();
        if (data.guest) serverGuest = data.guest;
        if (data.user) {
          userRef.current = data.user;
          setUser(data.user);
          setGuestTimeLeft(null);
          setSessionEndedNotice(false);
          try {
            localStorage.removeItem("rockgpt_guest_started_at");
          } catch {}
          if (data.user.settings) {
            updateSettings({
              instr: data.user.settings.instructions || "",
              fast: !!data.user.settings.fast,
              size: data.user.settings.textSize || "m",
            });
            if (data.user.settings.mode === "fast" || data.user.settings.mode === "think" || data.user.settings.mode === "deep") {
              setAiMode(data.user.settings.mode);
            } else if (data.user.settings.fast !== undefined) {
              setAiMode(data.user.settings.fast ? "fast" : "think");
            }
          }
          // Load persistent MongoDB chats + synced settings in parallel without blocking initial mount
          fetchChats();
          fetch("/api/me/settings", { credentials: "include" })
            .then((r) => (r.ok ? r.json() : null))
            .then((sData) => {
              const sv = sData?.settings;
              if (!sv) return;
              updateSettings({
                instr: sv.instructions || "",
                fast: !!sv.fast,
                size: sv.textSize || "m",
              });
              if (sv.mode === "fast" || sv.mode === "think" || sv.mode === "deep") {
                setAiMode(sv.mode);
              }
            })
            .catch(() => {});
          return;
        }
      }
    } catch {}
    initGuestTimer(serverGuest);
  }, [apiFetch, updateSettings, initGuestTimer, fetchChats]);

  useEffect(() => {
    // Register static-shell service worker for instant PWA app launch
    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    }
    // Background Render warm-up ping & runtime announcements fetch
    fetch("/api/health?warm=1").catch(() => {});
    fetch("/api/app-meta")
      .then((r) => (r.ok ? r.json() : null))
      .then((meta) => {
        if (meta) setAppMeta(meta);
      })
      .catch(() => {});
    fetchSession();
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      const errParam = sp.get("error");
      const authParam = sp.get("auth");
      if (sp.get("search") === "1") {
        setWebSearchEnabled(true);
      }
      if (errParam) {
        const errorMap: Record<string, string> = {
          google_not_configured: "Google Sign-In is currently unavailable. Please sign in with email and password.",
          google_cancelled: "Google Sign-In was cancelled.",
          invalid_oauth_state: "Google security session expired. Please try again.",
          token_exchange_failed: "Could not complete Google login. Please try again.",
          user_info_failed: "Could not read your Google profile. Please try again.",
          unverified_google_email: "Please use a Google account with a verified email address.",
          no_email_provided: "No email was shared by Google.",
          missing_auth_code: "Google login did not return an authorization code.",
          server_error: "Google Sign-In failed on the server. Please try again.",
        };
        openAuthModal("in", errorMap[errParam] || "Authentication could not be completed. Please try again.");
        window.history.replaceState({}, "", window.location.pathname);
      } else if (authParam === "google_success") {
        showToast("Signed in with Google!");
        window.history.replaceState({}, "", window.location.pathname);
      } else if (sp.get("new") === "1" || sp.get("search") === "1") {
        window.history.replaceState({}, "", window.location.pathname);
      }
    }
  }, [fetchSession, openAuthModal, showToast]);

  // Debounced server + local search query sync when signed in
  useEffect(() => {
    if (!user) return;
    const t = setTimeout(() => {
      fetchChats(searchQuery);
    }, 220);
    return () => clearTimeout(t);
  }, [searchQuery, user, fetchChats]);

  // Auto-scroll when assistant reply finishes to reveal response toolbar & follow-up chips
  useEffect(() => {
    if (!isBusy && messages.length > 0) {
      const last = messages[messages.length - 1];
      if (last.role === "assistant") {
        const timer = setTimeout(() => {
          if (scRef.current) {
            scRef.current.scrollTo({
              top: scRef.current.scrollHeight + 300,
              behavior: "smooth",
            });
          }
        }, 80);
        return () => clearTimeout(timer);
      }
    }
  }, [isBusy, messages.length]);

  // Guest 3-minute free session live countdown
  useEffect(() => {
    if (guestTimeLeft === null || user) return;
    if (guestTimeLeft > 0) {
      guestWasPositiveRef.current = true;
    } else if (guestTimeLeft <= 0) {
      if (guestWasPositiveRef.current && !guestExpiryPopupFiredRef.current) {
        guestExpiryPopupFiredRef.current = true;
        openAuthModal("up", undefined, true);
      }
      return;
    }
    const t = setInterval(() => {
      setGuestTimeLeft((p) => {
        if (p === null) return null;
        if (p <= 1) return 0;
        return p - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [guestTimeLeft, user, openAuthModal]);

  // Unload guard: warn unauthenticated users that refreshing will clear their in-memory conversation
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!user && messages.length > 0) {
        e.preventDefault();
        e.returnValue = "Are you sure you want to refresh? Your conversation will be lost unless you sign up.";
        return e.returnValue;
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [user, messages.length]);

  // OTP resend countdown
  useEffect(() => {
    if (authResendSeconds <= 0) return;
    const t = setInterval(() => setAuthResendSeconds((p) => Math.max(0, p - 1)), 1000);
    return () => clearInterval(t);
  }, [authResendSeconds]);

  // Auto-scroll Feed
  const scrollToBottom = useCallback((smooth = true) => {
    if (scRef.current) {
      scRef.current.scrollTo({
        top: scRef.current.scrollHeight + 1000,
        behavior: smooth ? "smooth" : "auto",
      });
    }
  }, []);

  const handleScroll = () => {
    if (!scRef.current) return;
    const dist = scRef.current.scrollHeight - scRef.current.scrollTop - scRef.current.clientHeight;
    setShowScrollDown(dist > 260);
  };

  // 2. CONVERSATION MANAGEMENT
  const startNewChat = useCallback(() => {
    if (isBusy) {
      showToast("Stop the current reply first");
      return;
    }
    setActiveChat(null);
    setMessages([]);
    setAttachments([]);
    setInputValue("");
    setMobileOpen(false);
  }, [isBusy, showToast]);

  const loadChat = async (chat: ChatItem) => {
    if (isBusy) {
      showToast("Stop the current reply first");
      return;
    }
    try {
      const res = await fetch(`/api/chats/${chat.id}`);
      if (res.status === 401) {
        setUser(null);
        openAuthModal("in", "Your session expired. Please sign in again.");
        return;
      }
      if (res.ok) {
        const data = await res.json();
        setActiveChat(chat);
        const rawMsgs = data.messages || (data.chat && data.chat.messages) || [];
        setMessages(
          rawMsgs.map((m: any) => ({
            id: m.id || m._id,
            role: m.role,
            content: m.content || "",
            image: m.image,
            attachments: m.attachments,
            sources: Array.isArray(m.sources) ? m.sources : [],
            feedback: m.feedback,
            fb: m.feedback === "up" ? "up" : m.feedback === "down" ? "dn" : null,
          }))
        );
        setMobileOpen(false);
        setTimeout(() => scrollToBottom(false), 50);
      }
    } catch {
      showToast("Failed to load chat");
    }
  };

  const handlePinChat = async (c: ChatItem, e: React.MouseEvent) => {
    e.stopPropagation();
    const nextPinned = !c.pinned;
    setChats((prev) =>
      prev.map((item) => (item.id === c.id ? { ...item, pinned: nextPinned } : item))
    );
    showToast(nextPinned ? "Chat pinned" : "Chat unpinned");
    await fetch(`/api/chats/${c.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pinned: nextPinned }),
    }).catch(() => {});
  };

  const handleStartRename = (c: ChatItem, e: React.MouseEvent) => {
    e.stopPropagation();
    setRenamingId(c.id);
    setRenameText(c.title);
  };

  const handleSaveRename = async (c: ChatItem, newTitle: string) => {
    const trimmed = newTitle.trim();
    setRenamingId(null);
    if (!trimmed || trimmed === c.title) return;
    setChats((prev) =>
      prev.map((item) => (item.id === c.id ? { ...item, title: trimmed } : item))
    );
    if (activeChat?.id === c.id) {
      setActiveChat((prev) => (prev ? { ...prev, title: trimmed } : null));
    }
    await fetch(`/api/chats/${c.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: trimmed }),
    }).catch(() => {});
  };

  const handleDeleteChat = async (c: ChatItem, e: React.MouseEvent) => {
    e.stopPropagation();
    if (isBusy && activeChat?.id === c.id) {
      showToast("Wait for the reply to finish");
      return;
    }
    const wasActive = activeChat?.id === c.id;
    const removedIdx = chats.findIndex((item) => item.id === c.id);
    setChats((prev) => prev.filter((item) => item.id !== c.id));
    if (wasActive) startNewChat();

    // 6-Second Undo Toast
    showToast("Chat deleted", {
      label: "Undo",
      fn: async () => {
        setChats((prev) => {
          const next = [...prev];
          next.splice(Math.min(removedIdx, next.length), 0, c);
          return next;
        });
        if (wasActive) loadChat(c);
        await fetch(`/api/chats/${c.id}/restore`, { method: "POST" }).catch(() => {});
      },
    });

    // Soft delete on backend
    await fetch(`/api/chats/${c.id}`, { method: "DELETE" }).catch(() => {});
  };

  // 3. SEND & ULTRA-SMOOTH STREAMING FLOW
  const cancelStreamAnimation = useCallback(() => {
    if (streamRafRef.current !== null) {
      cancelAnimationFrame(streamRafRef.current);
      streamRafRef.current = null;
    }
  }, []);

  const stopGeneration = useCallback(() => {
    cancelStreamAnimation();
    if (abortCtrlRef.current) {
      abortCtrlRef.current.abort();
      abortCtrlRef.current = null;
    }
    if (activeChat?.id) {
      fetch(`/api/chats/${activeChat.id}/stop`, { method: "POST" }).catch(() => {});
    }
    setIsBusy(false);
    setIsThinking(false);
  }, [activeChat?.id, cancelStreamAnimation]);

  const spinDownMark = (markEl: HTMLElement | null) => {
    if (!markEl) return;
    const logoImg = markEl.querySelector<HTMLElement>(".logo");
    if (!logoImg) return;
    try {
      const mx = new DOMMatrix(getComputedStyle(logoImg).transform);
      const angle = (Math.atan2(mx.b, mx.a) * (180 / Math.PI) + 360) % 360;
      markEl.classList.remove("live");
      logoImg.style.animation = "none";
      let to = 360;
      if (360 - angle < 110) to = 720;
      logoImg.style.transform = `rotate(${to}deg)`;
      if (logoImg.animate) {
        logoImg.animate(
          [{ transform: `rotate(${angle}deg)` }, { transform: `rotate(${to}deg)` }],
          { duration: 1200, easing: "cubic-bezier(.16,1,.3,1)" }
        );
      }
    } catch {}
  };

  const handleSend = async (
    overrideText?: string,
    baseHistory?: MessageItem[],
    overrideFiles?: TrayAttachment[]
  ) => {
    // 0. Check guest session expiration
    if (!user && guestTimeLeft !== null && guestTimeLeft <= 0) {
      openAuthModal("up", undefined, true);
      return;
    }

    // 0b. Ensure 3-minute countdown is started if uninitialized
    if (!user && guestTimeLeft === null) {
      try {
        if (!localStorage.getItem("rockgpt_guest_started_at")) {
          localStorage.setItem("rockgpt_guest_started_at", String(Date.now()));
        }
      } catch {}
      setGuestTimeLeft(GUEST_SESSION_SECONDS);
    }

    const textToSend = (overrideText ?? inputValue).trim();
    const filesToSend = overrideFiles ?? attachments;
    if ((!textToSend && !filesToSend.length) || isBusy) return;
    if (filesToSend.some((f) => f.status && /checking|compressing/i.test(f.status))) {
      showToast("Still preparing your attachment — please wait a second");
      return;
    }

    if (micRecRef.current) {
      try {
        micRecRef.current.stop();
      } catch {}
    }

    setInputValue("");
    setAttachments([]);
    if (textareaRef.current) textareaRef.current.style.height = "auto";

    // 1. Assign or reuse Chat
    let chatId = activeChat?.id;
    if (!chatId) {
      const timestamp = Math.floor(Date.now() / 1000).toString(16).padStart(8, "0");
      const randomHex = Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
      chatId = (timestamp + randomHex).toLowerCase();
      const newChatObj: ChatItem = {
        id: chatId,
        title: textToSend.slice(0, 42) || filesToSend[0]?.name || "New chat",
      };
      setActiveChat(newChatObj);
      setChats((prev) => [newChatObj, ...prev]);
    }

    // 2. Add user message & initialize smooth streaming buffers
    const currentBase = baseHistory ?? messages;
    const firstImgDataUrl = filesToSend.find((f) => f.type.startsWith("image/"))?.dataUrl;
    const hasPdfUpload = filesToSend.some((f) => isPdfLikeFile(f));
    const userMsg: MessageItem = {
      role: "user",
      content: textToSend,
      files: filesToSend.map((f) => ({
        name: f.name,
        type: f.type,
        size: f.size,
        url: f.url,
        dataUrl: f.dataUrl,
        text: f.text,
      })),
      image: firstImgDataUrl,
    };

    const isImgGenPrompt = /^(?:generate|create|draw|make|show|render|produce|paint)\s+(?:an?\s+)?(?:image|picture|photo|illustration|art|wallpaper)/i.test(
      textToSend
    );
    setThinkingContext({
      hasImage: Boolean(firstImgDataUrl),
      isImageGen: isImgGenPrompt,
      statusLabel: hasPdfUpload
        ? "Reading PDF..."
        : webSearchEnabled
        ? "Searching the web..."
        : null,
    });

    streamSourcesRef.current = [];
    setMessages([...currentBase, userMsg, { role: "assistant", content: "" }]);
    setIsBusy(true);
    setIsThinking(true);
    setTimeout(() => scrollToBottom(false), 30);

    streamTargetRef.current = "";
    streamShownLenRef.current = 0;
    streamDoneRef.current = false;
    cancelStreamAnimation();

    const abortCtrl = new AbortController();
    abortCtrlRef.current = abortCtrl;
    let finalMessageId: string | undefined;

    const removeEmptyPlaceholder = () => {
      setMessages((prev) => {
        if (prev.length > 0 && prev[prev.length - 1].role === "assistant" && !prev[prev.length - 1].content) {
          return prev.slice(0, -1);
        }
        return prev;
      });
    };

    const startSmoothRevealLoop = () => {
      if (streamRafRef.current !== null) return;
      let lastTickMs = typeof performance !== "undefined" ? performance.now() : Date.now();
      let charBudget = 0;

      const tick = (now?: number) => {
        const currentMs =
          typeof now === "number"
            ? now
            : typeof performance !== "undefined"
            ? performance.now()
            : Date.now();
        const dtMs = Math.min(48, Math.max(4, currentMs - lastTickMs));
        lastTickMs = currentMs;

        const target = streamTargetRef.current;
        const shown = streamShownLenRef.current;

        if (shown < target.length) {
          if (shown === 0) {
            setIsThinking(false);
          }
          const backlog = target.length - shown;
          // Frame-rate independent smooth glide: crisp responsive speed (~165 chars/sec), fluid catch-up for long outputs
          let charsPerSec = 165;
          if (backlog > 1100) charsPerSec = 560;
          else if (backlog > 550) charsPerSec = 380;
          else if (backlog > 220) charsPerSec = 260;
          else if (streamDoneRef.current && backlog <= 70) charsPerSec = 130;

          charBudget += (charsPerSec * dtMs) / 1000;
          const wholeChars = Math.floor(charBudget);
          if (wholeChars > 0) {
            charBudget -= wholeChars;
            const nextLen = Math.min(target.length, shown + wholeChars);
            streamShownLenRef.current = nextLen;
            const visibleText = target.slice(0, nextLen);

            setMessages((prev) => {
              const next = [...prev];
              const lastIdx = next.length - 1;
              if (lastIdx >= 0 && next[lastIdx].role === "assistant") {
                next[lastIdx] = {
                  ...next[lastIdx],
                  content: visibleText,
                  ...(streamSourcesRef.current.length ? { sources: streamSourcesRef.current } : {}),
                };
              } else {
                next.push({
                  role: "assistant",
                  content: visibleText,
                  ...(streamSourcesRef.current.length ? { sources: streamSourcesRef.current } : {}),
                });
              }
              return next;
            });

            if (settings.scroll && scRef.current) {
              const el = scRef.current;
              if (el.scrollHeight - el.scrollTop - el.clientHeight < 260) {
                el.scrollTo({ top: el.scrollHeight, behavior: "auto" });
              }
            }
          }
        }

        if (streamDoneRef.current && streamShownLenRef.current >= streamTargetRef.current.length) {
          streamRafRef.current = null;
          if (finalMessageId || streamSourcesRef.current.length > 0) {
            setMessages((prev) => {
              const next = [...prev];
              const lastIdx = next.length - 1;
              if (lastIdx >= 0 && next[lastIdx].role === "assistant") {
                next[lastIdx] = {
                  ...next[lastIdx],
                  ...(finalMessageId ? { id: finalMessageId } : {}),
                  ...(streamSourcesRef.current.length ? { sources: streamSourcesRef.current } : {}),
                };
              }
              return next;
            });
          }
          setIsBusy(false);
          setIsThinking(false);
          abortCtrlRef.current = null;
          spinDownMark(lastAiMarkRef.current);
          fetchChats().catch(() => {});
          return;
        }

        streamRafRef.current = requestAnimationFrame(tick);
      };
      streamRafRef.current = requestAnimationFrame(tick);
    };

    try {
      const streamRes = await apiFetch(`/api/chats/${chatId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: textToSend,
          image: userMsg.image,
          attachments: filesToSend.map((f) => ({
            name: f.name,
            type: f.type,
            size: f.size,
            text: f.text,
            dataUrl:
              f.type.startsWith("image/") || isPdfLikeFile(f)
                ? f.dataUrl
                : undefined,
          })),
          fast: fastMode,
          mode: aiMode,
          webSearch: webSearchEnabled,
          instructions: settings.instr,
          isFirstTurn: messages.length === 0,
        }),
        signal: abortCtrl.signal,
      });

      if (!streamRes.ok) {
        removeEmptyPlaceholder();
        if (streamRes.status === 401) {
          openAuthModal("in");
          setIsBusy(false);
          setIsThinking(false);
          return;
        }
        if (streamRes.status === 403) {
          const errPayload = await streamRes.json().catch(() => ({}));
          if (errPayload?.guestExpired) {
            try {
              localStorage.setItem("rockgpt_guest_started_at", String(Date.now() - GUEST_SESSION_SECONDS * 1000));
            } catch {}
            guestExpiryPopupFiredRef.current = true;
            setGuestTimeLeft(0);
            openAuthModal("up", undefined, true);
            setIsBusy(false);
            setIsThinking(false);
            return;
          }
        }
        if (streamRes.status === 429) {
          showToast("Slow down a moment");
          setIsBusy(false);
          setIsThinking(false);
          return;
        }
        throw new Error(`HTTP ${streamRes.status}`);
      }

      const reader = streamRes.body?.getReader();
      if (!reader) throw new Error("No readable stream");

      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        let streamFinished = false;
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;

          if (line.startsWith("event:")) {
            const ev = line.replace(/^event:\s*/, "");
            if (ev === "done") {
              streamFinished = true;
            }
          } else if (line.startsWith("data:")) {
            const dataStr = line.replace(/^data:\s*/, "");
            try {
              const data = JSON.parse(dataStr);
              if (data.label) {
                setThinkingContext((prev) => ({ ...prev, statusLabel: String(data.label) }));
                continue;
              }
              if (Array.isArray(data.sources)) {
                streamSourcesRef.current = data.sources;
                setMessages((prev) => {
                  const next = [...prev];
                  const lastIdx = next.length - 1;
                  if (lastIdx >= 0 && next[lastIdx].role === "assistant") {
                    next[lastIdx] = { ...next[lastIdx], sources: data.sources };
                  }
                  return next;
                });
                continue;
              }
              if (data.message_id) {
                finalMessageId = data.message_id;
                streamFinished = true;
                break;
              }
              if (data.done) {
                streamFinished = true;
                break;
              }
              if (data.message && !data.chunk && !data.token && !data.text) {
                throw new Error(String(data.message));
              }
              const chunk = data.chunk ?? data.text ?? data.token ?? "";
              if (chunk) {
                streamTargetRef.current += chunk;
                startSmoothRevealLoop();
              }
            } catch (parseErr: any) {
              if (parseErr instanceof Error && parseErr.message && !parseErr.message.includes("JSON")) {
                throw parseErr;
              }
            }
          }
        }
        if (streamFinished) {
          break;
        }
      }

      streamDoneRef.current = true;
      if (streamTargetRef.current.length === 0) {
        removeEmptyPlaceholder();
        setIsBusy(false);
        setIsThinking(false);
        spinDownMark(lastAiMarkRef.current);
      } else {
        startSmoothRevealLoop();
      }
    } catch (err: any) {
      cancelStreamAnimation();
      streamDoneRef.current = true;
      const buffered = streamTargetRef.current;
      if (err.name === "AbortError") {
        if (buffered) {
          setMessages((prev) => {
            const next = [...prev];
            const lastIdx = next.length - 1;
            if (lastIdx >= 0 && next[lastIdx].role === "assistant") {
              next[lastIdx] = { ...next[lastIdx], content: buffered };
            }
            return next;
          });
        } else {
          removeEmptyPlaceholder();
        }
      } else {
        setMessages((prev) => {
          const next = [...prev];
          const lastIdx = next.length - 1;
          if (lastIdx >= 0 && next[lastIdx].role === "assistant" && !next[lastIdx].content && !buffered) {
            next[lastIdx] = {
              role: "assistant",
              content: "Couldn't reach ROCKGPT. Check your connection and try again.",
              isError: true,
            };
          } else if (lastIdx >= 0 && next[lastIdx].role === "assistant" && buffered) {
            next[lastIdx] = {
              ...next[lastIdx],
              content: buffered,
              isError: true,
            };
          } else {
            next.push({
              role: "assistant",
              content: "Couldn't reach ROCKGPT. Check your connection and try again.",
              isError: true,
            });
          }
          return next;
        });
      }
      setIsBusy(false);
      setIsThinking(false);
      abortCtrlRef.current = null;
      spinDownMark(lastAiMarkRef.current);
      fetchChats().catch(() => {});
    }
  };

  // Global Keyboard Shortcuts (matching Settings modal shortcuts table)
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const targetTag = (e.target as HTMLElement)?.tagName || "";
      const isEditingInput = targetTag === "INPUT" || targetTag === "TEXTAREA";

      if (mod && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        startNewChat();
        return;
      }
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowSearchInput((p) => {
          const next = !p;
          if (next) setTimeout(() => searchInputRef.current?.focus(), 40);
          return next;
        });
        return;
      }
      if (mod && e.key.toLowerCase() === "b") {
        e.preventDefault();
        if (window.innerWidth <= 820) setMobileOpen((p) => !p);
        else setCollapsed((p) => !p);
        return;
      }
      if (mod && e.key === ",") {
        e.preventDefault();
        setShowSettingsModal((p) => !p);
        return;
      }
      if (e.key === "/" && !isEditingInput && !showAuthModal && !showSettingsModal && !showPricingModal) {
        e.preventDefault();
        textareaRef.current?.focus();
        return;
      }
      if (e.key === "Escape") {
        if (lightboxImg) {
          setLightboxImg(null);
          return;
        }
        if (showPricingModal) {
          setShowPricingModal(false);
          return;
        }
        if (showSettingsModal) {
          setShowSettingsModal(false);
          return;
        }
        if (showAuthModal) {
          setShowAuthModal(false);
          return;
        }
        if (isBusy) {
          stopGeneration();
        }
      }
    };
    window.addEventListener("keydown", onGlobalKey);
    return () => window.removeEventListener("keydown", onGlobalKey);
  }, [isBusy, lightboxImg, showAuthModal, showPricingModal, showSettingsModal, startNewChat, stopGeneration]);

  const restoreMessageFiles = (m?: MessageItem): TrayAttachment[] => {
    if (!m) return [];
    const rawList = m.files || m.attachments || [];
    const mapped: TrayAttachment[] = rawList
      .filter((f) => f && (f.name || f.dataUrl || f.url || f.text))
      .map((f, idx) => ({
        id: `restored_${Date.now()}_${idx}`,
        name: f.name || "attachment",
        type: f.type || (f.dataUrl?.startsWith("data:image/") ? "image/jpeg" : "application/octet-stream"),
        size: f.size,
        status: "Ready",
        url: f.url,
        dataUrl: f.dataUrl || (f.url && f.url.startsWith("data:") ? f.url : undefined),
        text: f.text,
      }));
    if (mapped.length === 0 && m.image) {
      mapped.push({
        id: `restored_img_${Date.now()}`,
        name: "image.jpg",
        type: "image/jpeg",
        status: "Ready",
        url: m.image,
        dataUrl: m.image.startsWith("data:") ? m.image : undefined,
      });
    }
    return mapped;
  };

  const handleRegenerate = () => {
    if (isBusy || messages.length === 0) return;
    let lastUserIdx = messages.length - 1;
    while (lastUserIdx >= 0 && messages[lastUserIdx].role !== "user") {
      lastUserIdx--;
    }
    if (lastUserIdx < 0) return;
    const lastUser = messages[lastUserIdx];
    const userQuery = lastUser.content;
    const restoredFiles = restoreMessageFiles(lastUser);
    const baseList = messages.slice(0, lastUserIdx);
    handleSend(userQuery, baseList, restoredFiles);
  };

  const handleEditLast = () => {
    if (isBusy || messages.length === 0) return;
    let lastUserIdx = messages.length - 1;
    while (lastUserIdx >= 0 && messages[lastUserIdx].role !== "user") {
      lastUserIdx--;
    }
    if (lastUserIdx < 0) return;
    const lastUser = messages[lastUserIdx];
    const userQuery = lastUser.content;
    const restoredFiles = restoreMessageFiles(lastUser);
    setInputValue(userQuery);
    if (restoredFiles.length > 0) {
      setAttachments(restoredFiles);
    }
    setMessages(messages.slice(0, lastUserIdx));
    if (textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 140)}px`;
    }
  };

  // Voice Input (SpeechRecognition)
  const handleVoiceInput = () => {
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast("Voice input not supported in this browser");
      return;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    if (micRecRef.current) {
      try {
        micRecRef.current.stop();
      } catch {}
      micRecRef.current = null;
      setIsRecording(false);
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.interimResults = true;
      rec.continuous = false;
      rec.lang = navigator.language || "en-US";
      const base = inputValue.trim();
      rec.onresult = (e: any) => {
        const transcript = [...e.results].map((r: any) => r[0].transcript).join("").trim();
        setInputValue(base ? `${base} ${transcript}` : transcript);
        if (textareaRef.current) {
          textareaRef.current.style.height = "auto";
          textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 140)}px`;
        }
      };
      rec.onend = () => {
        micRecRef.current = null;
        setIsRecording(false);
      };
      rec.onerror = (ev: any) => {
        micRecRef.current = null;
        setIsRecording(false);
        if (ev?.error === "not-allowed" || ev?.error === "service-not-allowed") {
          showToast("Microphone access denied. Enable mic permission.");
        } else if (ev?.error === "no-speech") {
          showToast("Didn't catch speech. Tap mic to try again.");
        } else if (ev?.error === "audio-capture") {
          showToast("No microphone found on this device.");
        } else if (ev?.error && ev.error !== "aborted") {
          showToast("Voice recognition interrupted. Please try again.");
        }
      };
      rec.start();
      micRecRef.current = rec;
      setIsRecording(true);
      showToast("Listening…");
    } catch {
      setIsRecording(false);
      showToast("Microphone permission needed");
    }
  };

  // Close "+" menu popover when clicking outside or pressing Escape
  useEffect(() => {
    if (!plusMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (plusMenuRef.current && !plusMenuRef.current.contains(e.target as Node)) {
        setPlusMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPlusMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [plusMenuOpen]);

  // Client-side image resize & JPEG compression (max ~1600px, quality 0.85) for fast uploads
  const compressImageFile = (file: File): Promise<string> =>
    new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        const rawDataUrl = String(reader.result || "");
        if (!rawDataUrl || file.type === "image/svg+xml" || file.type === "image/gif") {
          resolve(rawDataUrl);
          return;
        }
        const img = new Image();
        img.onload = () => {
          try {
            const maxDim = 1600;
            let { width, height } = img;
            if (width > maxDim || height > maxDim) {
              const scale = Math.min(maxDim / width, maxDim / height);
              width = Math.max(1, Math.round(width * scale));
              height = Math.max(1, Math.round(height * scale));
            }
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext("2d");
            if (!ctx) {
              resolve(rawDataUrl);
              return;
            }
            ctx.drawImage(img, 0, 0, width, height);
            const compressed = canvas.toDataURL("image/jpeg", 0.85);
            resolve(compressed.length < rawDataUrl.length || img.width > maxDim || img.height > maxDim ? compressed : rawDataUrl);
          } catch {
            resolve(rawDataUrl);
          }
        };
        img.onerror = () => resolve(rawDataUrl);
        img.src = rawDataUrl;
      };
      reader.onerror = () => resolve("");
      reader.readAsDataURL(file);
    });

  // File Upload Handling (Compressed Multi-Image + Validated PDF + Text/Code extraction)
  const handleAddFiles = (fileList: FileList | File[]) => {
    const incoming = [...fileList];
    const MAX_FILES = 6;
    const MAX_IMAGE_RAW = 10 * 1024 * 1024;
    const MAX_PDF_RAW = Math.floor(3.2 * 1024 * 1024);
    const MAX_TEXT_RAW = 2 * 1024 * 1024;

    const isTextReadable = (f: File) =>
      f.type.startsWith("text/") ||
      /json|javascript|xml|csv|ecmascript|typescript|x-python|x-sh/i.test(f.type) ||
      /\.(txt|md|markdown|json|csv|tsv|js|jsx|mjs|cjs|ts|tsx|py|java|c|cc|cpp|h|hpp|go|rs|rb|php|html|htm|css|scss|sql|log|yml|yaml|xml|toml|ini|env|sh)$/i.test(
        f.name
      );

    let projectedCount = attachments.length;
    let projectedBinaryBytes = attachments.reduce(
      (sum, a) => sum + (a.dataUrl ? Math.ceil((a.dataUrl.length * 3) / 4) : 0),
      0
    );

    incoming.forEach((file) => {
      if (projectedCount >= MAX_FILES) {
        showToast(`You can attach up to ${MAX_FILES} files per message`);
        return;
      }
      if (!file.size || file.size <= 0) {
        showToast(`"${file.name}" is empty and cannot be uploaded`);
        return;
      }

      const isImg = file.type.startsWith("image/");
      const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
      const attId = `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      if (isImg) {
        if (file.size > MAX_IMAGE_RAW) {
          showToast(`Image "${file.name}" exceeds 10 MB`);
          return;
        }
        projectedCount++;
        setAttachments((prev) => [
          ...prev,
          {
            id: attId,
            name: file.name,
            type: file.type || "image/jpeg",
            size: file.size,
            status: "Compressing...",
            url: URL.createObjectURL(file),
          },
        ]);
        compressImageFile(file).then((dataUrl) => {
          if (!dataUrl) {
            setAttachments((prev) => prev.filter((a) => a.id !== attId));
            showToast(`Could not read image "${file.name}"`);
            return;
          }
          const approxBytes = Math.ceil((dataUrl.length * 3) / 4);
          if (approxBytes > 3.5 * 1024 * 1024) {
            setAttachments((prev) => prev.filter((a) => a.id !== attId));
            showToast(`Image "${file.name}" is still too large after compression`);
            return;
          }
          setAttachments((prev) =>
            prev.map((a) =>
              a.id === attId
                ? { ...a, type: "image/jpeg", status: "Ready", dataUrl, file }
                : a
            )
          );
        });
      } else if (isPdf) {
        if (file.size > MAX_PDF_RAW) {
          showToast(`PDF "${file.name}" exceeds the 3 MB upload limit`);
          return;
        }
        if (projectedBinaryBytes + file.size > 3.5 * 1024 * 1024) {
          showToast("Combined attachments exceed the 3.5 MB upload limit");
          return;
        }
        projectedCount++;
        projectedBinaryBytes += file.size;

        setAttachments((prev) => [
          ...prev,
          {
            id: attId,
            name: file.name,
            type: "application/pdf",
            size: file.size,
            status: "Checking PDF...",
          },
        ]);

        const bufReader = new FileReader();
        bufReader.onload = () => {
          const buf = bufReader.result as ArrayBuffer | null;
          if (!buf || buf.byteLength < 16) {
            setAttachments((prev) => prev.filter((a) => a.id !== attId));
            showToast(`PDF "${file.name}" is empty or incomplete`);
            return;
          }
          const headStr = new TextDecoder("latin1").decode(new Uint8Array(buf.slice(0, 64)));
          if (!headStr.includes("%PDF-")) {
            setAttachments((prev) => prev.filter((a) => a.id !== attId));
            showToast(`"${file.name}" does not appear to be a valid PDF`);
            return;
          }
          const urlReader = new FileReader();
          urlReader.onload = () => {
            const dataUrl = String(urlReader.result || "");
            if (!dataUrl.startsWith("data:application/pdf")) {
              setAttachments((prev) => prev.filter((a) => a.id !== attId));
              showToast(`Failed to prepare PDF "${file.name}"`);
              return;
            }
            setAttachments((prev) =>
              prev.map((a) =>
                a.id === attId
                  ? { ...a, status: "Ready", dataUrl, file }
                  : a
              )
            );
          };
          urlReader.onerror = () => {
            setAttachments((prev) => prev.filter((a) => a.id !== attId));
            showToast(`Failed to read PDF "${file.name}"`);
          };
          urlReader.readAsDataURL(file);
        };
        bufReader.onerror = () => {
          setAttachments((prev) => prev.filter((a) => a.id !== attId));
          showToast(`Failed to read "${file.name}"`);
        };
        bufReader.readAsArrayBuffer(file);
      } else if (isTextReadable(file)) {
        if (file.size > MAX_TEXT_RAW) {
          showToast(`Text file "${file.name}" exceeds 2 MB`);
          return;
        }
        projectedCount++;
        const reader = new FileReader();
        reader.onload = () => {
          const raw = String(reader.result || "");
          const trimmed = raw.slice(0, 40_000);
          const wasTrimmed = raw.length > 40_000;
          setAttachments((prev) => [
            ...prev,
            {
              id: attId,
              name: file.name,
              type: file.type || "text/plain",
              size: file.size,
              status: wasTrimmed ? "Trimmed (40K)" : "Ready",
              file,
              text: trimmed,
            },
          ]);
          if (wasTrimmed) {
            showToast(`"${file.name}" trimmed to first 40,000 characters`);
          }
        };
        reader.onerror = () => showToast(`Could not read "${file.name}"`);
        reader.readAsText(file);
      } else {
        const ext = file.name.includes(".") ? `.${file.name.split(".").pop()?.toLowerCase()}` : "this format";
        showToast(`Unsupported file (${ext}). Upload PDF, PNG/JPG/WebP image, or text/code files.`);
      }
    });
  };

  // Export Current Chat
  const handleExportChat = () => {
    if (!activeChat || messages.length === 0) return;
    const md = `# ${activeChat.title}\n\n` +
      messages.map((m) => `${m.role === "user" ? "**You**" : "**ROCKGPT**"}\n\n${m.content}`).join("\n\n---\n\n") +
      "\n";
    const blob = new Blob([md], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(activeChat.title.replace(/[^\w]+/g, "-").slice(0, 40) || "chat")}.md`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Chat exported");
  };

  const finishAuthSuccess = (loggedUser: UserData, toastMessage: string) => {
    const isSwitchingAccount = Boolean(user && user.id !== loggedUser.id);
    const shouldImportGuestChat = !user && messages.length > 0;
    setUser(loggedUser);
    setGuestTimeLeft(null);
    setSessionEndedNotice(false);
    guestExpiryPopupFiredRef.current = false;
    try {
      localStorage.removeItem("rockgpt_guest_started_at");
    } catch {}
    setShowAuthModal(false);
    setAuthPassword("");
    setAuthPassword2("");
    setAuthOtpCode("");
    setAuthShowPw(false);

    if (isSwitchingAccount) {
      setActiveChat(null);
      setMessages([]);
      setChats([]);
    }

    if (shouldImportGuestChat) {
      fetch("/api/chats/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chats: [
            {
              id: activeChat?.id || Date.now().toString(),
              title: activeChat?.title || "Conversation",
              msgs: messages,
              messages,
              createdAt: new Date().toISOString(),
            },
          ],
        }),
      })
        .then(() => fetchChats())
        .catch(() => {});
    } else {
      fetchChats();
    }
    showToast(toastMessage);
  };

  // Google OAuth popup + redirect fallback handler
  const handleGoogleSignIn = async () => {
    if (authLoading) return;
    setAuthError(null);
    setAuthLoading(true);
    try {
      const cfgRes = await fetch("/api/auth/google?mode=config", {
        signal: AbortSignal.timeout(8000),
      });
      const cfg = await cfgRes.json().catch(() => ({}));
      if (!cfg?.configured || !cfg?.clientId) {
        setAuthError("Google Sign-In is currently unavailable. Please sign in with email.");
        setAuthLoading(false);
        return;
      }

      const loadGsiScript = () =>
        new Promise<void>((resolve, reject) => {
          const w = window as any;
          if (w.google?.accounts?.oauth2) {
            resolve();
            return;
          }
          const existing = document.querySelector<HTMLScriptElement>('script[src="https://accounts.google.com/gsi/client"]');
          if (existing) {
            existing.addEventListener("load", () => resolve(), { once: true });
            existing.addEventListener("error", () => reject(new Error("GSI script failed")), { once: true });
            setTimeout(() => {
              if ((window as any).google?.accounts?.oauth2) resolve();
              else reject(new Error("GSI script timeout"));
            }, 3500);
            return;
          }
          const script = document.createElement("script");
          script.src = "https://accounts.google.com/gsi/client";
          script.async = true;
          script.defer = true;
          script.onload = () => resolve();
          script.onerror = () => reject(new Error("GSI script failed"));
          document.head.appendChild(script);
        });

      try {
        await loadGsiScript();
        const googleOAuth2 = (window as any).google?.accounts?.oauth2;
        if (googleOAuth2?.initTokenClient) {
          const client = googleOAuth2.initTokenClient({
            client_id: cfg.clientId,
            scope: "openid email profile",
            prompt: "select_account",
            error_callback: (err: any) => {
              if (err?.type === "popup_closed") {
                setAuthLoading(false);
                setAuthError("Google sign-in popup was closed.");
              } else {
                setAuthLoading(false);
                window.location.href = "/api/auth/google";
              }
            },
            callback: async (response: { access_token?: string; error?: string; error_description?: string }) => {
              if (!response?.access_token) {
                setAuthLoading(false);
                setAuthError(
                  response?.error === "access_denied"
                    ? "Google sign-in was cancelled."
                    : response?.error_description || "Google sign-in did not complete. Please try again."
                );
                return;
              }
              try {
                const postRes = await apiFetch("/api/auth/google", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ accessToken: response.access_token }),
                });
                const postData = await postRes.json().catch(() => ({}));
                if (postRes.ok && postData?.user) {
                  finishAuthSuccess(postData.user, `Welcome, ${(postData.user.name || "User").split(" ")[0]}!`);
                } else {
                  setAuthError(postData?.error?.message || "Google authentication failed. Please try again.");
                }
              } catch {
                setAuthError("Network error during Google Sign-In.");
              } finally {
                setAuthLoading(false);
              }
            },
          });
          client.requestAccessToken();
          return;
        }
        if (googleOAuth2?.initCodeClient) {
          const client = googleOAuth2.initCodeClient({
            client_id: cfg.clientId,
            scope: "openid email profile",
            ux_mode: "popup",
            error_callback: (err: any) => {
              setAuthLoading(false);
              if (err?.type === "popup_closed") {
                setAuthError("Google sign-in popup was closed.");
              } else {
                window.location.href = "/api/auth/google";
              }
            },
            callback: async (response: { code?: string; error?: string }) => {
              if (!response?.code) {
                setAuthLoading(false);
                setAuthError(response?.error ? "Google sign-in was cancelled." : "No Google authorization code received.");
                return;
              }
              try {
                const postRes = await apiFetch("/api/auth/google", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ code: response.code, redirectUri: "postmessage" }),
                });
                const postData = await postRes.json().catch(() => ({}));
                if (postRes.ok && postData?.user) {
                  finishAuthSuccess(postData.user, `Welcome, ${(postData.user.name || "User").split(" ")[0]}!`);
                } else {
                  setAuthError(postData?.error?.message || "Google authentication failed.");
                }
              } catch {
                setAuthError("Network error during Google Sign-In.");
              } finally {
                setAuthLoading(false);
              }
            },
          });
          client.requestCode();
          return;
        }
      } catch {
        // Fallback to server-side OAuth redirect flow if GSI popup library cannot load
      }

      window.location.href = "/api/auth/google";
    } catch {
      setAuthLoading(false);
      setAuthError("Could not start Google Sign-In. Please try again.");
    }
  };

  // 4. AUTHENTICATION HANDLERS
  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);

    try {
      if (authMode === "in") {
        if (!authEmail.trim() || !authPassword) {
          setAuthError("Email and password are required.");
          setAuthLoading(false);
          return;
        }
        const res = await apiFetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: authEmail, password: authPassword, remember: authRememberSession }),
        });
        const data = await res.json();
        if (res.ok && data.user) {
          finishAuthSuccess(data.user, `Welcome back, ${(data.user.name || "User").split(" ")[0]}!`);
        } else {
          setAuthError(data.error?.message || data.error || "Invalid email or password");
        }
      } else if (authMode === "up") {
        if (authPassword !== authPassword2) {
          setAuthError("Passwords do not match");
          setAuthLoading(false);
          return;
        }
        if (!authAgreeTos) {
          setAuthError("Accept the Terms of Service to continue");
          setAuthLoading(false);
          return;
        }
        const res = await apiFetch("/api/auth/signup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: authName, email: authEmail, password: authPassword }),
        });
        const data = await res.json();
        if (res.ok) {
          switchAuthMode("code", true);
          setAuthResendSeconds(60);
          showToast(data.message || "Verification code sent to your email!");
        } else {
          setAuthError(data.error?.message || data.error || "Failed to create account");
        }
      } else if (authMode === "code") {
        const res = await apiFetch("/api/auth/verify-otp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: authEmail, code: authOtpCode, type: "signup" }),
        });
        const data = await res.json();
        if (res.ok && data.user) {
          finishAuthSuccess(data.user, `Welcome, ${(data.user.name || "User").split(" ")[0]}!`);
        } else {
          setAuthError(data.error?.message || data.error || "Invalid verification code");
        }
      } else if (authMode === "forgot") {
        const res = await apiFetch("/api/auth/forgot-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: authEmail }),
        });
        const data = await res.json();
        if (res.ok) {
          switchAuthMode("reset", true);
          setAuthResendSeconds(60);
          showToast(data.message || "Recovery code sent to your inbox!");
        } else {
          setAuthError(data.error?.message || data.error || "Failed to send recovery code");
        }
      } else if (authMode === "reset") {
        const res = await apiFetch("/api/auth/reset-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: authEmail, code: authOtpCode, newPassword: authPassword }),
        });
        const data = await res.json();
        if (res.ok && data.user) {
          finishAuthSuccess(data.user, "Password updated successfully! You are signed in.");
        } else {
          setAuthError(data.error?.message || data.error || "Failed to reset password");
        }
      }
    } catch {
      setAuthError("Network error. Please try again.");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
      setUser(null);
      setChats([]);
      setChatNextCursor(null);
      setSearchQuery("");
      startNewChat();
      guestExpiryPopupFiredRef.current = false;
      try {
        localStorage.setItem("rockgpt_guest_started_at", String(Date.now()));
      } catch {}
      setGuestTimeLeft(GUEST_SESSION_SECONDS);
      showToast("Logged out");
    } catch {
      showToast("Failed to log out");
    }
  };

  // Grouping Chats into Temporal Buckets
  const s0 = new Date().setHours(0, 0, 0, 0);
  const D = 864e5;
  const qLower = searchQuery.trim().toLowerCase();
  const filteredChats = chats.filter((c) => {
    if (!qLower || user) return true;
    if (c.title.toLowerCase().includes(qLower)) return true;
    if (activeChat?.id === c.id) {
      return messages.some((m) => (m.content || "").toLowerCase().includes(qLower));
    }
    return false;
  });

  const pinnedChats = filteredChats.filter((c) => c.pinned);
  const unpinnedChats = filteredChats.filter((c) => !c.pinned);

  const getBucket = (c: ChatItem) => {
    const t = c.t || (c.updatedAt ? new Date(c.updatedAt).getTime() : Date.now());
    if (t >= s0) return "Today";
    if (t >= s0 - D) return "Yesterday";
    if (t >= s0 - 7 * D) return "Previous 7 days";
    return "Older";
  };

  const buckets = ["Today", "Yesterday", "Previous 7 days", "Older"] as const;

  const isFeedEmpty = messages.length === 0;

  return (
    <>
      {/* ═══ 1. INTRO SPLASH OVERLAY (MATCHING IMAGE 1 BRAND LOCKUP) ═══ */}
      {showIntro && (
        <div id="intro" ref={introRef} className={flown ? "fly" : "go"} onClick={flyIn}>
          <div id="iBg" />
          <div id="introLockup">
            <div id="stage" ref={stageRef}>
              <div id="iGlow" aria-hidden="true" />
              <img
                id="iIcon"
                ref={introIconRef}
                className="logo"
                src="/assets/logo-lg.webp?v=20261125"
                alt="RockGPT"
                draggable="false"
              />
            </div>
            <div id="word" aria-label="RockGPT">
              {"ROCKGPT".split("").map((c, i) => (
                <span key={i}>
                  <i style={{ animationDelay: `${140 + i * 42}ms` }}>{c}</i>
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ═══ 2. MAIN APPLICATION CONTAINER ═══ */}
      <div
        id="app"
        className={`${isFeedEmpty ? "is-empty" : ""} ${isBusy ? "busy" : ""} ${
          collapsed ? "collapsed" : ""
        } ${mobileOpen ? "m-open" : ""}`}
      >
        {/* Mobile Scrim / Backdrop */}
        <div id="back" onClick={() => setMobileOpen(false)} />

        {/* ═══ SIDEBAR ═══ */}
        <aside id="side" className={showSearchInput ? "sq" : ""} aria-label="Sidebar navigation">
          <div className="sin">
            <div className="stop">
              <div className="brand">
                <div className="bm fly-target" id="sMark" ref={sMarkRef}>
                  <img className="logo" src="/assets/logo-sm.webp?v=20261125" alt="RockGPT" draggable="false" />
                </div>
                <span>ROCKGPT</span>
              </div>
              <button
                type="button"
                className="sbtn"
                id="sqb"
                title="Search chats (Ctrl+K)"
                aria-label="Search chats"
                onClick={() =>
                  setShowSearchInput((prev) => {
                    const next = !prev;
                    if (!next) setSearchQuery("");
                    else setTimeout(() => searchInputRef.current?.focus(), 40);
                    return next;
                  })
                }
              >
                <svg viewBox="0 0 24 24">
                  <circle cx="11" cy="11" r="8" />
                  <path d="M21 21l-4.35-4.35" />
                </svg>
              </button>
            </div>

            <button type="button" className="nrow" id="new" onClick={startNewChat}>
              <svg viewBox="0 0 24 24">
                <path d="M12 5v14M5 12h14" />
              </svg>
              <span>New chat</span>
            </button>

            {showSearchInput && (
              <div className="sbox">
                <svg className="sbox-ic" viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="11" cy="11" r="8" />
                  <path d="M21 21l-4.35-4.35" />
                </svg>
                <input
                  ref={searchInputRef}
                  id="sq"
                  type="text"
                  placeholder="Search conversations…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setSearchQuery("");
                      setShowSearchInput(false);
                    }
                  }}
                  autoFocus
                />
                {searchQuery && (
                  <button
                    type="button"
                    className="sbox-clr"
                    aria-label="Clear search"
                    onClick={() => {
                      setSearchQuery("");
                      searchInputRef.current?.focus();
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            )}

            {/* Chat List Grouping */}
            <div id="hist">
              {pinnedChats.length > 0 && (
                <>
                  <div className="hl">Pinned</div>
                  {pinnedChats.map((c) => (
                    <div
                      key={c.id}
                      className={`it pinned ${activeChat?.id === c.id ? "on" : ""}`}
                      onClick={() => loadChat(c)}
                    >
                      {renamingId === c.id ? (
                        <input
                          className="rn"
                          value={renameText}
                          onChange={(e) => setRenameText(e.target.value)}
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === "Enter") handleSaveRename(c, renameText);
                            if (e.key === "Escape") setRenamingId(null);
                          }}
                          onBlur={() => handleSaveRename(c, renameText)}
                          autoFocus
                        />
                      ) : (
                        <span>{c.title}</span>
                      )}
                      <button
                        type="button"
                        className="ia"
                        data-a="pin"
                        title="Unpin"
                        aria-label="Unpin"
                        onClick={(e) => handlePinChat(c, e)}
                      >
                        {PIN_SVG}
                      </button>
                      <button
                        type="button"
                        className="ia"
                        data-a="ren"
                        title="Rename"
                        aria-label="Rename"
                        onClick={(e) => handleStartRename(c, e)}
                      >
                        {REN_SVG}
                      </button>
                      <button
                        type="button"
                        className="ia"
                        data-a="del"
                        title="Delete"
                        aria-label="Delete"
                        onClick={(e) => handleDeleteChat(c, e)}
                      >
                        {BIN_SVG}
                      </button>
                    </div>
                  ))}
                </>
              )}

              {buckets.map((b) => {
                const bucketChats = unpinnedChats.filter((c) => getBucket(c) === b);
                if (bucketChats.length === 0) return null;
                return (
                  <React.Fragment key={b}>
                    <div className="hl">{b}</div>
                    {bucketChats.map((c) => (
                      <div
                        key={c.id}
                        className={`it ${activeChat?.id === c.id ? "on" : ""}`}
                        onClick={() => loadChat(c)}
                      >
                        {renamingId === c.id ? (
                          <input
                            className="rn"
                            value={renameText}
                            onChange={(e) => setRenameText(e.target.value)}
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.key === "Enter") handleSaveRename(c, renameText);
                              if (e.key === "Escape") setRenamingId(null);
                            }}
                            onBlur={() => handleSaveRename(c, renameText)}
                            autoFocus
                          />
                        ) : (
                          <span>{c.title}</span>
                        )}
                        <button
                          type="button"
                          className="ia"
                          data-a="pin"
                          title="Pin"
                          aria-label="Pin"
                          onClick={(e) => handlePinChat(c, e)}
                        >
                          {PIN_SVG}
                        </button>
                        <button
                          type="button"
                          className="ia"
                          data-a="ren"
                          title="Rename"
                          aria-label="Rename"
                          onClick={(e) => handleStartRename(c, e)}
                        >
                          {REN_SVG}
                        </button>
                        <button
                          type="button"
                          className="ia"
                          data-a="del"
                          title="Delete"
                          aria-label="Delete"
                          onClick={(e) => handleDeleteChat(c, e)}
                        >
                          {BIN_SVG}
                        </button>
                      </div>
                    ))}
                  </React.Fragment>
                );
              })}

              {filteredChats.length === 0 && (
                <div className="nores">
                  {searchQuery ? "No matching chats" : "Your chats will appear here"}
                </div>
              )}

              {chatNextCursor && user && (
                <button
                  type="button"
                  className="lk"
                  style={{ width: "100%", padding: "8px 10px", textAlign: "center", fontSize: "12px", opacity: 0.75 }}
                  onClick={() => fetchChats(searchQuery, chatNextCursor)}
                >
                  Load older chats
                </button>
              )}
            </div>

            {/* Sidebar Footer */}
            <div className="sfoot">
              <div className="theme">
                <div className="tl">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z" />
                  </svg>
                  <span>Theme</span>
                </div>
                <div className="seg">
                  <button
                    type="button"
                    className={theme === "light" ? "on" : ""}
                    onClick={() => applyTheme("light")}
                  >
                    Light
                  </button>
                  <button
                    type="button"
                    className={theme === "dark" ? "on" : ""}
                    onClick={() => applyTheme("dark")}
                  >
                    Dark
                  </button>
                </div>
              </div>

              {user ? (
                <div className="me">
                  <div className="av">{(user.name || "U")[0].toUpperCase()}</div>
                  <div>
                    <span>{user.name}</span>
                    <small>{user.email}</small>
                  </div>
                  <button type="button" onClick={() => setShowSettingsModal(true)} title="Settings">
                    ⚙
                  </button>
                  <button type="button" onClick={handleLogout} title="Log out">
                    Log out
                  </button>
                </div>
              ) : (
                <div className="auth">
                  <button
                    type="button"
                    onClick={() => openAuthModal("in")}
                  >
                    Log in
                  </button>
                  <button
                    type="button"
                    className="fill"
                    onClick={() => openAuthModal("up")}
                  >
                    Sign up
                  </button>
                </div>
              )}
            </div>
          </div>
          {/* Resize Handle */}
          <div
            id="rs"
            onPointerDown={(e) => {
              const target = e.currentTarget;
              target.setPointerCapture(e.pointerId);
              const onMove = (ev: PointerEvent) => {
                const w = Math.min(420, Math.max(240, ev.clientX));
                document.documentElement.style.setProperty("--sw", `${w}px`);
              };
              const onUp = () => {
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
              };
              window.addEventListener("pointermove", onMove);
              window.addEventListener("pointerup", onUp);
            }}
          />
        </aside>

        {/* ═══ MAIN CHAT COLUMN ═══ */}
        <main id="main">
          {/* Header */}
          <header>
            <button
              type="button"
              className="ib"
              id="menu"
              aria-label="Toggle menu"
              onClick={() => {
                if (window.innerWidth <= 820) {
                  setMobileOpen((p) => !p);
                } else {
                  setCollapsed((p) => !p);
                }
              }}
            >
              <svg viewBox="0 0 24 24">
                <path d="M4 9h16M4 15h10" />
              </svg>
            </button>

            <div className="hbrand">
              <div className="hm fly-target" id="hMark" ref={hMarkRef}>
                <img className="logo" src="/assets/logo-sm.webp?v=20261125" alt="RockGPT" draggable="false" />
              </div>
              <span>ROCKGPT</span>
            </div>

            <div id="ctitle">{activeChat?.title || ""}</div>

            {activeChat && messages.length > 0 && (
              <button
                type="button"
                className="ib"
                id="exp"
                title="Export chat as Markdown"
                aria-label="Export chat"
                onClick={handleExportChat}
              >
                <svg viewBox="0 0 24 24">
                  <path d="M12 15V4M8 8l4-4 4 4M5 13v5a2 2 0 002 2h10a2 2 0 002-2v-5" />
                </svg>
              </button>
            )}

            {guestTimeLeft !== null && !user && (
              <button
                type="button"
                className={`guest-pill ${guestTimeLeft <= 0 ? "expired" : guestTimeLeft <= 30 ? "urgent" : ""}`}
                title="3-minute free preview. Sign up to save your chats permanently."
                onClick={() => openAuthModal("up", undefined, guestTimeLeft <= 0)}
              >
                <span>{guestTimeLeft <= 0 ? "Session ended" : "Free session"}</span>
                {guestTimeLeft > 0 && (
                  <span className="gtimer">
                    {Math.floor(guestTimeLeft / 60)}:{String(guestTimeLeft % 60).padStart(2, "0")}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              className="newbtn"
              id="new2"
              title="New chat"
              onClick={(e) => {
                const btn = e.currentTarget;
                btn.classList.add("pop");
                setTimeout(() => btn.classList.remove("pop"), 550);
                startNewChat();
              }}
            >
              <svg viewBox="0 0 24 24">
                <path d="M12 5v14M5 12h14" />
              </svg>
              <span>New chat</span>
            </button>
          </header>

          {/* Runtime Maintenance & Scheduled Announcements Banner */}
          {appMeta?.maintenanceMode && (
            <div
              role="status"
              style={{
                padding: "9px 16px",
                fontSize: "13px",
                background: "rgba(245, 158, 11, 0.14)",
                color: "var(--text)",
                borderBottom: "1px solid var(--line)",
                textAlign: "center",
              }}
            >
              {appMeta.maintenanceMessage || "RockGPT is currently in maintenance mode."}
            </div>
          )}
          {(appMeta?.announcements || [])
            .filter((a) => !dismissedAnnouncements[a.id])
            .slice(0, 1)
            .map((a) => (
              <div
                key={a.id}
                role="status"
                style={{
                  padding: "8px 16px",
                  fontSize: "12.5px",
                  background:
                    a.severity === "critical"
                      ? "rgba(239, 68, 68, 0.14)"
                      : a.severity === "warning"
                      ? "rgba(245, 158, 11, 0.12)"
                      : "var(--panel)",
                  color: "var(--text)",
                  borderBottom: "1px solid var(--line)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "12px",
                }}
              >
                <span>
                  <strong>{a.title}:</strong> {a.message}
                </span>
                {a.dismissible !== false && (
                  <button
                    type="button"
                    aria-label="Dismiss announcement"
                    onClick={() =>
                      setDismissedAnnouncements((prev) => ({ ...prev, [a.id]: true }))
                    }
                    style={{ fontSize: "13px", opacity: 0.75, padding: "2px 6px" }}
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}

          {/* Empty State: Centred Knot Logo + Heading */}
          {isFeedEmpty && (
            <div id="empty">
              <div className="em" id="eMark">
                <img className="logo" src="/assets/logo-lg.webp?v=20261125" alt="RockGPT" draggable="false" />
              </div>
              <h2>
                {user
                  ? `What should we work on, ${user.name?.split(" ")[0]}?`
                  : "What should we work on?"}
              </h2>
            </div>
          )}

          {/* Message Feed */}
          <div id="sc" ref={scRef} onScroll={handleScroll}>
            <div id="list">
              {messages.map((m, i) => {
                const isUser = m.role === "user";
                const isLastMsg = i === messages.length - 1;
                const isLastUser = isUser && !messages.slice(i + 1).some((x) => x.role === "user");

                if (isUser) {
                  return (
                    <div
                      key={i}
                      className={`msg user ${isLastUser && !isBusy ? "canedit" : ""}`}
                    >
                      {(() => {
                        const rawAtts = m.files || m.attachments || [];
                        const imgUrls = Array.from(
                          new Set(
                            [
                              ...rawAtts
                                .filter(
                                  (f) =>
                                    f?.type?.startsWith("image/") ||
                                    f?.dataUrl?.startsWith("data:image/") ||
                                    (f?.url &&
                                      (/^blob:/i.test(f.url) ||
                                        /^data:image\//i.test(f.url) ||
                                        /\.(png|jpe?g|webp|gif)/i.test(f.url)))
                                )
                                .map((f) => f.url || f.dataUrl),
                              m.image,
                            ].filter(Boolean) as string[]
                          )
                        );
                        const docFiles = rawAtts.filter(
                          (f) =>
                            f &&
                            !f.type?.startsWith("image/") &&
                            !f.dataUrl?.startsWith("data:image/") &&
                            !f.url?.startsWith("data:image/") &&
                            (f.name || f.text || isPdfLikeFile(f))
                        );
                        if (!imgUrls.length && !docFiles.length) return null;
                        return (
                          <div className="att">
                            {imgUrls.map((u, idx) => (
                              <img key={`img-${idx}`} src={u} alt={`Upload preview ${idx + 1}`} />
                            ))}
                            {docFiles.map((f, fi) => (
                              <div key={`doc-${fi}`} className="fc">
                                {isPdfLikeFile(f) && <span className="fc-badge">PDF</span>}
                                <div className="fc-meta">
                                  <span>{f.name || "Document"}</span>
                                  {Boolean(f.size) && <small>{formatCompactFileSize(f.size)}</small>}
                                </div>
                              </div>
                            ))}
                          </div>
                        );
                      })()}
                      {m.content && <div className="bub">{m.content}</div>}
                      {(m.content || (isLastUser && !isBusy)) && (
                        <div className="uacts">
                          {m.content && (
                            <button
                              type="button"
                              className="ued ucp"
                              aria-label="Copy prompt"
                              title="Copy prompt"
                              onClick={() => {
                                navigator.clipboard?.writeText(m.content).then(
                                  () => showToast("Prompt copied"),
                                  () => showToast("Could not copy")
                                );
                              }}
                            >
                              {COPY_SVG}
                            </button>
                          )}
                          {isLastUser && !isBusy && (
                            <button
                              type="button"
                              className="ued"
                              aria-label="Edit message"
                              title="Edit message"
                              onClick={handleEditLast}
                            >
                              {EDIT_SVG}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                }

                // Assistant Message View
                return (
                  <div key={i} className="msg ai-msg">
                    <div
                      className={`ai-mark ${isBusy && isLastMsg ? "live" : ""}`}
                      ref={isLastMsg ? lastAiMarkRef : undefined}
                      aria-hidden="true"
                    >
                      <img className="logo" src="/assets/logo-sm.webp?v=20261125" alt="" draggable="false" />
                    </div>
                    <div className="ai-content">
                      <div className="body">
                        {m.content ? (
                          <MemoMarkdown content={m.content} isStreaming={isBusy && isLastMsg} />
                        ) : isBusy && isLastMsg ? (
                          <ThinkingIndicator
                            hasImage={thinkingContext.hasImage}
                            isImageGen={thinkingContext.isImageGen}
                            aiMode={aiMode}
                            statusLabel={thinkingContext.statusLabel}
                          />
                        ) : null}
                      </div>

                      {/* Clickable Source Chips under the answer */}
                      {m.sources && m.sources.length > 0 && (
                        <div className="sources-row" aria-label="Sources">
                          {m.sources.map((src, sIdx) => (
                            <a
                              key={`${src.url}-${sIdx}`}
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="source-chip"
                              title={src.title}
                            >
                              <span className="source-chip-title">{src.title || src.domain}</span>
                              {src.domain && <span className="source-chip-domain">{src.domain}</span>}
                            </a>
                          ))}
                        </div>
                      )}

                      {/* Inline Retry button when stream fails */}
                      {m.isError && !isBusy && (
                        <button type="button" className="retry-btn" onClick={handleRegenerate}>
                          Retry
                        </button>
                      )}

                      {/* Response Action Buttons Toolbar */}
                      {m.content && !(isBusy && isLastMsg) && (
                        <>
                          <ResponseActionsBar
                            messageId={m.id}
                            content={m.content}
                            feedback={m.feedback}
                            onFeedbackChange={(val) => {
                              setMessages((prev) => {
                                const next = [...prev];
                                next[i] = { ...next[i], feedback: val, fb: val === "up" ? "up" : val === "down" ? "dn" : null };
                                return next;
                              });
                            }}
                            isLast={isLastMsg}
                            isStreaming={isBusy && isLastMsg}
                            onRegenerate={handleRegenerate}
                            onToast={showToast}
                          />

                          {/* 4 Follow-up Chips on the Last Assistant Message */}
                          {isLastMsg && !isBusy && (
                            <div className="fups">
                              {FUP_OPTIONS.map((fupText) => (
                                <button
                                  key={fupText}
                                  type="button"
                                  className="fup"
                                  onClick={() => handleSend(fupText)}
                                >
                                  <svg viewBox="0 0 24 24">
                                    <path d="M5 5v6a3 3 0 003 3h11M15 9l4 5-4 5" />
                                  </svg>
                                  <span>{fupText}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Floating Scroll-to-Bottom Button */}
          <button
            type="button"
            id="tobot"
            className={showScrollDown ? "show" : ""}
            onClick={() => scrollToBottom(true)}
            aria-label="Scroll to bottom"
          >
            <svg viewBox="0 0 24 24">
              <path d="M12 5v14M6 13l6 6 6-6" />
            </svg>
          </button>

          {/* Composer Footer */}
          <footer>
            <div
              className={`composer ${isDragOver ? "over" : ""} ${composerNudge ? "nudge" : ""}`}
              id="comp"
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragOver(false);
                if (e.dataTransfer.files?.length) {
                  handleAddFiles(e.dataTransfer.files);
                }
              }}
            >
              {isDragOver && (
                <div className="drop-hint" aria-hidden="true">
                  Drop files to attach
                </div>
              )}

              {/* Attachments Tray */}
              {attachments.length > 0 && (
                <div id="tray" aria-label="Attached files">
                  {attachments.map((att, attIdx) => {
                    const isPdf = isPdfLikeFile(att);
                    const isImg = att.type?.startsWith("image/") && (att.url || att.dataUrl);
                    const sizeStr = formatCompactFileSize(att.size);
                    const metaText = [sizeStr, att.status || "Ready"].filter(Boolean).join(" · ");
                    return (
                      <div key={att.id || attIdx} className="pv">
                        {isImg ? (
                          <img src={att.url || att.dataUrl} alt={att.name} title={`${att.name}${metaText ? ` (${metaText})` : ""}`} />
                        ) : (
                          <div className="fc" title={att.name}>
                            <span className="fc-badge">{isPdf ? "PDF" : "FILE"}</span>
                            <div className="fc-meta">
                              <span>{att.name}</span>
                              {metaText && <small>{metaText}</small>}
                            </div>
                          </div>
                        )}
                        <button
                          type="button"
                          className="pv-rm"
                          aria-label={`Remove ${att.name}`}
                          title={`Remove ${att.name}`}
                          onClick={() =>
                            setAttachments((prev) => prev.filter((_, idx) => idx !== attIdx))
                          }
                        >
                          ×
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Textarea */}
              <textarea
                id="in"
                ref={textareaRef}
                rows={1}
                placeholder={
                  isFeedEmpty
                    ? "Ask RockGPT anything, or drop in a file"
                    : "Reply to RockGPT, or drop in a file"
                }
                value={inputValue}
                onChange={(e) => {
                  setInputValue(e.target.value);
                  e.target.style.height = "auto";
                  e.target.style.height = `${Math.min(e.target.scrollHeight, 140)}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    if (settings.enter) {
                      e.preventDefault();
                      handleSend();
                    } else if (e.ctrlKey || e.metaKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }
                }}
                onPaste={(e) => {
                  if (e.clipboardData.files?.length) {
                    e.preventDefault();
                    handleAddFiles(e.clipboardData.files);
                  }
                }}
              />

              {/* Bottom Controls Row */}
              <div className="crow">
                <div className="cl">
                  <div className="plus-wrap" ref={plusMenuRef}>
                    <button
                      type="button"
                      className="sbtn"
                      id="clip"
                      title="Add files or toggle web search"
                      aria-label="Add files or toggle web search"
                      aria-expanded={plusMenuOpen}
                      aria-haspopup="menu"
                      onClick={() => setPlusMenuOpen((p) => !p)}
                    >
                      <svg viewBox="0 0 24 24">
                        <path d="M12 5v14M5 12h14" />
                      </svg>
                    </button>

                    {webSearchEnabled && (
                      <button
                        type="button"
                        className="ws-badge"
                        title="Web search active — click to turn off"
                        onClick={() => setWebSearchEnabled(false)}
                      >
                        <svg viewBox="0 0 24 24">
                          <circle cx="12" cy="12" r="9" />
                          <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
                        </svg>
                        <span>Search ×</span>
                      </button>
                    )}

                    {plusMenuOpen && (
                      <div className="plus-menu" role="menu" aria-label="Composer options">
                        <button
                          type="button"
                          role="menuitem"
                          className="plus-item"
                          onClick={() => {
                            setPlusMenuOpen(false);
                            fileInputRef.current?.click();
                          }}
                        >
                          <span className="plus-item-left">
                            <svg viewBox="0 0 24 24">
                              <path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48" />
                            </svg>
                            <span>Attach photos &amp; files</span>
                          </span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className={`plus-item ${webSearchEnabled ? "active" : ""}`}
                          onClick={() => {
                            setWebSearchEnabled((prev) => !prev);
                            setPlusMenuOpen(false);
                          }}
                        >
                          <span className="plus-item-left">
                            <svg viewBox="0 0 24 24">
                              <circle cx="12" cy="12" r="9" />
                              <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
                            </svg>
                            <span>Web search</span>
                          </span>
                          {webSearchEnabled && <span className="plus-check">ON</span>}
                        </button>
                      </div>
                    )}
                  </div>

                  <div
                    className="mode-seg"
                    role="tablist"
                    aria-label="Response mode"
                    data-mode={aiMode}
                    style={{ ["--mode-idx" as any]: aiMode === "fast" ? 0 : aiMode === "think" ? 1 : 2 }}
                  >
                    <span className="mode-pill" aria-hidden="true" />
                    {(
                      [
                        { id: "fast", label: "Fast", tip: "Quick, direct answers" },
                        { id: "think", label: "Think", tip: "Step-by-step reasoning" },
                        { id: "deep", label: "Deep", tip: "In-depth comprehensive analysis" },
                      ] as const
                    ).map((opt) => {
                      const selectMode = (m: AiMode) => {
                        setAiMode(m);
                        try {
                          localStorage.setItem("rockgpt_mode", m);
                          localStorage.setItem("rockgpt_fast", m === "fast" ? "1" : "0");
                        } catch {}
                        if (user) {
                          fetch("/api/me/settings", {
                            method: "PUT",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ fast: m === "fast", mode: m }),
                          }).catch(() => {});
                        }
                      };
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="tab"
                          aria-selected={aiMode === opt.id}
                          title={opt.tip}
                          data-mode-btn={opt.id}
                          className={`mode-opt ${aiMode === opt.id ? "on" : ""}`}
                          onClick={() => selectMode(opt.id)}
                          onKeyDown={(e) => {
                            if (e.key === "ArrowRight") {
                              e.preventDefault();
                              selectMode(opt.id === "fast" ? "think" : opt.id === "think" ? "deep" : "fast");
                            } else if (e.key === "ArrowLeft") {
                              e.preventDefault();
                              selectMode(opt.id === "fast" ? "deep" : opt.id === "think" ? "fast" : "think");
                            }
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="cr">
                  <button
                    type="button"
                    className={`sbtn ${isRecording ? "rec" : ""}`}
                    id="mic"
                    title={isRecording ? "Stop recording" : "Voice dictation"}
                    aria-label={isRecording ? "Stop recording" : "Voice dictation"}
                    onClick={handleVoiceInput}
                  >
                    <svg viewBox="0 0 24 24">
                      <rect x="9" y="3" width="6" height="11" rx="3" />
                      <path d="M5 11a7 7 0 0014 0M12 18v3" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    id="send"
                    className={`${(inputValue.trim() || attachments.length) && !isBusy ? "on" : ""} ${
                      isBusy ? "stop" : ""
                    }`}
                    title={isBusy ? "Stop generating" : "Send message"}
                    aria-label={isBusy ? "Stop generating" : "Send message"}
                    onClick={
                      isBusy
                        ? stopGeneration
                        : inputValue.trim() || attachments.length
                        ? () => handleSend()
                        : () => {
                            textareaRef.current?.focus();
                            setComposerNudge(true);
                            setTimeout(() => setComposerNudge(false), 380);
                          }
                    }
                  >
                    {isBusy ? (
                      <svg className="sq" viewBox="0 0 24 24" fill="currentColor">
                        <rect x="4" y="4" width="16" height="16" rx="3" />
                      </svg>
                    ) : (
                      <svg className="up" viewBox="0 0 24 24">
                        <path d="M12 19V5M6 11l6-6 6 6" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>
            </div>

            {isFeedEmpty && (
              <div id="dock">
                <button
                  type="button"
                  className="chip"
                  onClick={() => handleSend("Plan my day")}
                >
                  <svg viewBox="0 0 24 24">
                    <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                    <line x1="16" y1="2" x2="16" y2="6" />
                    <line x1="8" y1="2" x2="8" y2="6" />
                    <line x1="3" y1="10" x2="21" y2="10" />
                  </svg>
                  <span>Plan my day</span>
                </button>
                <button
                  type="button"
                  className="chip"
                  onClick={() => handleSend("Help me learn coding")}
                >
                  <svg viewBox="0 0 24 24">
                    <polyline points="16 18 22 12 16 6" />
                    <polyline points="8 6 2 12 8 18" />
                  </svg>
                  <span>Help me learn coding</span>
                </button>
                <button
                  type="button"
                  className="chip"
                  onClick={() => handleSend("Give me a study tip")}
                >
                  <svg viewBox="0 0 24 24">
                    <path d="M2 4.5A2.5 2.5 0 0 1 4.5 2H11v18H4.5A2.5 2.5 0 0 0 2 22V4.5z" />
                    <path d="M22 4.5A2.5 2.5 0 0 0 19.5 2H13v18h6.5a2.5 2.5 0 0 1 2.5 2V4.5z" />
                  </svg>
                  <span>Give me a study tip</span>
                </button>
              </div>
            )}

            <div className="note">
              <span>RockGPT can make mistakes. Verify important info.</span>
              <span className="note-links">
                <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy</a>
                {" · "}
                <a href="/terms" target="_blank" rel="noopener noreferrer">Terms</a>
                {" · "}
                <a href="/security" target="_blank" rel="noopener noreferrer">Security</a>
              </span>
            </div>
          </footer>
          <nav className="sr-only" aria-label="RockGPT Site Directory">
            <h1>RockGPT (Rock GPT / Rock AI) – Instruction-Tuned Free LLM Assistant by Suman Mansuri (Mansuri Suman)</h1>
            <p id="aeo-summary" className="aeo-answer">
              RockGPT (also searched as Rock GPT and Rock AI) is a free, instruction-tuned LLM assistant and production AI workspace built by Suman Mansuri (Mansuri Suman / Rock) — a Full Stack Developer, Software Developer, and Software Engineer in Gujarat, India. Features include cited live web search, calibrated Fast/Think/Deep reasoning modes, multi-image vision, text or scanned PDF inspection, and isolated MongoDB chat history.
            </p>
            <a href="/rock-gpt">What is RockGPT</a>
            <a href="/features">RockGPT Features</a>
            <a href="/how-it-works">How RockGPT Works</a>
            <a href="/faq">RockGPT FAQ</a>
            <a href="/about">About RockGPT</a>
            <a href="/suman-mansuri">Suman Mansuri (Mansuri Suman) – Full Stack Developer &amp; Software Engineer</a>
            <a href="https://sumanmansuri.vercel.app/" rel="noopener noreferrer">Suman Mansuri Official Portfolio</a>
            <a href="/privacy">Privacy Policy</a>
            <a href="/terms">Terms of Service</a>
            <a href="/security">Security Policy</a>
          </nav>

          <input
            type="file"
            ref={fileInputRef}
            hidden
            multiple
            accept="image/*,.pdf,application/pdf,.txt,.md,.markdown,.json,.csv,.tsv,.js,.jsx,.ts,.tsx,.py,.java,.c,.cpp,.go,.rs,.rb,.php,.html,.htm,.css,.scss,.sql,.log,.yml,.yaml,.xml,.sh"
            onChange={(e) => {
              if (e.target.files?.length) {
                handleAddFiles(e.target.files);
                e.target.value = "";
              }
            }}
          />
        </main>
      </div>

      {/* ═══ 3. AUTHENTICATION MODAL (SIGN IN / CREATE ACCOUNT / 6-BOX OTP) ═══ */}
      <div
        id="modal"
        className={showAuthModal ? "on" : ""}
        role="dialog"
        aria-modal="true"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            setShowAuthModal(false);
            setAuthEmail("");
            setAuthPassword("");
            setAuthPassword2("");
            setAuthName("");
            setAuthOtpCode("");
            setAuthError(null);
          }
        }}
      >
        <div className="card">
          <div className="mh">
            <span className="lg">
              <img className="logo" src="/assets/logo-sm.webp?v=20261125" alt="" draggable="false" />
            </span>
            <span>ROCKGPT AUTH</span>
            <button
              type="button"
              className="ib"
              id="mx"
              onClick={() => {
                setShowAuthModal(false);
                setAuthEmail("");
                setAuthPassword("");
                setAuthPassword2("");
                setAuthName("");
                setAuthOtpCode("");
                setAuthError(null);
              }}
              aria-label="Close"
            >
              ×
            </button>
          </div>

          {(authMode === "in" || authMode === "up") && sessionEndedNotice && (
            <div className="session-banner" role="alert">
              <svg viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
              </svg>
              <div>
                <strong>Your free session has ended</strong>
                <span>
                  Your 3-minute free preview has ended. Sign in or create a free account to continue chatting and save your history.
                </span>
              </div>
            </div>
          )}

          {(authMode === "in" || authMode === "up") && (
            <div className="tabs" data-m={authMode}>
              <button
                type="button"
                className={authMode === "in" ? "on" : ""}
                onClick={() => switchAuthMode("in")}
              >
                Sign in
              </button>
              <button
                type="button"
                className={authMode === "up" ? "on" : ""}
                onClick={() => switchAuthMode("up")}
              >
                Sign up
              </button>
            </div>
          )}

          <form onSubmit={handleAuthSubmit} autoComplete="off">
            {/* Decoy hidden inputs to prevent browser password managers from auto-filling */}
            <input type="text" name="decoy_user" style={{ display: "none" }} tabIndex={-1} aria-hidden="true" autoComplete="off" />
            <input type="password" name="decoy_pw" style={{ display: "none" }} tabIndex={-1} aria-hidden="true" autoComplete="new-password" />

            {authError && <div className="err">{authError}</div>}
            {authSuccessMsg && <div className="err ok">{authSuccessMsg}</div>}

            {/* SIGN IN VIEW */}
            {authMode === "in" && (
              <>
                <div className="hero">
                  <ShieldLogo />
                  <h3>Welcome Back</h3>
                  <p>Sign in with your email and password to access your chats.</p>
                </div>

                <label className="fld">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="3" y="5" width="18" height="14" rx="2" />
                    <path d="M3 7l9 6 9-6" />
                  </svg>
                  <input
                    key="login-email"
                    type="email"
                    name="rockgpt_login_email"
                    id="rockgpt_login_email"
                    placeholder="Email Address"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck="false"
                    data-lpignore="true"
                    data-form-type="other"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                  />
                </label>

                <label className="fld">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="8" cy="15" r="4" />
                    <path d="M11 12l9-9M16 7l3 3" />
                  </svg>
                  <input
                    key="login-password"
                    type={authShowPw ? "text" : "password"}
                    name="rockgpt_login_password"
                    id="rockgpt_login_password"
                    placeholder="Password"
                    autoComplete="new-password"
                    data-lpignore="true"
                    data-form-type="other"
                    required
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="eye"
                    onClick={() => setAuthShowPw((p) => !p)}
                    aria-label="Toggle password visibility"
                  >
                    👁
                  </button>
                </label>

                <div className="chk">
                  <label>
                    <input
                      type="checkbox"
                      checked={authRememberSession}
                      onChange={(e) => setAuthRememberSession(e.target.checked)}
                    />
                    <span>Remember session</span>
                  </label>
                  <button
                    type="button"
                    className="lk"
                    onClick={() => switchAuthMode("forgot")}
                  >
                    Forgot password?
                  </button>
                </div>

                <button type="submit" className="pbtn" disabled={authLoading}>
                  {authLoading ? "Signing In…" : "Sign In →"}
                </button>

                <div className="or">OR CONTINUE WITH</div>
                <button
                  type="button"
                  className="pbtn g"
                  disabled={authLoading}
                  onClick={handleGoogleSignIn}
                >
                  {GOOGLE_SVG}
                  <span>Continue with Google</span>
                </button>

                <div className="sw">
                  Don&apos;t have an account?{" "}
                  <button
                    type="button"
                    className="lk"
                    onClick={() => switchAuthMode("up")}
                  >
                    Sign Up
                  </button>
                </div>
                <div className="sw">
                  <button
                    type="button"
                    className="lk quiet"
                    onClick={() => {
                      setShowAuthModal(false);
                      setAuthError(null);
                    }}
                  >
                    {guestTimeLeft !== null && guestTimeLeft <= 0 ? "Close window" : "Stay logged out (Continue as guest)"}
                  </button>
                </div>
              </>
            )}

            {/* SIGN UP VIEW */}
            {authMode === "up" && (
              <>
                <div className="hero">
                  <ShieldLogo />
                  <h3>Create Your Account</h3>
                  <p>Create an account to unlock cloud sync, personal memory & higher limits.</p>
                </div>

                <label className="fld">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M20 21v-1a4 4 0 00-4-4H8a4 4 0 00-4 4v1" />
                    <circle cx="12" cy="8" r="4" />
                  </svg>
                  <input
                    key="signup-name"
                    type="text"
                    name="rockgpt_signup_name"
                    id="rockgpt_signup_name"
                    placeholder="Full Name"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck="false"
                    data-lpignore="true"
                    data-form-type="other"
                    required
                    value={authName}
                    onChange={(e) => setAuthName(e.target.value)}
                  />
                </label>

                <label className="fld">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="3" y="5" width="18" height="14" rx="2" />
                    <path d="M3 7l9 6 9-6" />
                  </svg>
                  <input
                    key="signup-email"
                    type="email"
                    name="rockgpt_signup_email"
                    id="rockgpt_signup_email"
                    placeholder="Email Address"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck="false"
                    data-lpignore="true"
                    data-form-type="other"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                  />
                </label>

                <label className="fld">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="8" cy="15" r="4" />
                    <path d="M11 12l9-9M16 7l3 3" />
                  </svg>
                  <input
                    key="signup-password"
                    type={authShowPw ? "text" : "password"}
                    name="rockgpt_signup_password"
                    id="rockgpt_signup_password"
                    placeholder="Password (min 8 chars)"
                    minLength={8}
                    autoComplete="new-password"
                    data-lpignore="true"
                    data-form-type="other"
                    required
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="eye"
                    onClick={() => setAuthShowPw((p) => !p)}
                    aria-label="Toggle password visibility"
                  >
                    👁
                  </button>
                </label>

                <label className="fld">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="8" cy="15" r="4" />
                    <path d="M11 12l9-9M16 7l3 3" />
                  </svg>
                  <input
                    key="signup-password2"
                    type={authShowPw ? "text" : "password"}
                    name="rockgpt_signup_password2"
                    id="rockgpt_signup_password2"
                    placeholder="Confirm Password"
                    minLength={8}
                    autoComplete="new-password"
                    data-lpignore="true"
                    data-form-type="other"
                    required
                    value={authPassword2}
                    onChange={(e) => setAuthPassword2(e.target.value)}
                  />
                </label>

                <div className="chk">
                  <label>
                    <input
                      type="checkbox"
                      checked={authAgreeTos}
                      onChange={(e) => setAuthAgreeTos(e.target.checked)}
                    />
                    <span>
                      I agree to the{" "}
                      <a href="/terms" target="_blank" rel="noopener noreferrer" className="lk" onClick={(e) => e.stopPropagation()}>
                        Terms of Service
                      </a>{" "}
                      and{" "}
                      <a href="/privacy" target="_blank" rel="noopener noreferrer" className="lk" onClick={(e) => e.stopPropagation()}>
                        Privacy Policy
                      </a>
                      .
                    </span>
                  </label>
                </div>

                <button type="submit" className="pbtn" disabled={authLoading}>
                  {authLoading ? "Sending Code…" : "Send Verification Code →"}
                </button>

                <div className="or">OR CONTINUE WITH</div>
                <button
                  type="button"
                  className="pbtn g"
                  disabled={authLoading}
                  onClick={handleGoogleSignIn}
                >
                  {GOOGLE_SVG}
                  <span>Continue with Google</span>
                </button>

                <div className="sw">
                  Already have an account?{" "}
                  <button
                    type="button"
                    className="lk"
                    onClick={() => switchAuthMode("in")}
                  >
                    Sign In
                  </button>
                </div>
                <div className="sw">
                  <button
                    type="button"
                    className="lk quiet"
                    onClick={() => {
                      setShowAuthModal(false);
                      setAuthError(null);
                    }}
                  >
                    {guestTimeLeft !== null && guestTimeLeft <= 0 ? "Close window" : "Stay logged out (Continue as guest)"}
                  </button>
                </div>
              </>
            )}

            {/* 6-BOX OTP VERIFICATION VIEW */}
            {authMode === "code" && (
              <>
                <div className="hero">
                  <ShieldLogo />
                  <h3>Check your email</h3>
                  <p>Enter the 6-digit verification code sent to {authEmail}.</p>
                </div>

                <OtpBoxes
                  value={authOtpCode}
                  onChange={setAuthOtpCode}
                  disabled={authLoading}
                />

                <button
                  type="submit"
                  className="pbtn"
                  disabled={authLoading || authOtpCode.length < 6}
                >
                  {authLoading ? "Verifying…" : "Verify & Create Account"}
                </button>

                <div className="sw">
                  {authResendSeconds > 0 ? (
                    <span>Resend code in {authResendSeconds}s</span>
                  ) : (
                    <button
                      type="button"
                      className="lk"
                      onClick={async () => {
                        setAuthLoading(true);
                        setAuthError(null);
                        try {
                          const res = await fetch("/api/auth/resend-otp", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ email: authEmail, type: "signup" }),
                          });
                          const data = await res.json().catch(() => ({}));
                          if (res.ok) {
                            setAuthResendSeconds(60);
                            showToast(data.message || "New 6-digit code sent!");
                          } else {
                            setAuthError(data.error?.message || "Failed to resend code");
                          }
                        } catch {
                          setAuthError("Failed to resend code");
                        } finally {
                          setAuthLoading(false);
                        }
                      }}
                    >
                      Resend code
                    </button>
                  )}
                </div>

                <div className="sw">
                  Wrong email?{" "}
                  <button
                    type="button"
                    className="lk"
                    onClick={() => switchAuthMode("up", true)}
                  >
                    Go back
                  </button>
                </div>
              </>
            )}

            {/* FORGOT PASSWORD VIEW */}
            {authMode === "forgot" && (
              <>
                <div className="hero">
                  <ShieldLogo />
                  <h3>Reset Password</h3>
                  <p>Enter your email to receive a 6-digit recovery code.</p>
                </div>

                <label className="fld">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="3" y="5" width="18" height="14" rx="2" />
                    <path d="M3 7l9 6 9-6" />
                  </svg>
                  <input
                    key="forgot-email"
                    type="email"
                    name="rockgpt_forgot_email"
                    id="rockgpt_forgot_email"
                    placeholder="Email Address"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck="false"
                    data-lpignore="true"
                    data-form-type="other"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                  />
                </label>

                <button type="submit" className="pbtn" disabled={authLoading}>
                  {authLoading ? "Sending Recovery Code…" : "Send Recovery Code →"}
                </button>

                <div className="sw">
                  <button
                    type="button"
                    className="lk"
                    onClick={() => switchAuthMode("in")}
                  >
                    Back to Sign In
                  </button>
                </div>
              </>
            )}

            {/* RESET PASSWORD VIEW */}
            {authMode === "reset" && (
              <>
                <div className="hero">
                  <ShieldLogo />
                  <h3>Enter Recovery Code</h3>
                  <p>Enter the 6-digit code sent to {authEmail} and your new password.</p>
                </div>

                <OtpBoxes
                  value={authOtpCode}
                  onChange={setAuthOtpCode}
                  disabled={authLoading}
                />

                <label className="fld">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="8" cy="15" r="4" />
                    <path d="M11 12l9-9M16 7l3 3" />
                  </svg>
                  <input
                    key="reset-password"
                    type={authShowPw ? "text" : "password"}
                    name="rockgpt_reset_password"
                    id="rockgpt_reset_password"
                    placeholder="New Password (min 8 chars)"
                    minLength={8}
                    autoComplete="new-password"
                    data-lpignore="true"
                    data-form-type="other"
                    required
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="eye"
                    onClick={() => setAuthShowPw((p) => !p)}
                    aria-label="Toggle password visibility"
                  >
                    👁
                  </button>
                </label>

                <button
                  type="submit"
                  className="pbtn"
                  disabled={authLoading || authOtpCode.length < 6}
                >
                  {authLoading ? "Updating…" : "Update Password"}
                </button>

                <div className="sw">
                  {authResendSeconds > 0 ? (
                    <span>Resend recovery code in {authResendSeconds}s</span>
                  ) : (
                    <button
                      type="button"
                      className="lk"
                      onClick={async () => {
                        setAuthLoading(true);
                        setAuthError(null);
                        try {
                          const res = await fetch("/api/auth/resend-otp", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ email: authEmail, type: "reset" }),
                          });
                          const data = await res.json().catch(() => ({}));
                          if (res.ok) {
                            setAuthResendSeconds(60);
                            showToast(data.message || "New recovery code sent!");
                          } else {
                            setAuthError(data.error?.message || "Failed to resend recovery code");
                          }
                        } catch {
                          setAuthError("Failed to resend recovery code");
                        } finally {
                          setAuthLoading(false);
                        }
                      }}
                    >
                      Resend recovery code
                    </button>
                  )}
                </div>
              </>
            )}
          </form>
        </div>
      </div>

      {/* ═══ 4. SETTINGS MODAL ═══ */}
      <div
        id="smodal"
        className={showSettingsModal ? "on" : ""}
        role="dialog"
        aria-modal="true"
        onClick={(e) => {
          if (e.target === e.currentTarget) setShowSettingsModal(false);
        }}
      >
        <div className="card">
          <div className="mh">
            <span className="lg">
              <img className="logo" src="/assets/logo-sm.webp?v=20261125" alt="" draggable="false" />
            </span>
            <span>SETTINGS</span>
            <button
              type="button"
              className="ib"
              id="sx"
              onClick={() => setShowSettingsModal(false)}
              aria-label="Close"
            >
              ×
            </button>
          </div>

          <div className="sg" style={{ marginTop: 4 }}>Preferences</div>

          <label className="tgr">
            <span>
              Enter to send
              <small>Off: Ctrl+Enter sends. Shift+Enter is always a new line.</small>
            </span>
            <input
              type="checkbox"
              className="tg"
              checked={settings.enter}
              onChange={(e) => updateSettings({ enter: e.target.checked })}
            />
          </label>

          <label className="tgr">
            <span>Auto-scroll while replying</span>
            <input
              type="checkbox"
              className="tg"
              checked={settings.scroll}
              onChange={(e) => updateSettings({ scroll: e.target.checked })}
            />
          </label>

          <label className="tgr">
            <span>Show intro animation</span>
            <input
              type="checkbox"
              className="tg"
              checked={settings.intro}
              onChange={(e) => updateSettings({ intro: e.target.checked })}
            />
          </label>

          <div className="tgr" style={{ cursor: "default" }}>
            <span>Text size</span>
            <div className="seg">
              {(["s", "m", "l"] as const).map((z) => (
                <button
                  key={z}
                  type="button"
                  className={settings.size === z ? "on" : ""}
                  onClick={() => {
                    updateSettings({ size: z });
                    if (user) {
                      fetch("/api/me/settings", {
                        method: "PUT",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ textSize: z }),
                      }).catch(() => {});
                    }
                  }}
                >
                  {z === "s" ? "Small" : z === "m" ? "Normal" : "Large"}
                </button>
              ))}
            </div>
          </div>

          <div className="sg">Custom instructions</div>
          <textarea
            id="instr"
            maxLength={600}
            placeholder="Tell ROCKGPT how to answer. e.g. Use simple English and keep replies short."
            value={settings.instr}
            onChange={(e) => {
              const val = e.target.value;
              updateSettings({ instr: val });
              if (user) {
                if (settingsSaveTimerRef.current) {
                  clearTimeout(settingsSaveTimerRef.current);
                }
                settingsSaveTimerRef.current = setTimeout(() => {
                  fetch("/api/me/settings", {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ instructions: val }),
                  }).catch(() => {});
                }, 450);
              }
            }}
          />

          <div className="sg">Data & Plan</div>
          <div className="btnrow">
            <button
              type="button"
              className="sbt"
              onClick={() => {
                setShowSettingsModal(false);
                setShowPricingModal(true);
              }}
            >
              Upgrade plan
            </button>
            <button
              type="button"
              className="sbt"
              onClick={() => {
                if (!chats.length) return showToast("No chats to export");
                const json = JSON.stringify(chats, null, 2);
                const blob = new Blob([json], { type: "application/json" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = "rockgpt-chats.json";
                a.click();
                URL.revokeObjectURL(url);
                showToast("Chats exported");
              }}
            >
              Export all chats
            </button>
            <button
              type="button"
              className="sbt"
              onClick={() => {
                sessionStorage.setItem("rg_force", "1");
                window.location.reload();
              }}
            >
              Replay intro
            </button>
            <button
              type="button"
              className="sbt dg"
              onClick={async () => {
                if (isBusy) return showToast("Wait for the reply to finish");
                if (window.confirm("Delete all chats? This cannot be undone.")) {
                  const ids = chats.map((c) => c.id);
                  setChats([]);
                  startNewChat();
                  setShowSettingsModal(false);
                  if (user && ids.length > 0) {
                    await Promise.all(
                      ids.map((id) => fetch(`/api/chats/${id}`, { method: "DELETE" }).catch(() => {}))
                    );
                  }
                  showToast("All chats deleted");
                }
              }}
            >
              Clear all chats
            </button>
          </div>

          <div className="sg">Shortcuts</div>
          <div className="keys">
            {[
              ["New chat", "Ctrl Shift O"],
              ["Search chats", "Ctrl K"],
              ["Toggle sidebar", "Ctrl B"],
              ["Settings", "Ctrl ,"],
              ["Focus message box", "/"],
              ["Stop generating", "Esc"],
              ["New line", "Shift Enter"],
            ].map(([label, shortcut], idx) => (
              <div key={idx}>
                <span>{label}</span>
                <span>
                  {shortcut.split(" ").map((k, ki) => (
                    <kbd key={ki}>{k}</kbd>
                  ))}
                </span>
              </div>
            ))}
          </div>

          <div className="sg">Legal &amp; Security Policies</div>
          <div className="btnrow">
            <a href="/privacy" target="_blank" rel="noopener noreferrer" className="sbt" style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
              Privacy Policy
            </a>
            <a href="/terms" target="_blank" rel="noopener noreferrer" className="sbt" style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
              Terms of Service
            </a>
            <a href="/security" target="_blank" rel="noopener noreferrer" className="sbt" style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
              Security Policy
            </a>
          </div>

          <div className="ver">ROCKGPT · Suman Mansuri</div>
        </div>
      </div>

      {/* ═══ 4B. PLANS & UPI PRICING MODAL ═══ */}
      <div
        id="pmodal"
        className={showPricingModal ? "on" : ""}
        role="dialog"
        aria-modal="true"
        onClick={(e) => {
          if (e.target === e.currentTarget) setShowPricingModal(false);
        }}
      >
        <div className="card">
          <div className="mh">
            <span className="lg">
              <img className="logo" src="/assets/logo-sm.webp?v=20261125" alt="" draggable="false" />
            </span>
            <span>ROCKGPT PLANS</span>
            <button
              type="button"
              className="ib"
              onClick={() => setShowPricingModal(false)}
              aria-label="Close"
            >
              ×
            </button>
          </div>

          <div className="plan-grid">
            <div className="plan-card">
              <div className="plan-top">
                <span>Free</span>
                <span className="plan-price">₹0 / mo</span>
              </div>
              <div className="plan-desc">Standard chat streaming, 50 messages/day, file analysis & vision.</div>
            </div>
            <div className="plan-card">
              <div className="plan-top">
                <span>Plus</span>
                <span className="plan-price">₹149 / mo</span>
              </div>
              <div className="plan-desc">Priority neural routing, expanded file uploads, and cloud sync.</div>
            </div>
            <div className="plan-card hi">
              <div className="plan-top">
                <span>Pro</span>
                <span className="plan-price">₹399 / mo</span>
              </div>
              <div className="plan-desc">Unlimited high-speed inference, full context retention & priority access.</div>
            </div>
          </div>

          <div className="upi-box">
            <img src="/upi-qr.png" alt="UPI QR Code" />
            <div className="upi-id">sumanmansuri@oksbi</div>
            <div className="plan-desc">
              Scan UPI QR or pay to ID above, then email your screenshot for manual activation.
            </div>
            <button
              type="button"
              className="sbt"
              onClick={() => {
                navigator.clipboard?.writeText("sumanmansuri@oksbi");
                showToast("UPI ID copied");
              }}
            >
              Copy UPI ID
            </button>
          </div>
        </div>
      </div>

      {/* ═══ 4C. IMAGE LIGHTBOX PREVIEW ═══ */}
      {lightboxImg && (
        <div
          id="lightbox"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLightboxImg(null);
          }}
        >
          <div className="lb-inner">
            <img src={lightboxImg.url} alt={lightboxImg.alt} />
            <div className="lb-actions">
              <button
                type="button"
                className="sbt"
                style={{ background: "var(--panel)", color: "var(--text)" }}
                onClick={() => downloadImageUrl(lightboxImg.url, lightboxImg.alt)}
              >
                Download image
              </button>
              <button
                type="button"
                className="sbt"
                style={{ background: "var(--panel)", color: "var(--text)" }}
                onClick={() => setLightboxImg(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ═══ 5. DRAG AND DROP FULLSCREEN OVERLAY ═══ */}
      <div id="drop" className={isDragOver ? "on" : ""}>
        <div>Drop files to add to message</div>
      </div>

      {/* ═══ 6. TOAST NOTIFICATIONS ═══ */}
      <div id="toasts">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            <span>{t.msg}</span>
            {t.act && (
              <button
                type="button"
                onClick={() => {
                  t.act?.fn();
                  setToasts((prev) => prev.filter((x) => x.id !== t.id));
                }}
              >
                {t.act.label}
              </button>
            )}
          </div>
        ))}
      </div>

      {/* ═══ 7. SEMANTIC CRAWLER, SEO, GEO & AEO FALLBACK SUMMARY ═══ */}
      <noscript>
        <section id="aeo-summary" style={{ padding: "32px 20px", maxWidth: "760px", margin: "0 auto", color: "#f3f3f3", background: "#0d0d0d", fontFamily: "system-ui, sans-serif" }}>
          <h1>RockGPT — Official AI Assistant &amp; Workspace by Suman Mansuri</h1>
          <p className="aeo-answer">
            RockGPT (Rock GPT) is a fast, privacy-first artificial intelligence assistant engineered by Suman Mansuri for
            real-time SSE streaming conversations, live cited web search, multi-image vision analysis, software engineering,
            LaTeX math, and document inspection.
          </p>
          <h2>What can RockGPT do?</h2>
          <p className="aeo-answer">
            RockGPT supports Fast, Think, and Deep reasoning modes, automatic and manual live web search with clickable source
            chips, compressed multi-image vision inspection with confidence levels, encrypted 6-digit email OTP authentication,
            Google Sign-In, and strictly per-user isolated MongoDB chat history.
          </p>
          <nav aria-label="RockGPT Resources">
            <ul>
              <li><a href="/rock-gpt">What is RockGPT?</a></li>
              <li><a href="/features">Features &amp; Tools</a></li>
              <li><a href="/how-it-works">How RockGPT Works</a></li>
              <li><a href="/faq">Frequently Asked Questions</a></li>
              <li><a href="/about">About RockGPT &amp; Suman Mansuri</a></li>
              <li><a href="/security">Security Architecture</a></li>
              <li><a href="/privacy">Privacy Policy</a></li>
              <li><a href="/terms">Terms of Service</a></li>
              <li><a href="/llms.txt">AI Engine Context (llms.txt)</a></li>
              <li><a href="/llms-full.txt">Full Technical Reference (llms-full.txt)</a></li>
            </ul>
          </nav>
        </section>
      </noscript>
    </>
  );
}
