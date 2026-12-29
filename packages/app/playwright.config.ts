import { defineConfig } from "@playwright/test";

// Existing end-to-end desks start the interview. Spec 039 connection tests
// unset this and pass a fake CLI runtime of their own.
process.env.HH_GROK_CONNECTION_FIXTURE = "connected";
process.env.HH_PLAYWRIGHT = "1";

export default defineConfig({
  testDir: "e2e",
  outputDir: "e2e/.artifacts",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: "list",
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
