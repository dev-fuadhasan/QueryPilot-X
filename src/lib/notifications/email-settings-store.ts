import type { EmailNotificationConfig } from "./email-service";

const DEFAULT_SETTINGS: EmailNotificationConfig = {
  recipientEmail: "",
  fraudAlertsEnabled: true,
  dailyAnalysisEnabled: true,
  minSeverity: "HIGH",
};

interface GlobalEmailStore {
  __qpEmailSettingsStore?: Map<string, EmailNotificationConfig>;
  __qpLastDigestSentAt?: Map<string, number>;
}

const g = globalThis as unknown as GlobalEmailStore;
if (!g.__qpEmailSettingsStore) {
  g.__qpEmailSettingsStore = new Map<string, EmailNotificationConfig>();
}
if (!g.__qpLastDigestSentAt) {
  g.__qpLastDigestSentAt = new Map<string, number>();
}

const store = g.__qpEmailSettingsStore;
const digestCooldowns = g.__qpLastDigestSentAt;

export function getSessionSettingsKey(session: { projectRef?: string | null; projectName?: string | null } | null | undefined): string {
  return session?.projectRef || session?.projectName || "default_user";
}

export function getEmailNotificationSettings(key: string): EmailNotificationConfig {
  return store.get(key) || store.get("default_user") || { ...DEFAULT_SETTINGS };
}

export function saveEmailNotificationSettings(key: string, settings: EmailNotificationConfig): EmailNotificationConfig {
  store.set(key, settings);
  if (settings.recipientEmail) {
    store.set("default_user", settings);
  }
  return settings;
}

export function canSendDigestNow(cacheKey: string, cooldownMs = 5 * 60 * 1000): boolean {
  const last = digestCooldowns.get(cacheKey) || 0;
  const now = Date.now();
  if (now - last < cooldownMs) {
    return false;
  }
  digestCooldowns.set(cacheKey, now);
  return true;
}
