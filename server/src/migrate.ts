import { loadConfig } from "./config.js";
import { createDb, migrate } from "./db.js";

const db = createDb(loadConfig().databaseUrl);
try {
  const applied = await migrate(db);
  console.log(applied.length ? `Migrações aplicadas: ${applied.join(", ")}` : "Banco já está atualizado.");
} finally {
  await db.end();
}
