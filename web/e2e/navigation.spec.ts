import { expect, test, type Page } from "@playwright/test";

async function visibleMenu(page: Page) {
  const bottom = page.locator(".bottom-nav");
  return (await bottom.isVisible()) ? bottom : page.locator(".top-nav");
}

async function startGame(page: Page) {
  await page.goto("/");
  await page
    .locator(".hero-actions")
    .getByRole("button", { name: "Play", exact: true })
    .click();
  await expect(page).toHaveURL(/#\/game/);
  await expect(page.locator(".board")).toBeVisible();
}

test.describe("menu navigation", () => {
  test("every menu item opens its own screen on desktop and mobile", async ({
    page,
  }) => {
    await page.goto("/");

    const bar = await visibleMenu(page);
    await expect(bar).toBeVisible();
    await expect(bar.getByRole("button")).toHaveCount(4);

    await bar.getByRole("button", { name: "Assistant" }).click();
    await expect(page).toHaveURL(/#\/assistant/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Assistant",
    );

    await bar.getByRole("button", { name: "Research" }).click();
    await expect(page).toHaveURL(/#\/lab/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      /What happens if you train a model/i,
    );

    await bar.getByRole("button", { name: "Stats" }).click();
    await expect(page).toHaveURL(/#\/stats/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      /Statistics/i,
    );

    await bar.getByRole("button", { name: "Play" }).click();
    await expect(page).toHaveURL(/#\/home$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      /Guess the word/i,
    );
  });

  test("the settings icon in the header opens settings", async ({ page }) => {
    await page.goto("/");
    await page.locator(".topbar-settings").click();
    await expect(page).toHaveURL(/#\/settings/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      /Settings/i,
    );
    await expect(page.locator(".topbar-settings")).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  test("assistant gives advice without touching the current game", async ({
    page,
  }) => {
    await startGame(page);
    await expect(page.locator(".tile.filled")).toHaveCount(0);

    const bar = await visibleMenu(page);
    await bar.getByRole("button", { name: "Assistant" }).click();
    await expect(page).toHaveURL(/#\/assistant/);

    await page.locator(".assistant-tiles").first().click();
    await page.keyboard.type("slate");
    await page.getByRole("button", { name: "Add guess" }).click();

    await expect(page.locator(".analysis")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(".hint-word")).toBeVisible();

    // The game still holds the empty board the player left behind.
    await bar.getByRole("button", { name: "Play" }).click();
    await expect(page.locator(".floating-continue")).toBeVisible();
    await page.locator(".floating-continue").click();
    await expect(page.locator(".board")).toBeVisible();
    await expect(page.locator(".tile.filled")).toHaveCount(0);
  });
});

test.describe("assistant typing", () => {
  test("accepts several words in a row without touching the tiles", async ({
    page,
  }) => {
    await page.goto("/#/assistant");
    const tiles = page.locator(".assistant-tile");
    await expect(tiles).toHaveCount(5);
    const hidden = page.locator(".assistant-hidden-input");
    await hidden.focus();
    await page.keyboard.type("slate");
    await expect(tiles.first()).toHaveText("s");
    await page.keyboard.press("Enter");
    await expect(page.locator(".assistant-feedback li")).toHaveCount(1);
    await expect(hidden).toBeFocused();
    await page.keyboard.type("crane");
    await expect(tiles.nth(4)).toHaveText("e");
    await page.keyboard.press("Backspace");
    await expect(tiles.nth(4)).toHaveText("·");
    await page.keyboard.type("e");
    await page.keyboard.press("Enter");
    await expect(page.locator(".assistant-feedback li")).toHaveCount(2);
  });

  test("typing with the page focused keeps the first letter and trims a long paste", async ({
    page,
  }) => {
    await page.goto("/#/assistant");
    const tiles = page.locator(".assistant-tile");
    await expect(tiles).toHaveCount(5);
    await page.locator(".assistant-hidden-input").blur();
    await page.keyboard.type("sl");
    await expect(tiles.nth(0)).toHaveText("s");
    await expect(tiles.nth(1)).toHaveText("l");
    await page.keyboard.insertText("atexyz");
    await expect(tiles.nth(4)).toHaveText("e");
  });

  test("works with a phone keyboard that reports every key as Unidentified", async ({
    page,
  }) => {
    await page.goto("/#/assistant");
    const hidden = page.locator(".assistant-hidden-input");
    await hidden.focus();
    // IME-style input: no usable keydown, only input events.
    await page.keyboard.insertText("sl");
    await page.keyboard.insertText("ate");
    await expect(page.locator(".assistant-tile").first()).toHaveText("s");
    await expect(page.locator(".assistant-tile").nth(4)).toHaveText("e");
    await page.keyboard.insertText("x");
    await expect(page.locator(".assistant-tile").nth(4)).toHaveText("e");
    await hidden.evaluate((el: HTMLInputElement) => {
      // Native setter, so React still sees the change like a real keyboard edit.
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(el, "");
      el.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          inputType: "deleteContentBackward",
        }),
      );
    });
    await expect(page.locator(".assistant-tile").nth(4)).toHaveText("·");
  });
});

test.describe("desktop layout", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test("topbar and screen share equal side margins at 1920 and 1366", async ({
    page,
  }) => {
    test.skip(
      test.info().project.name !== "desktop-chromium",
      "desktop-only layout assertion",
    );

    for (const width of [1920, 1366]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const margins = await page.evaluate(() => {
        const top = document
          .querySelector(".topbar-inner")!
          .getBoundingClientRect();
        const screen = document
          .querySelector(".screen")!
          .getBoundingClientRect();
        return {
          topLeft: top.left,
          topRight: window.innerWidth - top.right,
          screenLeft: screen.left,
          screenRight: window.innerWidth - screen.right,
          horizontalScroll:
            document.documentElement.scrollWidth >
            document.documentElement.clientWidth,
        };
      });
      expect(Math.abs(margins.topLeft - margins.topRight)).toBeLessThan(1);
      expect(Math.abs(margins.screenLeft - margins.screenRight)).toBeLessThan(
        1,
      );
      expect(Math.abs(margins.topLeft - margins.screenLeft)).toBeLessThan(1);
      expect(margins.horizontalScroll).toBe(false);
    }
  });

  test("settings column and its heading share the centred width", async ({
    page,
  }) => {
    test.skip(
      test.info().project.name !== "desktop-chromium",
      "desktop-only layout assertion",
    );

    await page.goto("/#/settings");
    const boxes = await page.evaluate(() => {
      const stack = document
        .querySelector(".settings-stack")!
        .getBoundingClientRect();
      const heading = document
        .querySelector(".settings-screen h1")!
        .getBoundingClientRect();
      return {
        stackLeft: stack.left,
        stackRight: window.innerWidth - stack.right,
        headingLeft: heading.left,
        width: stack.width,
      };
    });
    expect(Math.abs(boxes.stackLeft - boxes.stackRight)).toBeLessThan(1);
    expect(Math.abs(boxes.stackLeft - boxes.headingLeft)).toBeLessThan(1);
    expect(boxes.width).toBeLessThanOrEqual(720);
  });
});
