import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

// Acesso ao Postgres. Só SQL parametrizado: nenhuma consulta monta texto com valor do usuário.

export type Db = pg.Pool;

const LOCAL_HOSTS = ["localhost", "::1", "[::1]"];

/**
 * Opções do pool. Com `DATABASE_URL` (por exemplo um Postgres gerenciado), a URL manda e as variáveis PG* são ignoradas;
 * sem ela, o `pg` lê PGHOST, PGUSER, PGPASSWORD e PGDATABASE.
 *
 * TLS: fora de localhost o padrão é TLS COM verificação do certificado (`sslmode=require`, `verify-ca` e `verify-full`
 * verificam). `sslmode=disable` só vale para Postgres local. Desligar a verificação exige `insecureTls` (variável
 * DATABASE_SSL_INSECURE), uma opção explícita e insegura: o canal é cifrado, mas qualquer servidor se passa pelo banco.
 */
export function poolOptions(databaseUrl?: string, options: { insecureTls?: boolean } = {}): pg.PoolConfig {
  const common = { max: 10, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 };
  if (!databaseUrl) return common;
  const url = new URL(databaseUrl);
  return {
    ...common,
    host: url.hostname,
    port: url.port ? Number(url.port) : 5432,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.replace(/^\//, "")),
    ssl: sslFor(url, options.insecureTls === true),
    enableChannelBinding: channelBindingFor(url),
  };
}

/**
 * `channel_binding` da URL (o Neon entrega `channel_binding=require`): `require` e `prefer` ligam o SCRAM-SHA-256-PLUS,
 * que amarra a autenticação ao canal TLS; `disable` (ou ausente) usa o SCRAM comum. Outro valor é recusado.
 */
function channelBindingFor(url: URL): boolean {
  const mode = url.searchParams.get("channel_binding") ?? "disable";
  if (!["disable", "prefer", "require"].includes(mode)) throw new Error(`DATABASE_URL: channel_binding=${mode} não é aceito (use require, prefer ou disable).`);
  return mode !== "disable";
}

function sslFor(url: URL, insecureTls: boolean): pg.PoolConfig["ssl"] {
  const local = LOCAL_HOSTS.includes(url.hostname);
  const mode = url.searchParams.get("sslmode") ?? (local ? "disable" : "require");
  if (!["disable", "require", "verify-ca", "verify-full"].includes(mode)) {
    throw new Error(`DATABASE_URL: sslmode=${mode} não é aceito (use require, verify-ca ou verify-full; disable só em localhost).`);
  }
  if (mode === "disable") {
    if (!local) throw new Error("DATABASE_URL: sslmode=disable só é aceito para Postgres local (localhost).");
    return false;
  }
  return { rejectUnauthorized: !insecureTls };
}

export function createDb(databaseUrl?: string, options: { insecureTls?: boolean } = {}): Db {
  return new pg.Pool(poolOptions(databaseUrl, options));
}

/** Executa `fn` numa transação; reverte se lançar. */
export async function withTx<T>(db: Db, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

const here = dirname(fileURLToPath(import.meta.url));
/** `server/migrations`, tanto em `src/` (dev e testes) quanto em `dist/src/` (build). */
export function migrationsDir(): string {
  return join(here, "..", here.endsWith(join("dist", "src")) ? join("..", "migrations") : "migrations");
}

/** Aplica, em ordem e uma vez cada, os `NNN_nome.sql` ainda não registrados. Seguro com várias instâncias (lock consultivo). */
export async function migrate(db: Db, dir: string = migrationsDir()): Promise<string[]> {
  const client = await db.connect();
  const applied: string[] = [];
  try {
    await client.query("select pg_advisory_lock(7429001)");
    await client.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
    const done = new Set((await client.query<{ name: string }>("select name from schema_migrations")).rows.map((row) => row.name));
    const files = readdirSync(dir).filter((file) => /^\d+_.+\.sql$/.test(file)).sort();
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = readFileSync(join(dir, file), "utf8");
      try {
        await client.query("begin");
        await client.query(sql);
        await client.query("insert into schema_migrations (name) values ($1)", [file]);
        await client.query("commit");
      } catch (error) {
        await client.query("rollback").catch(() => undefined);
        throw new Error(`Migração ${file} falhou: ${(error as Error).message}`);
      }
      applied.push(file);
    }
  } finally {
    await client.query("select pg_advisory_unlock(7429001)").catch(() => undefined);
    client.release();
  }
  return applied;
}
