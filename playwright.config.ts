import { defineConfig, devices } from "@playwright/test";
import { testEnv } from "./e2e/support/auth";

const port = process.env.PLAYWRIGHT_PORT ?? "3000";
const usePreview = process.env.PLAYWRIGHT_USE_PREVIEW === "1";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://localhost:${port}`,
    httpCredentials: {
      username: testEnv("BASIC_AUTH_USERNAME"),
      password: testEnv("BASIC_AUTH_PASSWORD"),
      origin: `http://localhost:${port}`,
    },
    trace: "on-first-retry",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    {
      name: "mobile",
      use: { ...devices["iPhone 13"], browserName: "chromium" },
    },
  ],
  webServer: {
    command: usePreview
      ? `pnpm build && pnpm preview --host 127.0.0.1 --port ${port}`
      : `pnpm exec vite dev --port ${port}`,
    env: {
      ...process.env,
      SETLINE_E2E: "1",
      WRANGLER_WRITE_LOGS: "false",
    },
    url: `http://localhost:${port}`,
    reuseExistingServer: false,
  },
});
