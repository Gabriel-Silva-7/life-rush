import type { FastifyBaseLogger } from "fastify";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import type { GoogleClient } from "./google.js";
import type { Mailer } from "./mailer.js";
import type { PasswordHasher } from "./password.js";
import type { FailureLock, RateLimiter } from "./ratelimit.js";

/** Tudo de que as rotas dependem; os testes trocam as peças externas (Google, e-mail, relógio dos limites). */
export interface Ctx {
  readonly config: Config;
  readonly db: Db;
  readonly mailer: Mailer;
  readonly google: GoogleClient | null;
  readonly hasher: PasswordHasher;
  readonly commonPasswords: ReadonlySet<string>;
  readonly limiter: RateLimiter;
  readonly emailLock: FailureLock;
  readonly ipLock: FailureLock;
  readonly log: FastifyBaseLogger;
}
