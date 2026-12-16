import type { TranslationKey } from "../i18n";
import { pluralKey } from "./plural";
import type { Catalog, Config, Locale } from "../types";

export function languageName(language: string, locale: Locale): string {
  try {
    const display = new Intl.DisplayNames([locale === "ru" ? "ru" : "en"], { type: "language" });
    const name = display.of(language) ?? language.toUpperCase();
    const languageLocale = locale === "ru" ? "ru" : "en";
    return name.length
      ? name[0].toLocaleUpperCase(languageLocale) + name.slice(1)
      : name;
  } catch {
    return language === "ru" ? "Русский" : language === "en" ? "English" : language.toUpperCase();
  }
}

export function modeLabel(
  mode: string,
  t: (key: TranslationKey, params?: Record<string, string | number>) => string,
): string {
  if (mode === "normal") return t("mode.normal");
  if (mode === "hard") return t("mode.hard");
  if (mode === "strict_candidate") return t("mode.strict_candidate");
  return mode;
}

export function configSummary(
  config: Config,
  locale: Locale,
  t: (key: TranslationKey, params?: Record<string, string | number>) => string,
): string {
  const letters = t(
    pluralKey(locale, config.word_length, {
      one: "common.lettersOne",
      few: "common.lettersFew",
      many: "common.lettersMany",
    }),
    { n: config.word_length },
  );
  return `${languageName(config.language, locale)} · ${letters} · ${modeLabel(config.mode, t)}`;
}

export function formatPercent(value: number): string {
  return `${Math.round(value)}%`;
}

function preferredConfig(configs: Config[]): Config | undefined {
  return configs.find((config) => config.mode === "normal") ?? configs[0];
}

export function firstConfigName(catalog: Catalog): string {
  for (const language of catalog.languages) {
    for (const length of Object.keys(language.lengths).sort((a, b) => Number(a) - Number(b))) {
      const configs = language.lengths[length];
      const chosen = preferredConfig(configs);
      if (chosen) return chosen.name;
    }
  }
  return "";
}

export function normalizeInput(
  value: string,
  alphabet: string[],
  variants: Record<string, string>,
): string {
  const lowered = value.toLocaleLowerCase();
  return [...lowered]
    .map((letter) => variants[letter] ?? letter)
    .filter((letter) => alphabet.includes(letter))
    .join("");
}
