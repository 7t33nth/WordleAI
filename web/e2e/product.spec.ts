import { expect, test, type Page } from "@playwright/test";

async function startInfinite(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Guess the word/i);
  await page.getByRole("button", { name: "Start game" }).click();
  await expect(page).toHaveURL(/#\/game/);
  await expect(page.locator(".board")).toBeVisible();
}

async function guess(page: Page, word: string) {
  await page.keyboard.type(word);
  await page.keyboard.press("Enter");
  await expect(page.locator(".badges-row")).toContainText(/tries/i);
}

async function finishWithHints(page: Page) {
  for (let attempt = 0; attempt < 7; attempt += 1) {
    const result = page.locator(".result-card");
    if ((await result.count()) > 0 && (await result.isVisible())) return;

    const hint = page.getByRole("button", { name: "Hint", exact: true });
    if (await hint.isDisabled()) break;
    await hint.click();
    await page.getByRole("button", { name: "Show hint" }).click();
    await expect(page.locator(".hint-word")).toBeVisible();
    await page.getByRole("button", { name: "Use word" }).click();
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

test.describe("infinite game", () => {
  test("plays a full assisted game and restores it after reload", async ({ page }) => {
    await startInfinite(page);

    const firstGuess = page.waitForResponse(
      (response) =>
        response.url().includes("/api/sessions/") &&
        response.url().endsWith("/guesses") &&
        response.request().method() === "POST",
    );
    await page.keyboard.type("aahed");
    await page.keyboard.press("Enter");
    const guessBody = await (await firstGuess).json();
    expect(guessBody.answer).toBeNull();
    expect(guessBody.status).toBe("in_progress");
    expect(guessBody.guesses[0].word).toBe("aahed");
    expect(guessBody.kind).toBeUndefined();
    expect(guessBody.daily_date).toBeUndefined();

    await page.reload();
    await expect(page.locator(".board")).toBeVisible();
    await expect(page.locator(".badges-row")).toContainText(/1/);

    const hintResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith("/hint") && response.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Hint", exact: true }).click();
    await page.getByRole("button", { name: "Show hint" }).click();
    const hintBody = await (await hintResponse).json();
    expect(hintBody.state.answer).toBeNull();
    expect(hintBody.state.assisted).toBe(true);
    await expect(page.locator(".hint-word")).toBeVisible();
    await expect(page.locator(".badge-assisted")).toBeVisible();
    await page.getByRole("button", { name: "Use word" }).click();
    await page.getByRole("button", { name: "Enter", exact: true }).click();
    await page.waitForTimeout(700);

    await finishWithHints(page);
    await expect(page.locator(".result-card")).toBeVisible();
    await expect(page.getByText(/Assisted/i).first()).toBeVisible();
  });

  test("rejects an invalid word with visible feedback", async ({ page }) => {
    await startInfinite(page);
    await page.keyboard.type("zz");
    await page.keyboard.press("Enter");
    await expect(page.locator(".form-error")).toContainText(/correct length|valid letters/i);
    await expect(page.locator(".board.shake")).toBeVisible();
  });

  test("keeps statistics after a reload", async ({ page }) => {
    await startInfinite(page);
    await finishWithHints(page);

    await nav(page, "Stats");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/Statistics/i);
    const history = page.locator(".history-item");
    await expect(history.first()).toBeVisible();
    const before = await history.count();

    await page.reload();
    await expect(page.locator(".history-item").first()).toBeVisible();
    expect(await page.locator(".history-item").count()).toBeGreaterThanOrEqual(before);
  });
});

test.describe("configuration cards", () => {
  test("selects a language with the keyboard and starts that game", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/Guess the word/i);

    const language = page.getByRole("listbox", { name: "Word language" });
    await language.getByRole("option", { name: /English/ }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator(".config-summary")).toContainText(/Russian/);

    await page.getByRole("button", { name: "Start game" }).click();
    await expect(page).toHaveURL(/#\/game/);
    await expect(page.locator(".board")).toBeVisible();
    await expect(page.locator(".game-title")).toContainText(/Russian/);
  });

  test("disables unavailable combinations and keeps one card per option", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/Guess the word/i);

    const summary = page.locator(".config-summary");
    await expect(summary).toContainText(/English/);

    const languageOptions = page
      .getByRole("listbox", { name: "Word language" })
      .getByRole("option");
    await expect(languageOptions).toHaveCount(2);
    await expect(languageOptions.nth(0)).toHaveAttribute("aria-selected", "true");

    // Russian exists only with 5-letter words in the production catalog, so the
    // 4-letter card must become visibly unavailable instead of disappearing or
    // duplicating an option.
    await page.getByRole("option", { name: /Russian/ }).click();
    await expect(summary).toContainText(/Russian/);
    await expect(page.getByRole("option", { name: /4 letters/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    await page.getByRole("option", { name: /English/ }).click();
    await expect(page.getByRole("option", { name: /4 letters/ })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });
});

test.describe("BC live demo", () => {
  test("streams a real BC trajectory and stops cleanly", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Watch AI live" }).first().click();
    await expect(page).toHaveURL(/#\/demo/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/Live AI Demo/i);
    await expect(page.locator(".bottom-nav")).toHaveCount(0);

    const start = page.getByRole("button", { name: "Start" });
    await expect(start).toBeEnabled();
    await start.click();

    await expect(page.locator(".trace-list li.shown").first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(".demo-agent-card")).toContainText(/AI online/i);

    await page.getByRole("button", { name: "Stop" }).click();
    await expect(page.getByText(/Ready to run a real AI episode/i)).toBeVisible();
  });
});

test.describe("AI Lab", () => {
  test("leads with the BC story and the external research publication", async ({ page }) => {
    await page.goto("/");
    await nav(page, "Research");

    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      /Meet the agent behind the hints/i,
    );
    await expect(page.getByRole("tab", { name: /benchmark/i })).toHaveCount(0);
    await expect(page.getByText(/Four findings, with context/i)).toBeVisible();

    const research = page.getByRole("link", { name: /explore the research/i }).first();
    await expect(research).toHaveAttribute("href", "https://7t33nth.github.io/WordleAI/");
    await expect(research).toHaveAttribute("target", "_blank");
    await expect(research).toHaveAttribute("rel", "noopener noreferrer");

    await page.getByRole("button", { name: /Watch the live demo/i }).click();
    await expect(page).toHaveURL(/#\/demo/);
  });
});

test.describe("game streak", () => {
  test("counts one local day per accepted guess and survives reload", async ({ page }) => {
    await startInfinite(page);
    // "aahed" is a legal guess that is not an answer, so the game stays active.
    await guess(page, "aahed");

    await nav(page, "Play");
    await expect(page.locator(".streak-chip")).toContainText("1");

    // A second accepted guess on the same local date must not increment it.
    await page.getByRole("button", { name: /Continue/ }).click();
    await expect(page.locator(".board")).toBeVisible();
    await guess(page, "crane");
    await nav(page, "Play");
    await expect(page.locator(".streak-chip")).toContainText("1");

    // The streak is local state backed by IndexedDB, not the server session.
    await page.reload();
    await expect(page.locator(".streak-chip")).toContainText("1");

    await nav(page, "Stats");
    const statsStreak = page.locator(".streak-card .stat-value");
    await expect(statsStreak.first()).toHaveText("1");
    await expect(statsStreak.nth(1)).toHaveText("1");
  });
});

test.describe("local data", () => {
  test("keeps streak and history available while the server is unreachable", async ({
    page,
    context,
  }) => {
    await startInfinite(page);
    await finishWithHints(page);

    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.locator(".app")).toBeVisible();

      await nav(page, "Stats");
      await expect(page.locator(".history-item").first()).toBeVisible();
      await expect(page.locator(".streak-card .stat-value").first()).toHaveText("1");

      await nav(page, "Play");
      await expect(page.locator(".streak-chip")).toContainText("1");
    } finally {
      await context.setOffline(false);
    }
  });
});

