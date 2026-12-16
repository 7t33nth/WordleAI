import type { TranslationKey } from "../i18n";
import type { Locale } from "../types";

export interface PluralForms {
  one: string;
  few: string;
  many: string;
}

export interface PluralKeys {
  one: TranslationKey;
  few: TranslationKey;
  many: TranslationKey;
}

function localeTag(locale: Locale): string {
  return locale === "ru" ? "ru-RU" : "en-US";
}

export function pluralForm(locale: Locale, n: number): keyof PluralForms {
  const category = new Intl.PluralRules(localeTag(locale)).select(n);
  if (category === "one") return "one";
  if (category === "few") return "few";
  return "many";
}

export function pluralize(locale: Locale, n: number, forms: PluralForms): string {
  return forms[pluralForm(locale, n)];
}

/** Picks the plural translation key for `n` so callers never hardcode one form. */
export function pluralKey(locale: Locale, n: number, keys: PluralKeys): TranslationKey {
  return keys[pluralForm(locale, n)];
}

/** Locale-aware fixed-precision decimal: 5 -> "5,00" in Russian, "5.00" in English. */
export function formatDecimal(value: number, locale: Locale, digits = 2): string {
  return new Intl.NumberFormat(localeTag(locale), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}
