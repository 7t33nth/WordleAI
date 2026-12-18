import { chromium, expect, test, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DB_NAME = "wordleai-stats";

async function startInfinite(page: Page) {
  await page.goto("/");
  await page.locator("#main").getByRole("button", { name: /^(Play|New game)$/ }).click();
  await expect(page).toHaveURL(/#\/game/);
  await expect(page.locator(".board")).toBeVisible();
}

async function guess(page: Page, word: string) {
  const used = page.locator(".attempt-dot.used");
  const before = await used.count();
  await page.keyboard.type(word);
  await page.keyboard.press("Enter");
  // Wait until the server has accepted the guess instead of sleeping.
  await expect(used).toHaveCount(before + 1);
  await page.waitForTimeout(400);
}

async function finishWithHints(page: Page) {
  for (let attempt = 0; attempt < 7; attempt += 1) {
    const result = page.locator(".result-card");
    if ((await result.count()) > 0 && (await result.isVisible())) return;

    const hint = page.getByRole("button", { name: "Hint", exact: true });
    if (await hint.isDisabled()) break;
    await hint.click();
    await expect(hint).toBeDisabled();
    await expect(hint).toBeEnabled();
    await page.getByRole("button", { name: "Enter", exact: true }).click();
    await page.waitForTimeout(900);
  }
  await expect(page.locator(".result-card")).toBeVisible();
}

async function nav(page: Page, label: string) {
  const bottom = page.locator(".bottom-nav");
  const bar = (await bottom.isVisible()) ? bottom : page.locator(".top-nav");
  await bar.getByRole("button", { name: label }).click();
}

async function clearStatistics(page: Page) {
  await page.locator(".topbar-settings").click();
  await expect(page).toHaveURL(/#\/settings/);
  await page.getByRole("button", { name: "Delete local statistics" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await nav(page, "Stats");
  await expect(page.locator(".streak-card .stat-value").first()).toHaveText("0");
}

test.describe("C.1 statistics clearing", () => {
  test("does not resurrect a finished active game after clear, navigation or reload", async ({
    page,
  }) => {
    await startInfinite(page);
    await finishWithHints(page);

    await nav(page, "Stats");
    await expect(page.locator(".history-item")).toHaveCount(1);
    await expect(page.locator(".streak-card .stat-value").first()).toHaveText("1");
    await clearStatistics(page);

    // Clearing on Stats must drop the finished active session, so Play shows
    // no resume button and the streak stays empty.
    await nav(page, "Play");
    await expect(page.locator(".floating-continue")).toHaveCount(0);
    await expect(page.locator(".streak-chip")).toContainText("0");

    await nav(page, "Stats");
    await expect(page.locator(".history-item")).toHaveCount(0);

    // A reload reads the persistent stores, not just the React state.
    await page.reload();
    await expect(page.locator(".history-item")).toHaveCount(0);
    await expect(page.locator(".streak-card .stat-value").first()).toHaveText("0");
    await nav(page, "Play");
    await expect(page.locator(".floating-continue")).toHaveCount(0);
    await page.reload();
    await expect(page.locator(".floating-continue")).toHaveCount(0);
  });

  test("keeps an unfinished active game resumable after clearing statistics", async ({ page }) => {
    await startInfinite(page);
    // A legal guess that is deliberately not in the answer list, so the active
    // game stays unfinished and resumable.
    await guess(page, "aahed");

    await nav(page, "Stats");
    await expect(page.locator(".streak-card .stat-value").first()).toHaveText("1");
    await clearStatistics(page);

    await nav(page, "Play");
    await expect(page.locator(".streak-chip")).toContainText("0");
    await expect(page.locator(".floating-continue")).toBeVisible();
    await expect(page.locator(".floating-continue")).toContainText(/Continue/i);

    await page.getByRole("button", { name: "Continue game" }).click();
    await expect(page.locator(".board")).toBeVisible();
    await expect(page.locator(".attempt-dot.used")).toHaveCount(1);

    // The active session itself lives in localStorage and must survive reload.
    await page.reload();
    await expect(page.locator(".board")).toBeVisible();
    await expect(page.locator(".attempt-dot.used")).toHaveCount(1);
  });

  test("records fresh history and activity for a new game after clearing", async ({ page }) => {
    await startInfinite(page);
    await finishWithHints(page);
    await clearStatistics(page);

    await startInfinite(page);
    await finishWithHints(page);

    await nav(page, "Stats");
    await expect(page.locator(".history-item")).toHaveCount(1);
    await expect(page.locator(".streak-card .stat-value").first()).toHaveText("1");
    await expect(page.locator(".streak-card .stat-value").nth(1)).toHaveText("1");
  });
});

const legacyGame = {
  id: "legacy-finished",
  config: "en_5_normal",
  language: "en",
  length: 5,
  mode: "normal",
  won: true,
  attempts: 3,
  maxAttempts: 6,
  assisted: false,
  answer: "crane",
  guesses: [
    { word: "slate", pattern: "00100", signals: [0, 0, 1, 0, 0] },
    { word: "crane", pattern: "22222", signals: [2, 2, 2, 2, 2] },
  ],
  // 23:30 on Jan 14 in Los Angeles, 16:30 on Jan 15 in Tokyo.
  finishedAt: "2026-01-15T07:30:00Z",
};

async function seedLegacyV1Database(page: Page) {
  await page.goto("/api/health");
  await page.evaluate(
    async ({ dbName, game }) => {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase(dbName);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
        request.onblocked = () => resolve();
      });
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(dbName, 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore("games", { keyPath: "id" });
        };
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction("games", "readwrite");
          transaction.objectStore("games").put(game);
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
          transaction.onerror = () => {
            db.close();
            reject(transaction.error);
          };
        };
        request.onerror = () => reject(request.error);
      });
    },
    { dbName: DB_NAME, game: legacyGame },
  );
}

