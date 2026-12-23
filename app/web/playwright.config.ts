import { defineConfig, devices } from "@playwright/test";

// Necesita la API arrancada, su base de pruebas con la semilla y SEED_OWNER_EMAIL y
// SEED_OWNER_PASSWORD (los de la semilla) en el entorno. No usar con la base de trabajo.
// Para usar una web ya arrancada en otro puerto: E2E_BASE_URL=http://127.0.0.1:3114
const baseURL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3000";

export default defineConfig({
  testDir: "./e2e",
  use: { baseURL },
  projects: [
    { name: "entrada", testMatch: /owner\.setup\.ts/ },
    { name: "chromium", dependencies: ["entrada"], use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: {
    command: "npm run dev -- --hostname 127.0.0.1",
    url: baseURL,
    reuseExistingServer: true,
  },
});
