import { execFile, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { promisify } from "node:util";
import { expect, test as base } from "@playwright/test";
import type { Room } from "../../rules/online/index.js";
import { createDb } from "../../server/src/db.js";
import { restartApi, restartFrontend } from "./restart-urls.js";

const run = promisify(execFile);
const health = `${restartApi}/api/health`;

async function isHealthy() {
  try {
    const response = await fetch(health, { signal: AbortSignal.timeout(1_000) });
    return response.ok && ((await response.json()) as { ok?: boolean }).ok === true;
  } catch {
    return false;
  }
}

function apiProcess(databaseUrl: string) {
  let child: ChildProcess | undefined;
  const sessionSecret = randomBytes(32).toString("hex");

  return {
    async start() {
      if (await isHealthy()) throw new Error(`Já há uma API em ${restartApi}.`);
      const server = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
        cwd: new URL("../../server/", import.meta.url),
        env: {
          PATH: process.env.PATH,
          NODE_ENV: "test",
          DATABASE_URL: databaseUrl,
          HOST: "127.0.0.1",
          PORT: new URL(restartApi).port,
          FRONTEND_ORIGIN: restartFrontend,
          SESSION_SECRET: sessionSecret,
          COOKIE_SECURE: "false",
          LIVE_ENABLED: "true",
          LIVE_TEST_SEED: "7",
          LOG_LEVEL: "warn",
        },
        stdio: "inherit",
      });
      child = server;
      let spawnError: Error | undefined;
      server.once("error", (error) => { spawnError = error; });
      await expect.poll(() => {
        if (spawnError) throw spawnError;
        if (server.exitCode !== null || server.signalCode !== null) {
          throw new Error(`A API saiu antes do health check (${server.exitCode ?? server.signalCode}).`);
        }
        return isHealthy();
      }, { timeout: 20_000, message: "A API deve responder ao health check." }).toBe(true);
    },

    async stop() {
      const server = child;
      child = undefined;
      if (!server?.pid) return;
      if (server.exitCode === null && server.signalCode === null) {
        const exit = once(server, "exit", { signal: AbortSignal.timeout(10_000) });
        server.kill("SIGTERM");
        try {
          await exit;
        } catch (error) {
          if (server.exitCode === null && server.signalCode === null) {
            const killed = once(server, "exit", { signal: AbortSignal.timeout(5_000) });
            server.kill("SIGKILL");
            await killed;
          }
          throw error;
        }
      }
      expect(server.exitCode, "A API deve encerrar normalmente após SIGTERM.").toBe(0);
      expect(await isHealthy()).toBe(false);
    },
  };
}

type RestartApi = ReturnType<typeof apiProcess> & {
  checkpoint(code: string): Promise<{ checkpoint: Room; updated_at: Date }>;
};

export const test = base.extend<{ api: RestartApi }>({
  api: [async ({}, use) => {
    const container = `liferush-e2e-restart-${randomUUID()}`;
    const password = randomBytes(24).toString("hex");
    try {
      await run("docker", [
        "run", "--rm", "-d", "--name", container, "-e", "POSTGRES_PASSWORD",
        "-e", "POSTGRES_DB=liferush_restart", "-p", "127.0.0.1::5432", "postgres:16-alpine",
      ], { env: { ...process.env, POSTGRES_PASSWORD: password }, timeout: 120_000 });
      const { stdout } = await run("docker", ["port", container, "5432/tcp"], { timeout: 5_000 });
      const port = new URL(`http://${stdout.trim()}`).port;
      const databaseUrl = `postgres://postgres:${password}@localhost:${port}/liferush_restart`;
      const db = createDb(databaseUrl);
      const api = apiProcess(databaseUrl);
      try {
        await expect.poll(async () => {
          try {
            await db.query("select 1");
            return true;
          } catch {
            return false;
          }
        }, { timeout: 20_000, message: "O Postgres descartável deve aceitar conexões." }).toBe(true);
        await api.start();
        await use({
          ...api,
          async checkpoint(code) {
            const { rows } = await db.query<{ checkpoint: Room; updated_at: Date }>(
              "select checkpoint, updated_at from rooms where code = $1", [code],
            );
            expect(rows).toHaveLength(1);
            return rows[0];
          },
        });
      } finally {
        try {
          await api.stop();
        } finally {
          await db.end();
        }
      }
    } finally {
      await run("docker", ["rm", "-f", container], { timeout: 15_000 }).catch((error: unknown) => {
        if (!(error instanceof Error) || !error.message.includes("No such container")) throw error;
      });
    }
  }, { timeout: 180_000 }],
});
