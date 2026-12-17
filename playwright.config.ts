import { defineConfig } from "@playwright/test";

// The browser tests: the app as a person uses it, in Chromium, with a library folder the tests make in the origin-private file system (see e2e/library.ts) in place of the OS folder picker, which a test can't drive.
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:5173",
    headless: true,
  },
  webServer: {
    command: "npm run dev",
    url: "http://127.0.0.1:5173",
    // At the root, whatever base path a deploy sets, so baseURL holds.
    env: { VITE_BASE: "/" },
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
