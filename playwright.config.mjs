import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "test/e2e",
  use: { baseURL: "http://127.0.0.1:8181/", viewport: { width: 1400, height: 1000 } },
  webServer: { command: "PORT=8181 node scripts/serve.mjs", url: "http://127.0.0.1:8181/", reuseExistingServer: true },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
