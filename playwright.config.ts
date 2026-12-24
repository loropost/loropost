import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
export default defineConfig({
  testDir: "./tests/browser",
  workers: 1,
  timeout: 120_000,
  retries: 0,
  reporter: "list",
  expect: { timeout: 12000 },
  use: {
    baseURL: "http://127.0.0.1:" + (process.env.TEST_PORT || "3411"),
    locale: "en-GB",
    timezoneId: "UTC",
    viewport: { width: 1440, height: 940 },
    channel: existsSync("/Applications/Google Chrome.app") ? "chrome" : undefined,
    headless: true,
    trace: "off",
    screenshot: "off",
    video: "off",
  },
});
