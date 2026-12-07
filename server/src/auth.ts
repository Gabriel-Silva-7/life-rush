import type { FastifyReply, FastifyRequest } from "fastify";
import type { AccountRow } from "./accounts.js";
import type { Ctx } from "./context.js";
import { findSession, SESSION_TTL_MS } from "./sessions.js";
import type { SessionInfo, SessionKind } from "./sessions.js";

declare module "fastify" {
  interface FastifyRequest {
    /** IP do cliente para os limites: `req.ip` ou, se configurado e confiável, o cabeçalho do proxy. */
    clientIp: string;
    auth: { readonly account: AccountRow; readonly session: SessionInfo } | null;
  }
}

/** `__Secure-` exige Secure mas permite `Domain` (o `__Host-` proíbe), necessário para o cookie valer no front e na API. */
export const cookieName = (secure: boolean) => (secure ? "__Secure-lr_sid" : "lr_sid");

const cookieAttributes = (ctx: Ctx) => ({
  httpOnly: true,
  secure: ctx.config.cookieSecure,
  sameSite: "lax" as const,
  path: "/",
  ...(ctx.config.cookieDomain ? { domain: ctx.config.cookieDomain } : {}),
});

export function setSessionCookie(ctx: Ctx, reply: FastifyReply, token: string): void {
  reply.setCookie(cookieName(ctx.config.cookieSecure), token, { ...cookieAttributes(ctx), maxAge: Math.floor(SESSION_TTL_MS / 1000) });
}

export function clearSessionCookie(ctx: Ctx, reply: FastifyReply): void {
  reply.clearCookie(cookieName(ctx.config.cookieSecure), cookieAttributes(ctx));
}

/** O token que a requisição apresenta: `Authorization: Bearer` (lugar extra do hot-seat) ou o cookie de sessão. */
export function presentedToken(ctx: Ctx, request: FastifyRequest): { token: string; kind: SessionKind } | null {
  const header = request.headers.authorization;
  if (header?.startsWith("Bearer ")) return { token: header.slice(7).trim(), kind: "token" };
  const cookie = request.cookies[cookieName(ctx.config.cookieSecure)];
  return cookie ? { token: cookie, kind: "cookie" } : null;
}

/** Carrega a sessão (e a renova, se for de cookie, reemitindo o cookie). Não recusa: quem exige login usa `requireAuth`. */
export async function loadAuth(ctx: Ctx, request: FastifyRequest, reply: FastifyReply): Promise<void> {
  request.auth = null;
  const presented = presentedToken(ctx, request);
  if (!presented || presented.token.length < 20 || presented.token.length > 200) return;
  const found = await findSession(ctx.db, ctx.config.sessionSecret, presented.token);
  if (!found || found.session.kind !== presented.kind) return;
  request.auth = found;
  if (found.session.refreshed && presented.kind === "cookie") setSessionCookie(ctx, reply, presented.token);
}

export function requireAuth(request: FastifyRequest, reply: FastifyReply): request is FastifyRequest & { auth: NonNullable<FastifyRequest["auth"]> } {
  if (request.auth) return true;
  void reply.code(401).send({ error: "nao_autenticado", message: "Entre na sua conta." });
  return false;
}
