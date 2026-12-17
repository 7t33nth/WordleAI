import { translate } from "../i18n";
import type { Locale } from "../types";

function setMeta(attribute: "name" | "property", key: string, content: string): void {
  let element = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`);
  if (!element) {
    element = document.createElement("meta");
    element.setAttribute(attribute, key);
    document.head.appendChild(element);
  }
  element.setAttribute("content", content);
}

/** Keep static document metadata in sync with the active interface language. */
export function applyDocumentMeta(locale: Locale): void {
  if (typeof document === "undefined") return;
  const title = translate(locale, "meta.title");
  const description = translate(locale, "meta.description");
  const imageAlt = translate(locale, "meta.ogImageAlt");
  const ogLocale = locale === "ru" ? "ru_RU" : "en_US";
  const alternateLocale = locale === "ru" ? "en_US" : "ru_RU";

  document.documentElement.lang = locale;
  document.title = title;

  setMeta("name", "description", description);
  setMeta("property", "og:title", title);
  setMeta("property", "og:description", description);
  setMeta("property", "og:locale", ogLocale);
  setMeta("property", "og:locale:alternate", alternateLocale);
  setMeta("property", "og:image:alt", imageAlt);
  setMeta("name", "twitter:title", title);
  setMeta("name", "twitter:description", description);
  setMeta("name", "twitter:image:alt", imageAlt);
}
