import { hashToken, newToken } from "./crypto.js";
import type { Db } from "./db.js";
import type { AccountRow } from "./accounts.js";

// Sessões no servidor: token aleatório de 256 bits; no banco só o hash. Expiração deslizante de 30 dias.

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** A sessão só é renovada no banco (e o cookie reemitido) se passou este tempo desde a última renovação. */
const REFRESH_AFTER_MS = 5 * 60 * 1000;

export type SessionKind = "cookie" | "token";

export interface SessionInfo {
  readonly id: string;
  readonly kind: SessionKind;
  /** Verdadeiro quando esta chamada estendeu a validade (o cookie deve ser reemitido). */
  readonly refreshed: boolean;
}

export async function createSession(db: Db, secret: string, accountId: string, kind: SessionKind): Promise<{ token: string; expiresAt: Date }> {
  const token = newToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.query("insert into sessions (account_id, token_hash, kind, expires_at) values ($1, $2, $3, $4)", [accountId, hashToken(secret, token), kind, expiresAt]);
  return { token, expiresAt };
}

interface SessionJoin {
  readonly session_id: string;
  readonly kind: SessionKind;
  readonly last_seen_at: Date;
  readonly account: AccountRow;
}

export async function findSession(db: Db, secret: string, token: string): Promise<{ account: AccountRow; session: SessionInfo } | null> {
  const result = await db.query<SessionJoin & AccountRow>(
    `select s.id as session_id, s.kind, s.last_seen_at, a.*
       from sessions s join accounts a on a.id = s.account_id
      where s.token_hash = $1 and s.expires_at > now()`,
    [hashToken(secret, token)],
  );
  const row = result.rows[0];
  if (!row) return null;
  let refreshed = false;
  if (Date.now() - row.last_seen_at.getTime() > REFRESH_AFTER_MS) {
    await db.query("update sessions set last_seen_at = now(), expires_at = $2 where id = $1", [row.session_id, new Date(Date.now() + SESSION_TTL_MS)]);
    refreshed = true;
  }
  const { session_id: id, kind, last_seen_at: _seen, ...account } = row;
  void _seen;
  return { account: account as AccountRow, session: { id, kind, refreshed } };
}

export async function deleteSession(db: Db, secret: string, token: string): Promise<void> {
  await db.query("delete from sessions where token_hash = $1", [hashToken(secret, token)]);
}

export async function deleteAccountSessions(db: Db, accountId: string): Promise<void> {
  await db.query("delete from sessions where account_id = $1", [accountId]);
}

/** Limpeza periódica de sessões e tokens vencidos. */
export async function purgeExpired(db: Db): Promise<void> {
  await db.query("delete from sessions where expires_at < now()");
  await db.query("delete from email_tokens where expires_at < now() - interval '1 day'");
  await db.query("delete from oauth_states where expires_at < now()");
  await db.query("delete from oauth_pending_links where expires_at < now()");
}
