export type AdminSection =
  | "overview"
  | "users"
  | "conversations"
  | "settings"
  | "announcements"
  | "keys"
  | "security"
  | "audit";

export interface BootstrapResponse {
  authenticated: boolean;
  step?: "password" | "totp";
  csrfToken: string;
  admin?: {
    email: string;
    lastLoginAt: string | null;
  };
  expiresAt?: string;
}

export interface OverviewData {
  stats: {
    totalUsers: number;
    active24h: number;
    active7d: number;
    suspendedUsers: number;
    totalChats: number;
    totalMessages: number;
    messages24h: number;
    requests24h: number;
    errorRate24h: number;
    avgLatencyMs24h: number;
    tokens24h: number;
    tokensIn30d: number;
    tokensOut30d: number;
    cost24hUsd: number;
    cost30dUsd: number;
    budgetAlertTriggered: boolean;
    spendingAlertThresholdUsd: number;
  };
  series: Array<{
    date: string;
    requests: number;
    errors: number;
    tokens: number;
    costUsd: number;
  }>;
  health: {
    status: string;
    dbState: string;
    uptimeSec: number;
    rssMb: number;
    heapUsedMb: number;
    maintenanceMode: boolean;
    activeModel: string;
  };
}

export interface UserRow {
  id: string;
  name: string;
  email: string;
  authProvider: string;
  isVerified: boolean;
  plan: string;
  isSuspended: boolean;
  suspendedReason: string;
  dailyLimitOverride: number | null;
  chatCount: number;
  messageCount: number;
  lastLoginAt: string | null;
  createdAt: string | null;
}

export interface ConversationRow {
  id: string;
  title: string;
  model: string;
  userEmail: string;
  userName: string;
  messageCount: number;
  reported: boolean;
  reportReason: string;
  reportedAt: string | null;
  lastMessageAt: string | null;
}

export interface OpenedConversation {
  conversation: {
    id: string;
    title: string;
    ownerEmail: string;
    reported: boolean;
    reportReason: string;
  };
  messages: Array<{
    id: string;
    role: string;
    content: string;
    model: string;
    status: string;
    tokensIn: number;
    tokensOut: number;
    createdAt: string;
  }>;
}

export interface AiSettings {
  model: string;
  systemPromptOverride: string;
  temperature: number;
  maxTokens: number;
  globalRateLimitPerMin: number;
  userDailyLimit: number;
  guestDailyLimit: number;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  features: {
    webSearch: boolean;
    vision: boolean;
    pdf: boolean;
    voice: boolean;
    googleAuth: boolean;
    signup: boolean;
  };
}

export interface AnnouncementItem {
  id: string;
  title: string;
  message: string;
  severity: "info" | "warning" | "critical";
  isActive: boolean;
  dismissible: boolean;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
}

export interface KeysOverview {
  keys: Array<{
    provider: "groq" | "gemini";
    label: string;
    configured: boolean;
    last4: string | null;
    masked: string;
    source: string;
  }>;
  budget: {
    monthlyBudgetUsd: number;
    spendingAlertThresholdUsd: number;
    current30dSpendUsd: number;
    alertTriggered: boolean;
  };
  breakdown: Array<{
    provider: string;
    requests: number;
    tokensIn: number;
    tokensOut: number;
    costUsd: number;
  }>;
  rotationHistory: Array<{
    provider: string;
    label: string;
    last4: string;
    rotatedAt: string;
    rotatedBy: string;
  }>;
}

export interface SecurityOverview {
  recentAuthEvents: Array<{
    id: string;
    ts: string;
    action: string;
    outcome: string;
    ip: string;
    deviceId: string;
  }>;
  lockouts: Array<{
    id: string;
    key: string;
    targetType: string;
    targetValue: string;
    attempts: number;
    lockedUntil: string | null;
    isLocked: boolean;
  }>;
  sessions: Array<{
    id: string;
    ip: string;
    userAgent: string;
    lastActivityAt: string;
    expiresAt: string;
    isCurrent: boolean;
  }>;
  devices: Array<{
    id: string;
    label: string;
    userAgent: string;
    enrolledIp: string;
    lastSeenIp: string;
    lastSeenAt: string;
    revokedAt: string | null;
    isCurrent: boolean;
  }>;
}

export interface AuditLogRow {
  id: string;
  ts: string;
  action: string;
  outcome: string;
  ip: string;
  deviceId: string;
  targetType: string;
  targetId: string;
  reason: string;
  meta: Record<string, unknown>;
}
