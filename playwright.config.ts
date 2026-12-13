import { defineConfig } from "@playwright/test";

import { restartApi, restartFrontend } from "./tests/e2e/restart-urls.js";

const restart = process.env.E2E_RESTART === "1";
const frontend = restart ? restartFrontend : "http://127.0.0.1:4173";
const api = restart ? restartApi : "http://127.0.0.1:4180";

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: restart ? "test-results/restart" : "test-results/online",
  testMatch: restart ? "**/restart.spec.ts" : undefined,
  testIgnore: restart ? undefined : "**/restart.spec.ts",
  timeout: 15 * 60_000,
  use: {
    browserName: "chromium",
    baseURL: frontend,
    actionTimeout: 10_000,
    trace: { mode: "retain-on-failure", screenshots: false },
  },
  webServer: [
    ...(restart ? [] : [{
      command: "node --import tsx ../tests/e2e/api.ts",
      cwd: "./server",
      url: `${api}/api/health`,
      env: {
        NODE_ENV: "test",
        LIVE_ENABLED: "true",
        LIVE_TEST_SEED: "7",
        FRONTEND_ORIGIN: frontend,
        PORT: new URL(api).port,
      },
    }]),
    {
      command: `npm run dev -- --mode e2e --host 127.0.0.1 --port ${new URL(frontend).port} --strictPort`,
      url: frontend,
      env: { VITE_API_URL: api, VITE_LIVE: "1" },
    },
  ],
});
