import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createAccount, findByEmail, findById, publicAccount } from "../accounts.js";
import type { AccountRow } from "../accounts.js";
import { clearSessionCookie, presentedToken, requireAuth, setSessionCookie } from "../auth.js";
import type { Ctx } from "../context.js";
import { hashToken, newToken } from "../crypto.js";
import { withTx } from "../db.js";
import { cleanDisplayName, isValidEmail, normalizeEmail } from "../email.js";
import { checkPassword, passwordMessages } from "../password.js";
import { createSession, deleteSession } from "../sessions.js";

const HOUR = 60 * 60 * 1000;
const FIFTEEN_MIN = 15 * 60 * 1000;
const TOKEN_TTL_MS = HOUR;

const neutralLogin = { error: "credenciais_invalidas", message: "E-mail ou senha incorretos." };
const tooMany = (retryAfter: number) => ({ error: "muitas_tentativas", message: "Muitas tentativas. Espere um pouco e tente de novo.", retryAfter });

type Body = Record<string, unknown>;
const bodyOf = (request: FastifyRequest): Body => (request.body && typeof request.body === "object" ? (request.body as Body) : {});
const str = (value: unknown): string => (typeof value === "string" ? value : "");

/** Abre uma sessão nova para a conta (rotação: a sessão apresentada, se houver, é encerrada) e a entrega ao cliente. */
export async function startSession(ctx: Ctx, request: FastifyRequest, reply: FastifyReply, account: AccountRow, mode: "cookie" | "token"): Promise<{ token?: string }> {
  // Rotação do login pelo navegador: a sessão de cookie apresentada é encerrada. O modo `token` (lugar extra do
  // hot-seat) nunca encerra o cookie da conta principal que já está aberta neste navegador.
  const old = presentedToken(ctx, request);
  if (mode === "cookie" && old?.kind === "cookie") await deleteSession(ctx.db, ctx.config.sessionSecret, old.token);
  const { token } = await createSession(ctx.db, ctx.config.sessionSecret, account.id, mode);
  if (mode === "cookie") {
    setSessionCookie(ctx, reply, token);
    return {};
  }
  return { token };
}

/** Limites por IP e por e-mail. Devolve `true` se já respondeu (recusou). */
export function limited(ctx: Ctx, request: FastifyRequest, reply: FastifyReply, scope: string, email: string, ip: { max: number; windowMs: number }, perEmail: { max: number; windowMs: number }): boolean {
  const byIp = ctx.limiter.hit(`${scope}:ip:${request.clientIp}`, ip);
  const byEmail = email ? ctx.limiter.hit(`${scope}:email:${email}`, perEmail) : { allowed: true, retryAfter: 0 };
  if (byIp.allowed && byEmail.allowed) return false;
  const retryAfter = Math.max(byIp.retryAfter, byEmail.retryAfter);
  void reply.header("retry-after", String(retryAfter)).code(429).send(tooMany(retryAfter));
  return true;
}

function lockedFor(ctx: Ctx, request: FastifyRequest, email: string): number {
  return Math.max(ctx.emailLock.locked(email), ctx.ipLock.locked(request.clientIp));
}

export async function issueEmailToken(ctx: Ctx, accountId: string, kind: "verify" | "reset"): Promise<string> {
  const token = newToken();
  await ctx.db.query("update email_tokens set used_at = now() where account_id = $1 and kind = $2 and used_at is null", [accountId, kind]);
  await ctx.db.query("insert into email_tokens (account_id, kind, token_hash, expires_at) values ($1, $2, $3, $4)", [accountId, kind, hashToken(ctx.config.sessionSecret, token), new Date(Date.now() + TOKEN_TTL_MS)]);
  return token;
}

function mailFireAndForget(ctx: Ctx, to: string, subject: string, text: string): void {
  // Não espera o envio: o tempo da resposta não pode mostrar se o e-mail tem conta.
  void ctx.mailer.send({ to, subject, text }).catch((error: Error) => ctx.log.error({ err: { message: error.message } }, "falha ao enviar e-mail"));
}

