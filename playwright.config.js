import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/browser", fullyParallel: false, workers: 1, timeout: 30_000,
  use: { baseURL: "http://127.0.0.1:8787", headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || "msedge", screenshot: "only-on-failure", trace: "retain-on-failure" },
  webServer: { command: "npm run dev -- --ip 127.0.0.1 --port 8787 --var APP_ACCESS_KEY:browser-test-access-only", url: "http://127.0.0.1:8787/api/ping", reuseExistingServer: !process.env.CI, timeout: 60_000 },
});
