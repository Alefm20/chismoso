import { defineConfig, devices } from "@playwright/test";

// Para usar una web ya arrancada en otro puerto: E2E_BASE_URL=http://127.0.0.1:3114
const baseURL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3000";

export default defineConfig({
  testDir: "./e2e",
  use: { baseURL },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run dev -- --hostname 127.0.0.1",
    url: baseURL,
    reuseExistingServer: true,
  },
});
