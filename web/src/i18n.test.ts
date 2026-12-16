import { describe, expect, it } from "vitest";
import { en, ru, translate } from "./i18n";
import { languageName, normalizeInput } from "./lib/format";

describe("translations", () => {
  it("keeps both dictionaries in sync", () => {
    expect(Object.keys(ru).sort()).toEqual(Object.keys(en).sort());
  });

  it("interpolates parameters", () => {
    expect(translate("en", "common.words", { n: 42 })).toContain("42");
    expect(translate("ru", "game.lostBody", { answer: "кран" })).toContain("кран");
  });
});

describe("normalizeInput", () => {
  const alphabet = [..."abcdefghijklmnopqrstuvwxyz"];

  it("lowercases, filters and applies letter variants", () => {
    expect(normalizeInput("CrAne!", alphabet, {})).toBe("crane");
    expect(normalizeInput("ЁЖ", ["е", "ж"], { ё: "е" })).toBe("еж");
  });
});

describe("languageName", () => {
  it("capitalizes language names in both interface locales", () => {
    expect(languageName("en", "ru")).toBe("Английский");
    expect(languageName("ru", "ru")).toBe("Русский");
    expect(languageName("en", "en")).toBe("English");
    expect(languageName("ru", "en")).toBe("Russian");
  });
});