test.describe("daily mode removal", () => {
  test("has no Daily navigation, route or API endpoints", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/Guess the word/i);

    const navLabels = await page.locator(".bottom-nav-link").allTextContents();
    expect(navLabels.join(" ")).not.toMatch(/daily/i);
    await expect(page.getByRole("button", { name: /^Daily$/i })).toHaveCount(0);

    await page.goto("/#/daily");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/Guess the word/i);

    const daily = await page.request.post("/api/daily", {
      data: { language: "en" },
      headers: { "X-Client-Id": "e2e-client-1234" },
    });
    expect(daily.status()).toBe(404);
    const history = await page.request.get("/api/daily/history?language=en", {
      headers: { "X-Client-Id": "e2e-client-1234" },
    });
    expect(history.status()).toBe(404);
  });
});

test.describe("PWA", () => {
  test("serves a valid manifest and service worker", async ({ page }) => {
    const manifestResponse = await page.request.get("/manifest.webmanifest");
    expect(manifestResponse.ok()).toBeTruthy();
    const manifest = await manifestResponse.json();
    expect(manifest.name).toContain("WordleAI");
    expect(manifest.display).toBe("standalone");
    expect(manifest.icons.length).toBeGreaterThanOrEqual(3);
    expect(manifest.icons.some((icon: { purpose?: string }) => icon.purpose === "maskable")).toBe(
      true,
    );
    const shortcuts = JSON.stringify(manifest.shortcuts ?? []);
    expect(shortcuts).not.toMatch(/daily/i);

    const swResponse = await page.request.get("/sw.js");
    expect(swResponse.ok()).toBeTruthy();
    expect(await swResponse.text()).toContain("wordleai-shell");
  });

  test("loads the cached shell offline and shows an honest notice", async ({ page, context }) => {
    await page.goto("/");
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.locator(".app")).toBeVisible();
      await expect(page.locator(".offline-banner")).toBeVisible();
      await expect(page.locator(".offline-banner")).toContainText(/offline/i);
    } finally {
      await context.setOffline(false);
    }
  });
});
