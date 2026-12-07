import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb, migrate } from "./db.js";

const config = loadConfig();
if (config.databaseSslInsecure) console.warn("DATABASE_SSL_INSECURE ligado: o certificado do banco NÃO é verificado.");
const db = createDb(config.databaseUrl, { insecureTls: config.databaseSslInsecure });
await migrate(db);
const { app } = await buildApp({ config, db });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void app.close().then(() => db.end()).then(() => process.exit(0));
  });
}

await app.listen({ host: config.host, port: config.port });
