import { buildApp } from "../../server/src/app.js";
import { loadConfig } from "../../server/src/config.js";
import type { Db } from "../../server/src/db.js";

const { NODE_ENV, LIVE_ENABLED, LIVE_TEST_SEED, FRONTEND_ORIGIN, PORT } = process.env;
const config = loadConfig({
  NODE_ENV, LIVE_ENABLED, LIVE_TEST_SEED, FRONTEND_ORIGIN, PORT,
  HOST: "127.0.0.1",
  COOKIE_SECURE: "false",
  LOG_LEVEL: "warn",
});

const db = {
  async query(sql: string) {
    if (sql !== "select 1") throw new Error("Consulta inesperada em uma partida de convidados.");
    return { rows: [{ "?column?": 1 }] };
  },
} as Db;

const { app } = await buildApp({ config, db });
await app.listen({ host: config.host, port: config.port });