export async function authRoutes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  const { config, db, hasher } = ctx;

  app.get("/api/auth/providers", async () => ({
    google: ctx.google !== null,
    passwordReset: ctx.mailer.enabled,
    emailVerification: ctx.mailer.enabled,
  }));

  app.get("/api/auth/me", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    return { account: await publicAccount(db, request.auth.account) };
  });

  app.post("/api/auth/register", async (request, reply) => {
    const body = bodyOf(request);
    const email = normalizeEmail(str(body.email));
    const password = str(body.password);
    if (limited(ctx, request, reply, "register", email, { max: 10, windowMs: HOUR }, { max: 3, windowMs: HOUR })) return;
    if (!isValidEmail(email)) return reply.code(400).send({ error: "dados_invalidos", message: "Informe um e-mail válido." });
    const refusal = checkPassword(password, email, ctx.commonPasswords);
    if (refusal) return reply.code(400).send({ error: "senha_fraca", message: passwordMessages[refusal] });
    const displayName = cleanDisplayName(body.displayName, email);

    // Faz o hash antes de olhar o banco: cadastrar um e-mail novo ou repetido leva o mesmo tempo e dá a mesma resposta.
    const passwordHash = await hasher.hash(password);
    const existing = await findByEmail(db, email);
    if (!existing) {
      const created = await createAccount(db, { email, passwordHash, googleSub: null, displayName, verified: false });
      if (created && ctx.mailer.enabled) {
        const token = await issueEmailToken(ctx, created.id, "verify");
        mailFireAndForget(ctx, email, "Confirme seu e-mail — Life Rush", `Para confirmar seu e-mail, abra: ${config.frontendOrigin}/?verificar=${token}\n\nO link vale por 1 hora e só funciona uma vez.`);
      }
    }
    return reply.code(202).send({ ok: true, message: "Cadastro recebido. Agora entre com o seu e-mail e a sua senha." });
  });

  app.post("/api/auth/login", async (request, reply) => {
    const body = bodyOf(request);
    const email = normalizeEmail(str(body.email));
    const password = str(body.password);
    const mode = body.mode === "token" ? "token" : "cookie";
    if (limited(ctx, request, reply, "login", email, { max: 30, windowMs: FIFTEEN_MIN }, { max: 10, windowMs: FIFTEEN_MIN })) return;
    const wait = lockedFor(ctx, request, email);
    if (wait > 0) return reply.header("retry-after", String(wait)).code(429).send(tooMany(wait));
    if (!email || !password || password.length > 128) return reply.code(401).send(neutralLogin);

    const account = await findByEmail(db, email);
    const valid = account?.password_hash ? await hasher.verify(account.password_hash, password) : (await hasher.burn(password), false);
    if (!account || !valid) {
      ctx.emailLock.fail(email);
      ctx.ipLock.fail(request.clientIp);
      return reply.code(401).send(neutralLogin);
    }
    ctx.emailLock.succeed(email);
    if (config.requireVerifiedEmail && !account.email_verified_at) {
      return reply.code(403).send({ error: "email_nao_verificado", message: "Confirme o seu e-mail pelo link que enviamos." });
    }
    const started = await startSession(ctx, request, reply, account, mode);
    return { account: await publicAccount(db, account), ...started };
  });

  app.post("/api/auth/logout", async (request, reply) => {
    const presented = presentedToken(ctx, request);
    if (presented) await deleteSession(db, config.sessionSecret, presented.token);
    clearSessionCookie(ctx, reply);
    return { ok: true };
  });

  app.post("/api/auth/password/forgot", async (request, reply) => {
    if (!ctx.mailer.enabled) {
      return reply.code(503).send({ error: "recuperacao_desabilitada", message: "A recuperação de senha está desabilitada neste servidor (sem envio de e-mail configurado)." });
    }
    const email = normalizeEmail(str(bodyOf(request).email));
    if (limited(ctx, request, reply, "forgot", email, { max: 10, windowMs: HOUR }, { max: 3, windowMs: HOUR })) return;
    const account = isValidEmail(email) ? await findByEmail(db, email) : null;
    if (account) {
      const token = await issueEmailToken(ctx, account.id, "reset");
      mailFireAndForget(ctx, email, "Redefinir a senha — Life Rush", `Para escolher uma nova senha, abra: ${config.frontendOrigin}/?redefinir=${token}\n\nO link vale por 1 hora e só funciona uma vez. Se não foi você, ignore este e-mail.`);
    }
    return reply.code(202).send({ ok: true, message: "Se esse e-mail tiver uma conta, enviamos um link para redefinir a senha." });
  });

  app.post("/api/auth/password/reset", async (request, reply) => {
    const body = bodyOf(request);
    const token = str(body.token);
    const password = str(body.password);
    if (limited(ctx, request, reply, "reset", "", { max: 20, windowMs: HOUR }, { max: 1, windowMs: 1 })) return;
    const invalid = () => reply.code(400).send({ error: "link_invalido", message: "Esse link não vale mais. Peça um novo." });
    if (token.length < 20 || token.length > 200) return invalid();
    const hash = hashToken(config.sessionSecret, token);
    const pending = await db.query<{ account_id: string }>("select account_id from email_tokens where token_hash = $1 and kind = 'reset' and used_at is null and expires_at > now()", [hash]);
    if (!pending.rows[0]) return invalid();
    const account = await findById(db, pending.rows[0].account_id);
    if (!account) return invalid();
    const refusal = checkPassword(password, account.email, ctx.commonPasswords);
    if (refusal) return reply.code(400).send({ error: "senha_fraca", message: passwordMessages[refusal] });
    const passwordHash = await hasher.hash(password);
    const done = await withTx(db, async (tx) => {
      const used = await tx.query("update email_tokens set used_at = now() where token_hash = $1 and kind = 'reset' and used_at is null and expires_at > now()", [hash]);
      if (!used.rowCount) return false;
      await tx.query("update accounts set password_hash = $2, email_verified_at = coalesce(email_verified_at, now()) where id = $1", [account.id, passwordHash]);
      await tx.query("delete from sessions where account_id = $1", [account.id]);
      return true;
    });
    if (!done) return invalid();
    ctx.emailLock.succeed(account.email);
    return { ok: true, message: "Senha trocada. Entre com a nova senha." };
  });

  app.post("/api/auth/email/verify", async (request, reply) => {
    const token = str(bodyOf(request).token);
    if (limited(ctx, request, reply, "verify", "", { max: 30, windowMs: HOUR }, { max: 1, windowMs: 1 })) return;
    const invalid = () => reply.code(400).send({ error: "link_invalido", message: "Esse link não vale mais. Peça um novo." });
    if (token.length < 20 || token.length > 200) return invalid();
    const done = await withTx(db, async (tx) => {
      const used = await tx.query<{ account_id: string }>(
        "update email_tokens set used_at = now() where token_hash = $1 and kind = 'verify' and used_at is null and expires_at > now() returning account_id",
        [hashToken(config.sessionSecret, token)],
      );
      if (!used.rows[0]) return false;
      await tx.query("update accounts set email_verified_at = coalesce(email_verified_at, now()) where id = $1", [used.rows[0].account_id]);
      return true;
    });
    return done ? { ok: true } : invalid();
  });

  app.post("/api/auth/email/resend", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    if (!ctx.mailer.enabled) return reply.code(503).send({ error: "recuperacao_desabilitada", message: "O envio de e-mail está desabilitado neste servidor." });
    const account = request.auth.account;
    if (limited(ctx, request, reply, "resend", account.email, { max: 10, windowMs: HOUR }, { max: 3, windowMs: HOUR })) return;
    if (!account.email_verified_at) {
      const token = await issueEmailToken(ctx, account.id, "verify");
      mailFireAndForget(ctx, account.email, "Confirme seu e-mail — Life Rush", `Para confirmar seu e-mail, abra: ${config.frontendOrigin}/?verificar=${token}\n\nO link vale por 1 hora e só funciona uma vez.`);
    }
    return reply.code(202).send({ ok: true });
  });

}
