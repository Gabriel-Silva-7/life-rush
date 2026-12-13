import { Writable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import type { Config } from "../src/config.js";
import { createDb, migrate } from "../src/db.js";
import type { Db } from "../src/db.js";
import type { GoogleClaims, GoogleClient } from "../src/google.js";
import type { Mailer, MailMessage } from "../src/mailer.js";
import { RateLimiter } from "../src/ratelimit.js";
import type { Ctx } from "../src/context.js";
import type { HubHooks, LiveHub } from "../src/live/hub.js";

/** Origem do front (o jogo): a única, além das configuradas, aceita nas rotas que mudam estado. */
export const ORIGIN = "https://playliferush.com";
export const API_ORIGIN = "https://api.playliferush.com";
export const GOOD_PASSWORD = "uma-frase-bem-longa-42";

export const testDatabaseUrl = process.env.TEST_DATABASE_URL ?? "postgres://postgres:test@localhost:54329/liferush_test";

export class MemoryMailer implements Mailer {
  enabled = true;
  sent: MailMessage[] = [];
  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
  }
  /** O token do último link `?chave=TOKEN` enviado. */
  lastToken(key: string): string {
    const text = this.sent.at(-1)?.text ?? "";
    const match = new RegExp(`\\?${key}=([\\w-]+)`).exec(text);
    if (!match) throw new Error(`nenhum link ?${key}= no último e-mail`);
    return match[1];
  }
}

export class FakeGoogle implements GoogleClient {
  claims: GoogleClaims = { sub: "google-sub-1", email: "pessoa@gmail.com", emailVerified: true, name: "Pessoa Google" };
  failVerify = false;
  lastNonce = "";
  lastChallenge = "";
  authorizeUrl(p: { state: string; nonce: string; codeChallenge: string }): string {
    this.lastNonce = p.nonce;
    this.lastChallenge = p.codeChallenge;
    return `https://accounts.google.test/auth?state=${p.state}`;
  }
  async exchange(): Promise<string> {
    return "id-token-falso";
  }
  async verify(_idToken: string, nonce: string): Promise<GoogleClaims> {
    if (this.failVerify || nonce !== this.lastNonce) throw new Error("id_token inválido");
    return this.claims;
  }
}

export interface Harness {
  app: FastifyInstance;
  ctx: Ctx;
  db: Db;
  config: Config;
  mailer: MemoryMailer;
  google: FakeGoogle;
  logs: string[];
  /** O hub do online (só com LIVE_ENABLED). */
  hub: LiveHub | null;
  close(): Promise<void>;
}

/** Banco limpo + app. O Postgres vem de TEST_DATABASE_URL (veja server/README: um `postgres:16` descartável). */
/**
 * `google`: `true` (padrão) injeta o Google falso; `false`, nenhum; `"config"` deixa o app decidir pelo ambiente, como
 * em produção (sem GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET, sem Google).
 */
export async function startHarness(env: Record<string, string> = {}, options: { google?: boolean | "config"; live?: HubHooks; resetDb?: boolean } = {}): Promise<Harness> {
  const db = createDb(testDatabaseUrl);
  if (options.resetDb !== false) await db.query("drop schema public cascade; create schema public;");
  await migrate(db);
  const config = loadConfig({ NODE_ENV: "test", FRONTEND_ORIGIN: ORIGIN, PUBLIC_HOST: "api.playliferush.com", SESSION_SECRET: "x".repeat(40), ARGON2_MEMORY_KIB: "1024", ARGON2_TIME_COST: "1", LOG_LEVEL: "info", ...env });
  const logs: string[] = [];
  const stream = new Writable({ write(chunk, _encoding, done) { logs.push(String(chunk)); done(); } });
  const mailer = new MemoryMailer();
  const google = new FakeGoogle();
  const { app, ctx, hub } = await buildApp({ config, db, logStream: stream, mailer, google: options.google === "config" ? undefined : options.google === false ? null : google, limiter: new RateLimiter(), live: options.live });
  await app.ready();
  return {
    app, ctx, db, config, mailer, google, logs, hub,
    async close() {
      await app.close();
      await db.end();
    },
  };
}

export interface Reply {
  status: number;
  json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  headers: Record<string, string | string[] | number | undefined>;
  cookies: Record<string, string>;
  location: string | undefined;
}

/** Cliente de teste: guarda o cookie de sessão como um navegador (e manda o Origin como ele). */
export class Client {
  cookies = new Map<string, string>();
  constructor(readonly h: Harness, readonly ip = "fd00::0:0:1") {}

  async call(method: "GET" | "POST" | "DELETE", url: string, body?: unknown, options: { origin?: string | null; headers?: Record<string, string>; bearer?: string } = {}): Promise<Reply> {
    const headers: Record<string, string> = { ...options.headers };
    if (options.origin !== null) headers.origin = options.origin ?? ORIGIN;
    if (options.bearer) headers.authorization = `Bearer ${options.bearer}`;
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const response = await this.h.app.inject({ method, url, headers, remoteAddress: this.ip, ...(body === undefined ? {} : { payload: JSON.stringify(body), headers: { ...headers, "content-type": "application/json" } }) });
    const cookies: Record<string, string> = {};
    for (const set of response.cookies) {
      cookies[set.name] = set.value;
      if (set.value === "" || (set.maxAge !== undefined && set.maxAge <= 0)) this.cookies.delete(set.name);
      else this.cookies.set(set.name, set.value);
    }
    let json: unknown = null;
    try { json = response.json(); } catch { json = null; }
    return { status: response.statusCode, json, headers: response.headers, cookies, location: response.headers.location as string | undefined };
  }
  get = (url: string, options?: Parameters<Client["call"]>[3]) => this.call("GET", url, undefined, options);
  post = (url: string, body?: unknown, options?: Parameters<Client["call"]>[3]) => this.call("POST", url, body ?? {}, options);
  del = (url: string, body?: unknown, options?: Parameters<Client["call"]>[3]) => this.call("DELETE", url, body ?? {}, options);

  async register(email: string, password = GOOD_PASSWORD, displayName = "Jogador") {
    return this.post("/api/auth/register", { email, password, displayName });
  }
  async login(email: string, password = GOOD_PASSWORD, mode?: "token") {
    return this.post("/api/auth/login", { email, password, ...(mode ? { mode } : {}) });
  }
  /** Cadastra e entra. */
  async signUp(email: string, password = GOOD_PASSWORD) {
    await this.register(email, password);
    return this.login(email, password);
  }
}

export const gameId = () => crypto.randomUUID();
