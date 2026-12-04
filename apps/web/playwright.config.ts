import { defineConfig, devices } from "@playwright/test";

// Playwright smoke test config (haunted-ui task 11.1, Requirement 33.1).
//
// Run from the repo root after a build:
//   npm run build -w apps/web
//   npm run e2e -w apps/web
//
// The webServer is the built standalone server in Fixture_Mode (APPARITION_FIXTURES=1, set by
// scripts/start-standalone.mjs), listening on 127.0.0.1 only. Root `npm test` (vitest) does not
// run these tests: vitest's config excludes e2e/**.

const port = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "node scripts/start-standalone.mjs",
    url: baseURL,
    env: { PORT: String(port), APPARITION_FIXTURES: "1" },
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    stdout: "pipe",
    stderr: "pipe",
  },
});
