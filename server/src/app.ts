import cookie from "@fastify/cookie";
import websocket from "@fastify/websocket";
import { isIP } from "node:net";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import type { Writable } from "node:stream";
import { loadAuth } from "./auth.js";
import type { Config } from "./config.js";
import type { Ctx } from "./context.js";
import type { Db } from "./db.js";
import { createGoogleClient } from "./google.js";
import { LiveHub } from "./live/hub.js";
import type { HubHooks } from "./live/hub.js";
import { liveRoutes } from "./live/routes.js";
import type { GoogleClient } from "./google.js";
import { createMailer } from "./mailer.js";
import type { Mailer } from "./mailer.js";
import { createHasher, loadCommonPasswords } from "./password.js";
import { FailureLock, RateLimiter } from "./ratelimit.js";
import { accountRoutes } from "./routes/account.js";
import { authRoutes } from "./routes/auth.js";
import { googleRoutes } from "./routes/google.js";
import { xpRoutes } from "./routes/xp.js";
import { purgeExpired } from "./sessions.js";

export interface BuildOptions {
  readonly config: Config;
  readonly db: Db;
  /** Para testes: capturar o log (nenhum corpo de requisição pode aparecer nele). */
  readonly logStream?: Writable;
  readonly mailer?: Mailer;
  readonly google?: GoogleClient | null;
  readonly limiter?: RateLimiter;
  /** Para testes do online: relógio, núcleo da sala e observador (ver `HubHooks`). */
  readonly live?: HubHooks;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export async function buildApp(options: BuildOptions): Promise<{ app: FastifyInstance; ctx: Ctx; hub: LiveHub | null }> {
  const { config, db } = options;
  const app = Fastify({
    // O Fastify aceita também um número de proxies; os tipos dele não o listam.
    trustProxy: config.trustProxy as boolean | string[],
    bodyLimit: 16 * 1024,
    logger: {
      level: config.logLevel,
      ...(options.logStream ? { stream: options.logStream } : {}),
      // Nunca o corpo, nunca a query (o callback do Google leva code/state nela), nunca cookie ou Authorization.
      serializers: {
        req: (request) => ({ method: request.method, path: request.url.split("?")[0] }),
        res: (reply) => ({ statusCode: reply.statusCode }),
      },
      redact: ["req.headers", "headers.authorization", "headers.cookie"],
    },
  });
  app.removeContentTypeParser("text/plain");
  await app.register(cookie);
  // Online ao vivo. O fechamento das salas (1012, o cliente reconecta; a persistência das partidas ainda não existe, então a partida se perde) vem antes do
  // `preClose` do plugin, que derrubaria os sockets sem código. O plugin precisa vir antes das rotas; o `maxPayload`
  // fecha (1009) mensagens grandes.
  const hub = config.live.enabled ? new LiveHub(config.live, config.sessionSecret, app.log, options.live) : null;
  if (hub) {
    app.addHook("preClose", async () => hub.close());
    await app.register(websocket, { options: { maxPayload: config.live.maxPayload } });
  }

  const commonPasswords = loadCommonPasswords(config.commonPasswordsFile);
  const ctx: Ctx = {
    config,
    db,
    mailer: options.mailer ?? createMailer(config.mailer, app.log, config.smtpConfigured),
    google: options.google !== undefined ? options.google : config.google ? createGoogleClient(config.google) : null,
    hasher: createHasher(config.argon2),
    commonPasswords,
    limiter: options.limiter ?? new RateLimiter(),
    emailLock: new FailureLock({ freeFailures: 5, baseMs: 30_000, maxMs: 15 * 60_000 }),
    ipLock: new FailureLock({ freeFailures: 20, baseMs: 30_000, maxMs: 15 * 60_000 }),
    log: app.log,
  };

  const allowedOrigins = new Set(config.allowedOrigins);
  const ipHeader = config.trustProxy !== false ? config.clientIpHeader : undefined;

  app.decorateRequest("clientIp", "");
  app.addHook("onRequest", async (request, reply) => {
    // IP para os limites: o do cabeçalho do proxy só se a confiança no proxy foi ligada (TRUST_PROXY) e o valor é um IP.
    const forwarded = ipHeader ? request.headers[ipHeader] : undefined;
    request.clientIp = typeof forwarded === "string" && isIP(forwarded.trim()) ? forwarded.trim() : request.ip;

    reply.header("cache-control", "no-store");
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");

    // CORS: só o front (e as origens configuradas) lê respostas com credenciais. Outra origem: nenhum cabeçalho CORS.
    const origin = request.headers.origin;
    const known = origin !== undefined && allowedOrigins.has(origin);
    if (known) {
      reply.header("access-control-allow-origin", origin);
      reply.header("access-control-allow-credentials", "true");
      reply.header("access-control-expose-headers", "retry-after");
    }
    reply.header("vary", "Origin");
    if (request.method === "OPTIONS") {
      if (known) {
        reply.header("access-control-allow-methods", "GET, POST, DELETE, OPTIONS");
        reply.header("access-control-allow-headers", "Content-Type, Authorization");
        reply.header("access-control-max-age", "600");
      }
      return reply.code(204).send();
    }

    // CSRF: toda rota que muda estado exige um Origin conhecido. Sem Origin (curl solto) ou de outro site é 403.
    if (SAFE_METHODS.has(request.method)) return;
    if (!known) {
      return reply.code(403).send({ error: "origem_invalida", message: "Pedido recusado: origem não reconhecida." });
    }
  });
  app.addHook("preHandler", async (request, reply) => loadAuth(ctx, request, reply));
  app.decorateRequest("auth", null);

  app.setErrorHandler((error: Error & { statusCode?: number; validation?: unknown }, request, reply) => {
    const status = error.statusCode && error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500;
    // O log leva só o método e o caminho (serializador acima); a mensagem do erro nunca traz o corpo.
    if (status >= 500) request.log.error({ err: { name: error.name, message: error.message } }, "erro interno");
    return reply.code(status).send({ error: status === 500 ? "erro_interno" : "pedido_invalido", message: status === 500 ? "Algo deu errado. Tente de novo." : "Pedido inválido." });
  });

  app.get("/api/health", async (_request, reply) => {
    try {
      await db.query("select 1");
      return { ok: true };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });

  await app.register(async (scope) => authRoutes(scope, ctx));
  await app.register(async (scope) => googleRoutes(scope, ctx));
  await app.register(async (scope) => accountRoutes(scope, ctx));
  await app.register(async (scope) => xpRoutes(scope, ctx));
  if (hub) await app.register(async (scope) => liveRoutes(scope, ctx, hub));

  const timer = setInterval(() => {
    ctx.limiter.sweep(2 * 60 * 60 * 1000);
    ctx.emailLock.sweep();
    ctx.ipLock.sweep();
    void purgeExpired(db).catch(() => undefined);
  }, 10 * 60_000);
  timer.unref();
  app.addHook("onClose", async () => clearInterval(timer));

  return { app, ctx, hub };
}
