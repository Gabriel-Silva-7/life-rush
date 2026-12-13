import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb, migrate } from "./db.js";

const config = loadConfig();
if (config.databaseSslInsecure) console.warn("DATABASE_SSL_INSECURE ligado: o certificado do banco NÃO é verificado.");
const db = createDb(config.databaseUrl, { insecureTls: config.databaseSslInsecure });
db.on("error", () => console.error("conexão ociosa com o banco foi encerrada"));
await migrate(db);
const { app } = await buildApp({ config, db });

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  try {
    await app.close();
  } finally {
    await db.end();
  }
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => void shutdown().catch(() => {
    app.log.error("falha ao desligar o servidor");
    process.exitCode = 1;
  }));
}

await app.listen({ host: config.host, port: config.port });
