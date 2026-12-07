import type { FastifyInstance, FastifyReply } from "fastify";
import { createAccount, findByEmail, findByGoogleSub, publicAccount } from "../accounts.js";
import type { AccountRow } from "../accounts.js";
import type { Ctx } from "../context.js";
import { hashToken, newToken, safeEqual, sha256Base64Url } from "../crypto.js";
import { cleanDisplayName, normalizeEmail } from "../email.js";
import { limited, startSession } from "./auth.js";

// Google (OIDC), authorization code + PKCE + state + nonce. O vínculo é pelo `sub`. Se o e-mail do Google já tem conta
// local, NADA é vinculado sozinho: o jogador precisa provar a senha dessa conta (rota /google/link).

const OAUTH_COOKIE = "lr_oauth";
const LINK_COOKIE = "lr_link";
const STATE_TTL_MS = 10 * 60 * 1000;

const cookieOptions = (ctx: Ctx, path: string) => ({ httpOnly: true, secure: ctx.config.cookieSecure, sameSite: "lax" as const, path, maxAge: STATE_TTL_MS / 1000 });

export async function googleRoutes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  const { db, config } = ctx;
  const fail = (reply: FastifyReply, reason: string) => reply.redirect(`${config.frontendOrigin}/?conta=erro&motivo=${reason}`);
  const finish = async (request: Parameters<typeof startSession>[1], reply: FastifyReply, account: AccountRow) => {
    await startSession(ctx, request, reply, account, "cookie");
    reply.clearCookie(OAUTH_COOKIE, { path: "/api/auth/google" });
    return reply.redirect(`${config.frontendOrigin}/?conta=ok`);
  };

  app.get("/api/auth/google/start", async (request, reply) => {
    if (!ctx.google) return reply.code(404).send({ error: "google_indisponivel", message: "O login com Google não está configurado." });
    if (limited(ctx, request, reply, "google", "", { max: 30, windowMs: 15 * 60 * 1000 }, { max: 1, windowMs: 1 })) return;
    const state = newToken();
    const nonce = newToken();
    const verifier = newToken();
    const binding = newToken();
    await db.query("insert into oauth_states (state_hash, binding_hash, nonce, code_verifier, expires_at) values ($1, $2, $3, $4, $5)", [
      hashToken(config.sessionSecret, state),
      hashToken(config.sessionSecret, binding),
      nonce,
      verifier,
      new Date(Date.now() + STATE_TTL_MS),
    ]);
    reply.setCookie(OAUTH_COOKIE, binding, cookieOptions(ctx, "/api/auth/google"));
    return reply.redirect(ctx.google.authorizeUrl({ state, nonce, codeChallenge: sha256Base64Url(verifier) }));
  });

  app.get("/api/auth/google/callback", async (request, reply) => {
    if (!ctx.google) return reply.code(404).send({ error: "google_indisponivel" });
    const query = request.query as Record<string, unknown>;
    const code = typeof query.code === "string" ? query.code : "";
    const state = typeof query.state === "string" ? query.state : "";
    const binding = request.cookies[OAUTH_COOKIE] ?? "";
    reply.clearCookie(OAUTH_COOKIE, { path: "/api/auth/google" });
    if (typeof query.error === "string") return fail(reply, "cancelado");
    if (!code || !state || !binding || state.length > 200 || code.length > 2000) return fail(reply, "estado");

    // O state vale UMA vez: é apagado ao ser lido, mesmo que algo adiante falhe.
    const row = (
      await db.query<{ binding_hash: string; nonce: string; code_verifier: string }>(
        "delete from oauth_states where state_hash = $1 and expires_at > now() returning binding_hash, nonce, code_verifier",
        [hashToken(config.sessionSecret, state)],
      )
    ).rows[0];
    if (!row || !safeEqual(row.binding_hash, hashToken(config.sessionSecret, binding))) return fail(reply, "estado");

    let claims;
    try {
      claims = await ctx.google.verify(await ctx.google.exchange(code, row.code_verifier), row.nonce);
    } catch (error) {
      ctx.log.warn({ err: { message: (error as Error).message } }, "login com Google recusado");
      return fail(reply, "token");
    }
    if (!claims.emailVerified) return fail(reply, "email_nao_verificado");

    const bySub = await findByGoogleSub(db, claims.sub);
    if (bySub) return finish(request, reply, bySub);

    const email = normalizeEmail(claims.email);
    const sameEmail = await findByEmail(db, email);
    if (sameEmail) {
      // Não vincula sozinho. Guarda o pedido (por 10 min, preso a este navegador) e pede a senha da conta local.
      const token = newToken();
      await db.query("insert into oauth_pending_links (token_hash, google_sub, email, display_name, expires_at) values ($1, $2, $3, $4, $5)", [
        hashToken(config.sessionSecret, token),
        claims.sub,
        email,
        cleanDisplayName(claims.name, email),
        new Date(Date.now() + STATE_TTL_MS),
      ]);
      reply.setCookie(LINK_COOKIE, token, cookieOptions(ctx, "/api/auth/google"));
      return reply.redirect(`${config.frontendOrigin}/?conta=vincular`);
    }
    const created = await createAccount(db, { email, passwordHash: null, googleSub: claims.sub, displayName: cleanDisplayName(claims.name, email), verified: true });
    if (!created) return fail(reply, "estado");
    return finish(request, reply, created);
  });

  app.get("/api/auth/google/pending", async (request, reply) => {
    const pending = await pendingLink(request.cookies[LINK_COOKIE]);
    if (!pending) return reply.code(404).send({ error: "sem_pedido", message: "Nenhum vínculo pendente." });
    return { email: pending.email };
  });

  const pendingLink = async (token: string | undefined) => {
    if (!token || token.length > 200) return null;
    return (
      (await db.query<{ google_sub: string; email: string; display_name: string }>(
        "select google_sub, email, display_name from oauth_pending_links where token_hash = $1 and expires_at > now()",
        [hashToken(config.sessionSecret, token)],
      )).rows[0] ?? null
    );
  };

  // Vincular o Google a uma conta local existente: exige a senha dessa conta.
  app.post("/api/auth/google/link", async (request, reply) => {
    const token = request.cookies[LINK_COOKIE];
    const pending = await pendingLink(token);
    if (!pending) return reply.code(400).send({ error: "sem_pedido", message: "O pedido de vínculo venceu. Entre com o Google de novo." });
    if (limited(ctx, request, reply, "login", pending.email, { max: 30, windowMs: 15 * 60 * 1000 }, { max: 10, windowMs: 15 * 60 * 1000 })) return;
    const wait = Math.max(ctx.emailLock.locked(pending.email), ctx.ipLock.locked(request.clientIp));
    if (wait > 0) return reply.header("retry-after", String(wait)).code(429).send({ error: "muitas_tentativas", message: "Muitas tentativas. Espere um pouco e tente de novo.", retryAfter: wait });
    const body = (request.body && typeof request.body === "object" ? request.body : {}) as Record<string, unknown>;
    const password = typeof body.password === "string" ? body.password : "";
    const account = await findByEmail(db, pending.email);
    const valid = account?.password_hash ? await ctx.hasher.verify(account.password_hash, password) : (await ctx.hasher.burn(password), false);
    if (!account || !valid || account.google_sub) {
      ctx.emailLock.fail(pending.email);
      ctx.ipLock.fail(request.clientIp);
      return reply.code(401).send({ error: "credenciais_invalidas", message: "E-mail ou senha incorretos." });
    }
    ctx.emailLock.succeed(pending.email);
    await db.query("update accounts set google_sub = $2, email_verified_at = coalesce(email_verified_at, now()) where id = $1 and google_sub is null", [account.id, pending.google_sub]);
    await db.query("delete from oauth_pending_links where token_hash = $1", [hashToken(config.sessionSecret, token!)]);
    reply.clearCookie(LINK_COOKIE, { path: "/api/auth/google" });
    const linked = { ...account, google_sub: pending.google_sub };
    await startSession(ctx, request, reply, linked, "cookie");
    return { account: await publicAccount(db, linked) };
  });
}
