import raw from "../data/research-metrics.json";
import type { Locale } from "../types";

export const researchMetrics = raw;

function localeTag(locale: Locale): string {
  return locale === "ru" ? "ru-RU" : "en-US";
}

export function metricInt(value: number, locale: Locale): string {
  return new Intl.NumberFormat(localeTag(locale), { maximumFractionDigits: 0 }).format(value);
}

export function metricDecimal(
  value: number,
  locale: Locale,
  minimumFractionDigits = 1,
  maximumFractionDigits = minimumFractionDigits,
): string {
  return new Intl.NumberFormat(localeTag(locale), {
    minimumFractionDigits,
    maximumFractionDigits,
  }).format(value);
}

export function metricPercent(
  value: number,
  locale: Locale,
  maximumFractionDigits = 1,
): string {
  return new Intl.NumberFormat(localeTag(locale), {
    style: "percent",
    minimumFractionDigits: 0,
    maximumFractionDigits,
  }).format(value);
}
