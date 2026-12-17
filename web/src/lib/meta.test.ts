import { afterEach, beforeEach, describe, expect, it } from "vitest";
import indexHtml from "../../index.html?raw";
import { en, ru } from "../i18n";
import { applyDocumentMeta } from "./meta";

function loadStaticHead(): void {
  const head = indexHtml.match(/<head>([\s\S]*?)<\/head>/i)?.[1] ?? "";
  const lang = indexHtml.match(/<html[^>]*\blang="([^"]+)"/i)?.[1];
  document.head.innerHTML = head;
  if (lang) document.documentElement.lang = lang;
}

function metaContent(attribute: "name" | "property", key: string): string | null {
  return document.head
    .querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`)
    ?.getAttribute("content") ?? null;
}

beforeEach(() => {
  loadStaticHead();
});

afterEach(() => {
  document.head.innerHTML = "";
  document.documentElement.lang = "ru";
});

describe("static document metadata", () => {
  it("ships localized title, description and social preview tags in index.html", () => {
    expect(document.documentElement.lang).toBe("ru");
    expect(document.title).toBe(ru["meta.title"]);
    expect(metaContent("name", "description")).toBe(ru["meta.description"]);
    expect(metaContent("property", "og:type")).toBe("website");
    expect(metaContent("property", "og:site_name")).toBe("WordleAI");
    expect(metaContent("property", "og:title")).toBe(ru["meta.title"]);
    expect(metaContent("property", "og:description")).toBe(ru["meta.description"]);
    expect(metaContent("property", "og:locale")).toBe("ru_RU");
    expect(metaContent("property", "og:locale:alternate")).toBe("en_US");
    expect(metaContent("property", "og:image")).toBe("/og-image.png");
    expect(metaContent("property", "og:image:width")).toBe("1200");
    expect(metaContent("property", "og:image:height")).toBe("630");
    expect(metaContent("property", "og:image:alt")).toBe(ru["meta.ogImageAlt"]);
    expect(metaContent("name", "twitter:card")).toBe("summary_large_image");
    expect(metaContent("name", "twitter:title")).toBe(ru["meta.title"]);
    expect(metaContent("name", "twitter:description")).toBe(ru["meta.description"]);
    expect(metaContent("name", "twitter:image")).toBe("/og-image.png");
    expect(metaContent("name", "twitter:image:alt")).toBe(ru["meta.ogImageAlt"]);
  });
});

describe("applyDocumentMeta", () => {
  it("syncs language, title and social metadata when the locale changes", () => {
    applyDocumentMeta("en");

    expect(document.documentElement.lang).toBe("en");
    expect(document.title).toBe(en["meta.title"]);
    expect(metaContent("name", "description")).toBe(en["meta.description"]);
    expect(metaContent("property", "og:title")).toBe(en["meta.title"]);
    expect(metaContent("property", "og:description")).toBe(en["meta.description"]);
    expect(metaContent("property", "og:locale")).toBe("en_US");
    expect(metaContent("property", "og:locale:alternate")).toBe("ru_RU");
    expect(metaContent("property", "og:image:alt")).toBe(en["meta.ogImageAlt"]);
    expect(metaContent("name", "twitter:title")).toBe(en["meta.title"]);
    expect(metaContent("name", "twitter:description")).toBe(en["meta.description"]);
    expect(metaContent("name", "twitter:image:alt")).toBe(en["meta.ogImageAlt"]);

    applyDocumentMeta("ru");

    expect(document.documentElement.lang).toBe("ru");
    expect(document.title).toBe(ru["meta.title"]);
    expect(metaContent("property", "og:locale")).toBe("ru_RU");
    expect(metaContent("property", "og:locale:alternate")).toBe("en_US");
  });

  it("creates missing metadata elements instead of failing", () => {
    document.head.innerHTML = "";

    applyDocumentMeta("en");

    expect(document.title).toBe(en["meta.title"]);
    expect(metaContent("name", "description")).toBe(en["meta.description"]);
    expect(metaContent("property", "og:title")).toBe(en["meta.title"]);
    expect(metaContent("name", "twitter:image:alt")).toBe(en["meta.ogImageAlt"]);
  });
});
