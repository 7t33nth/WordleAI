import type { ActiveGame, Locale, ThemeMode } from "../types";

const SETTINGS_KEY = "wordleai.settings.v1";
const CLIENT_KEY = "wordleai.client.v1";
const ACTIVE_KEY = "wordleai.active.v1";
const LAST_CONFIG_KEY = "wordleai.lastConfig.v1";
const CLIENT_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

let memoryClientId: string | null = null;

function createClientId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}

export interface LocalSettings {
  theme: ThemeMode;
  locale: Locale;
}

export function defaultLocale(): Locale {
  if (typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("ru")) {
    return "ru";
  }
  return "en";
}

export function defaultSettings(): LocalSettings {
  return { theme: "system", locale: defaultLocale() };
}

export function loadSettings(): LocalSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaultSettings();
    const parsed = JSON.parse(raw) as Partial<LocalSettings>;
    const theme: ThemeMode =
      parsed.theme === "light" || parsed.theme === "dark" || parsed.theme === "system"
        ? parsed.theme
        : "system";
    const locale: Locale = parsed.locale === "ru" ? "ru" : parsed.locale === "en" ? "en" : defaultLocale();
    return { theme, locale };
  } catch {
    return defaultSettings();
  }
}

export function saveSettings(settings: LocalSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* Storage can be unavailable in private mode; the app still works for this session. */
  }
}

export function getClientId(): string {
  if (memoryClientId) return memoryClientId;
  const created = createClientId();
  try {
    const existing = localStorage.getItem(CLIENT_KEY);
    if (existing && CLIENT_ID_PATTERN.test(existing)) {
      memoryClientId = existing;
      return existing;
    }
    localStorage.setItem(CLIENT_KEY, created);
    memoryClientId = created;
    return created;
  } catch {
    /* localStorage can be unavailable in private mode; keep a stable per-tab fallback. */
  }
  try {
    const existing = sessionStorage.getItem(CLIENT_KEY);
    if (existing && CLIENT_ID_PATTERN.test(existing)) {
      memoryClientId = existing;
      return existing;
    }
    sessionStorage.setItem(CLIENT_KEY, created);
  } catch {
    /* sessionStorage can also be blocked; the in-memory value keeps requests consistent. */
  }
  memoryClientId = created;
  return created;
}

export function loadActive(): ActiveGame | null {
  try {
    const raw = localStorage.getItem(ACTIVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveGame>;
    // Older releases stored extra ``kind``/``dailyDate`` fields.  They are
    // ignored so an in-flight session still restores after this update.
    if (
      typeof parsed.sessionId !== "string" ||
      typeof parsed.sessionToken !== "string" ||
      parsed.sessionToken.length === 0 ||
      typeof parsed.config !== "string" ||
      typeof parsed.language !== "string"
    ) {
      return null;
    }
    return {
      sessionId: parsed.sessionId,
      sessionToken: parsed.sessionToken,
      config: parsed.config,
      language: parsed.language,
      finished: parsed.finished === true,
    };
  } catch {
    return null;
  }
}

export function saveActive(active: ActiveGame): void {
  try {
    localStorage.setItem(ACTIVE_KEY, JSON.stringify(active));
  } catch {
    /* ignore */
  }
}

export function clearActive(): void {
  try {
    localStorage.removeItem(ACTIVE_KEY);
  } catch {
    /* ignore */
  }
}

export function loadLastConfig(): string | null {
  try {
    const raw = localStorage.getItem(LAST_CONFIG_KEY);
    if (!raw || typeof raw !== "string") return null;
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

export function saveLastConfig(configName: string): void {
  try {
    if (!configName) return;
    localStorage.setItem(LAST_CONFIG_KEY, configName);
  } catch {
    /* ignore */
  }
}
