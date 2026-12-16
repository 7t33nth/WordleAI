import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { formatDecimal, pluralKey, pluralize } from "./plural";

describe("plural helpers", () => {
  it("picks Russian categories for attempts and days", () => {
    expect(pluralize("ru", 1, { one: "попытка", few: "попытки", many: "попыток" })).toBe(
      "попытка",
    );
    expect(pluralize("ru", 3, { one: "попытка", few: "попытки", many: "попыток" })).toBe(
      "попытки",
    );
    expect(pluralize("ru", 4, { one: "попытка", few: "попытки", many: "попыток" })).toBe(
      "попытки",
    );
    expect(pluralize("ru", 5, { one: "попытка", few: "попытки", many: "попыток" })).toBe(
      "попыток",
    );
    expect(pluralize("ru", 11, { one: "день", few: "дня", many: "дней" })).toBe("дней");
    expect(pluralize("ru", 21, { one: "день", few: "дня", many: "дней" })).toBe("день");
  });

  it("has no few form in English and uses the same translated key twice", () => {
    expect(pluralize("en", 1, { one: "try", few: "tries", many: "tries" })).toBe("try");
    expect(pluralize("en", 2, { one: "try", few: "tries", many: "tries" })).toBe("tries");
    expect(
      pluralKey("en", 5, {
        one: "common.tryOne",
        few: "common.tryFew",
        many: "common.tryMany",
      }),
    ).toBe("common.tryMany");
  });

  it("formats decimals with the locale separator", () => {
    expect(formatDecimal(5, "ru")).toBe("5,00");
    expect(formatDecimal(5, "en")).toBe("5.00");
    expect(formatDecimal(3.497, "ru")).toBe("3,50");
    expect(formatDecimal(426.6137, "ru")).toBe("426,61");
  });
});

describe("research metrics generator", () => {
  it("fails loudly without the frozen artifacts instead of fabricating numbers", () => {
    const dir = mkdtempSync(join(tmpdir(), "wordleai-metrics-"));
    try {
      mkdirSync(join(dir, "web", "scripts"), { recursive: true });
      copyFileSync(
        resolve(process.cwd(), "scripts", "generate_research_metrics.mjs"),
        join(dir, "web", "scripts", "generate_research_metrics.mjs"),
      );
      const result = spawnSync(
        process.execPath,
        [join(dir, "web", "scripts", "generate_research_metrics.mjs")],
        { encoding: "utf8" },
      );
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("Missing research artifact");
      expect(existsSync(join(dir, "web", "src", "data", "research-metrics.json"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
