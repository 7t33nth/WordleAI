import type { ActiveGame, Locale, ThemeMode } from "../types";

const SETTINGS_KEY = "wordleai.settings.v1";
const CLIENT_KEY = "wordleai.client.v1";
const ACTIVE_KEY = "wordleai.active.v1";

export interface LocalSettings {
  theme: ThemeMode;
  locale: Locale;
  dailyLanguage: string;
}

export function defaultLocale(): Locale {
  if (typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("ru")) {
    return "ru";
  }
  return "en";
}

export function defaultSettings(): LocalSettings {
  return { theme: "system", locale: defaultLocale(), dailyLanguage: "en" };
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
    const dailyLanguage =
      typeof parsed.dailyLanguage === "string" && /^[a-z]{2}$/.test(parsed.dailyLanguage)
        ? parsed.dailyLanguage
        : "en";
    return { theme, locale, dailyLanguage };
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
  try {
    const existing = localStorage.getItem(CLIENT_KEY);
    if (existing && /^[A-Za-z0-9_-]{8,64}$/.test(existing)) return existing;
    const created =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    localStorage.setItem(CLIENT_KEY, created);
    return created;
  } catch {
    return `guest-${Math.random().toString(36).slice(2, 12)}`;
  }
}

export function loadActive(): ActiveGame | null {
  try {
    const raw = localStorage.getItem(ACTIVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveGame>;
    if (
      typeof parsed.sessionId !== "string" ||
      (parsed.kind !== "infinite" && parsed.kind !== "daily") ||
      typeof parsed.config !== "string" ||
      typeof parsed.language !== "string"
    ) {
      return null;
    }
    return {
      sessionId: parsed.sessionId,
      kind: parsed.kind,
      config: parsed.config,
      language: parsed.language,
      dailyDate: typeof parsed.dailyDate === "string" ? parsed.dailyDate : null,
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
