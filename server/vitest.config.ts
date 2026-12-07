import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Os testes dividem um Postgres (TEST_DATABASE_URL) e o limpam entre si: um arquivo por vez.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
