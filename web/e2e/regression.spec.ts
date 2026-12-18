import { expect, test, type Page } from "@playwright/test";

const SETTINGS_KEY = "wordleai.settings.v1";

async function useSettings(
  page: Page,
  theme: "light" | "dark",
  locale: "en" | "ru",
) {
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
    SETTINGS_KEY,
    JSON.stringify({ theme, locale }),
  ] as const);
}

test.describe("cold visit", () => {
  test("renders with the API unreachable, then works once it is back", async ({
    page,
  }) => {
    let apiUp = false;
    const requests: string[] = [];
    await page.route("**/api/**", async (route) => {
      requests.push(
        `${route.request().method()} ${new URL(route.request().url()).pathname}`,
      );
      if (apiUp) await route.continue();
      else await route.abort("connectionrefused");
    });

    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      /Guess the word/i,
    );
    await expect(page.locator(".recorded-board").first()).toBeVisible();

    // Navigation and research content stay available without the API.
    await page
      .locator(".top-nav, .bottom-nav")
      .filter({ visible: true })
      .first()
      .getByRole("button", { name: "Research" })
      .click();
    await expect(page).toHaveURL(/#\/lab/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      /What happens if you train a model/i,
    );

    apiUp = true;
    await page
      .locator(".top-nav, .bottom-nav")
      .filter({ visible: true })
      .first()
      .getByRole("button", { name: "Play" })
      .click();
    // The failed catalog request is recoverable from the screen itself.
    await page
      .locator("#main")
      .getByRole("button", { name: "Retry" })
      .first()
      .click();
    await page
      .locator("#main")
      .getByRole("button", { name: /^(Play|New game)$/ })
      .click();
    await expect(page).toHaveURL(/#\/game/);
    await expect(page.locator(".board")).toBeVisible();
    await expect(page.locator(".attempt-progress")).toBeVisible();

    // The warm-up must not hammer the API: a single health probe per visit.
    expect(
      requests.filter((r) => r.endsWith("/api/health")).length,
    ).toBeLessThanOrEqual(2);
  });
});

test.describe("layout", () => {
  test("the install button never pushes the page wider than the screen", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/");
    await expect(page.locator(".topbar")).toBeVisible();
    await page.evaluate(() =>
      window.dispatchEvent(
        new Event("beforeinstallprompt", { cancelable: true }),
      ),
    );
    await expect(page.locator(".install-button")).toBeVisible();
    const widths = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      window.innerWidth,
    ]);
    expect(widths[0]).toBeLessThanOrEqual(widths[1]);
    const box = await page.locator(".install-button").boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(widths[1]);
  });

  test("a dialog covers the viewport and is centred on it, wherever the page is scrolled", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 393, height: 700 });
    await page.goto("/");
    await page
      .locator("#main")
      .getByRole("button", { name: /^(Configure|Play|New game)$/ })
      .first()
      .waitFor();
    await page
      .locator("#main")
      .getByRole("button", { name: "Configure" })
      .first()
      .click();
    const backdrop = page.locator(".modal-backdrop");
    await expect(backdrop).toBeVisible();
    const box = await backdrop.boundingBox();
    expect(box!.y).toBeCloseTo(0, 0);
    expect(box!.height).toBeCloseTo(700, 0);
    const dialog = await page.locator(".modal").boundingBox();
    expect(dialog!.y).toBeGreaterThanOrEqual(0);
    expect(dialog!.y + dialog!.height).toBeLessThanOrEqual(700);
  });
});

test.describe("keyboard", () => {
  test("Enter on the focused Hint button presses it and does not submit the guess", async ({
    page,
  }) => {
    await page.goto("/");
    await page
      .locator("#main")
      .getByRole("button", { name: /^(Play|New game)$/ })
      .click();
    await expect(page.locator(".board")).toBeVisible();

    await page.keyboard.type("aahed");
    const hint = page.getByRole("button", { name: "Hint", exact: true });
    await hint.focus();
    await page.keyboard.press("Enter");

    // The hint ran (the button is busy, then free again) ...
    await expect(hint).toBeDisabled();
    await expect(hint).toBeEnabled();
    // ... and no guess was sent behind its back.
    await expect(page.locator(".attempt-dot.used")).toHaveCount(0);
  });
});

for (const locale of ["en", "ru"] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`smoke ${locale}/${theme}: no horizontal overflow, reduced motion, keyboard focus`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "reduce", colorScheme: theme });
      await useSettings(page, theme, locale);

      for (const route of [
        "home",
        "assistant",
        "lab",
        "stats",
        "settings",
        "demo",
      ]) {
        await page.goto(`/#/${route}`);
        await expect(page.locator("#main")).toBeVisible();
        await page.waitForTimeout(250);
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        );
        expect(overflow, `${route} overflows horizontally`).toBeLessThanOrEqual(
          1,
        );
      }

      // Reduced motion: no running animation lasts longer than a blink.
      await page.goto("/#/home");
      const slow = await page.evaluate(
        () =>
          document
            .getAnimations()
            .filter((a) => a.playState === "running")
            .filter(
              (a) =>
                Number(a.effect?.getComputedTiming().activeDuration ?? 0) > 400,
            ).length,
      );
      expect(slow).toBe(0);

      await page.keyboard.press("Tab");
      const focused = await page.evaluate(
        () => document.activeElement?.tagName ?? "",
      );
      expect(["A", "BUTTON"]).toContain(focused);
    });
  }
}
