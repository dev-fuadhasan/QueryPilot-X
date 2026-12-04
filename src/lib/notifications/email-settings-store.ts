import { createHash } from "node:crypto";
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

/**
 * Produces a strictly isolated workspace key per Supabase project or Postgres DB.
 * Never falls back to a shared global key so users/orgs cannot see each other's emails.
 */
export function getSessionSettingsKey(
  session: {
    mode?: string | null;
    projectRef?: string | null;
    projectName?: string | null;
    dbUrl?: string | null;
  } | null | undefined
): string {
  if (!session) return "";
  if (session.projectRef && session.projectRef.trim()) {
    return `sb_${session.projectRef.trim()}`;
  }
  if (session.dbUrl && session.dbUrl.trim()) {
    const hash = createHash("sha256").update(session.dbUrl.trim()).digest("hex").slice(0, 16);
    return `pg_${hash}`;
  }
  if (session.projectName && session.projectName.trim()) {
    return `proj_${session.projectName.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "_")}`;
  }
  return "";
}

export function getEmailNotificationSettings(key: string): EmailNotificationConfig {
  if (!key) {
    return { ...DEFAULT_SETTINGS };
  }
  return store.get(key) || { ...DEFAULT_SETTINGS };
}

export function saveEmailNotificationSettings(
  key: string,
  settings: EmailNotificationConfig
): EmailNotificationConfig {
  if (!key) {
    return settings;
  }
  store.set(key, settings);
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
