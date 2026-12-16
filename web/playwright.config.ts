import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests run against the production build served by FastAPI.
 * Build the frontend first (`npm run build`) and start the API with the
 * virtualenv Python from the repository root. Playwright starts it for you.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://127.0.0.1:8000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "desktop-chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    {
      name: "mobile-chromium",
      use: { ...devices["Pixel 7"] },
    },
  ],
  webServer: {
    command: `${process.env.PYTHON ?? (process.platform === "win32" ? ".venv\\Scripts\\python.exe" : "python")} -m uvicorn api.main:create_app --factory --host 127.0.0.1 --port 8000`,
    cwd: "..",
    url: "http://127.0.0.1:8000/api/health",
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    env: {
      WORDLE_RATE_LIMIT: "false",
      WORDLE_SESSION_TTL_DAYS: "1",
      // A fresh database per run keeps session state deterministic.
      WORDLE_SESSION_DB: `data/cache/e2e-${Date.now()}.sqlite3`,
    },
  },
});
