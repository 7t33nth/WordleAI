import { expect, test, type Page } from "@playwright/test";

async function startInfinite(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Guess the word/i);
  await page.getByRole("button", { name: "Start game" }).click();
  await expect(page).toHaveURL(/#\/game/);
  await expect(page.locator(".board")).toBeVisible();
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
  await page.locator(".bottom-nav").getByRole("button", { name: label }).click();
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
    await page.keyboard.type("slate");
    await page.keyboard.press("Enter");
    const guessBody = await (await firstGuess).json();
    expect(guessBody.answer).toBeNull();
    expect(guessBody.status).toBe("in_progress");
    expect(guessBody.guesses[0].word).toBe("slate");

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

test.describe("daily word", () => {
  test("opens, restores and completes the shared daily game", async ({ page }) => {
    await page.goto("/");
    await nav(page, "Daily");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/Daily word/i);

    await page.getByRole("button", { name: /Play today's word/i }).click();
    await expect(page.locator(".board")).toBeVisible();
    await expect(page.locator(".game-title")).toContainText(/Daily/i);

    await page.reload();
    await expect(page.locator(".board")).toBeVisible();
    await expect(page.locator(".game-title")).toContainText(/Daily/i);

    await finishWithHints(page);
    await expect(page.locator(".result-card")).toBeVisible();

    await nav(page, "Daily");
    await expect(page.locator(".daily-today-card")).toContainText(/Won|Lost|Completed/i);
    await expect(page.locator(".daily-history-row").first()).toBeVisible();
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