async function readActivityDays(page: Page): Promise<string[]> {
  return page.evaluate(async (dbName) => {
    return await new Promise<string[]>((resolve, reject) => {
      const request = indexedDB.open(dbName);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("activity")) {
          db.close();
          resolve([]);
          return;
        }
        const transaction = db.transaction("activity", "readonly");
        const getAll = transaction.objectStore("activity").getAll();
        getAll.onerror = () => {
          db.close();
          reject(getAll.error);
        };
        getAll.onsuccess = () => {
          const days = (getAll.result as Array<{ date: string }>)
            .map((record) => record.date)
            .sort();
          db.close();
          resolve(days);
        };
      };
    });
  }, DB_NAME);
}

async function currentLocalDay(page: Page): Promise<string> {
  return page.evaluate(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
      now.getDate(),
    ).padStart(2, "0")}`;
  });
}

test.describe("C.2 one-time activity seeding", () => {
  test("seeds a v1 database once and never re-derives after a timezone change", async () => {
    test.setTimeout(180_000);
    const profile = mkdtempSync(join(tmpdir(), "wordleai-e2e-tz-"));

    try {
      const losAngeles = await chromium.launchPersistentContext(profile, {
        headless: true,
        executablePath: process.env.PW_CHROMIUM_PATH || undefined,
        args: process.env.PW_CHROMIUM_PATH ? ["--no-sandbox"] : [],
        baseURL: "http://127.0.0.1:8000",
        timezoneId: "America/Los_Angeles",
      });
      try {
        const page = losAngeles.pages()[0] ?? (await losAngeles.newPage());
        await seedLegacyV1Database(page);

        // Migration seeds the historical day in the current (LA) time zone.
        await page.goto("/");
        await expect(page.locator(".streak-chip")).toBeVisible();
        expect(await readActivityDays(page)).toEqual(["2026-01-14"]);

        // Re-open the same database with no change: no re-derivation.
        await page.reload();
        await expect(page.locator(".streak-chip")).toBeVisible();
        expect(await readActivityDays(page)).toEqual(["2026-01-14"]);
      } finally {
        await losAngeles.close();
      }

      const tokyo = await chromium.launchPersistentContext(profile, {
        headless: true,
        executablePath: process.env.PW_CHROMIUM_PATH || undefined,
        args: process.env.PW_CHROMIUM_PATH ? ["--no-sandbox"] : [],
        baseURL: "http://127.0.0.1:8000",
        timezoneId: "Asia/Tokyo",
      });
      try {
        const page = tokyo.pages()[0] ?? (await tokyo.newPage());

        // The same finished game would now derive 2026-01-15 in Tokyo, but the
        // existing activity store must stay untouched.
        await page.goto("/");
        await expect(page.locator(".streak-chip")).toBeVisible();
        expect(await readActivityDays(page)).toEqual(["2026-01-14"]);

        // New accepted guesses still record the current local day.
        await startInfinite(page);
        await guess(page, "slate");
        await nav(page, "Play");
        const today = await currentLocalDay(page);
        const days = await readActivityDays(page);
        expect(days).toContain("2026-01-14");
        expect(days).toContain(today);
      } finally {
        await tokyo.close();
      }
    } finally {
      try {
        rmSync(profile, { recursive: true, force: true });
      } catch {
        /* Windows can briefly keep browser profile files locked. */
      }
    }
  });
});
