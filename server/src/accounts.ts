import type { Db } from "./db.js";
import { levelOf } from "./xp/levels.js";
import type { LevelInfo } from "./xp/levels.js";

export interface AccountRow {
  readonly id: string;
  readonly email: string;
  readonly password_hash: string | null;
  readonly google_sub: string | null;
  readonly display_name: string;
  readonly email_verified_at: Date | null;
  readonly xp: number;
  readonly created_at: Date;
}

const columns = "id, email, password_hash, google_sub, display_name, email_verified_at, xp, created_at";

export async function findByEmail(db: Db, email: string): Promise<AccountRow | null> {
  return (await db.query<AccountRow>(`select ${columns} from accounts where email = $1`, [email])).rows[0] ?? null;
}

export async function findById(db: Db, id: string): Promise<AccountRow | null> {
  return (await db.query<AccountRow>(`select ${columns} from accounts where id = $1`, [id])).rows[0] ?? null;
}

export async function findByGoogleSub(db: Db, sub: string): Promise<AccountRow | null> {
  return (await db.query<AccountRow>(`select ${columns} from accounts where google_sub = $1`, [sub])).rows[0] ?? null;
}

/** `null` = o e-mail já existe (corrida com outro cadastro igual). */
export async function createAccount(
  db: Db,
  input: { email: string; passwordHash: string | null; googleSub: string | null; displayName: string; verified: boolean },
): Promise<AccountRow | null> {
  const result = await db.query<AccountRow>(
    `insert into accounts (email, password_hash, google_sub, display_name, email_verified_at)
     values ($1, $2, $3, $4, case when $5 then now() end)
     on conflict do nothing returning ${columns}`,
    [input.email, input.passwordHash, input.googleSub, input.displayName, input.verified],
  );
  return result.rows[0] ?? null;
}

export interface PublicAccount {
  readonly id: string;
  readonly displayName: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly hasPassword: boolean;
  readonly googleLinked: boolean;
  readonly xp: number;
  readonly level: LevelInfo;
  readonly achievements: readonly { readonly id: string; readonly earnedAt: string }[];
  readonly createdAt: string;
}

export async function publicAccount(db: Db, row: AccountRow): Promise<PublicAccount> {
  const earned = await db.query<{ achievement_id: string; earned_at: Date }>(
    "select achievement_id, earned_at from account_achievements where account_id = $1 order by earned_at, achievement_id",
    [row.id],
  );
  return {
    id: row.id,
    displayName: row.display_name,
    email: row.email,
    emailVerified: row.email_verified_at !== null,
    hasPassword: row.password_hash !== null,
    googleLinked: row.google_sub !== null,
    xp: row.xp,
    level: levelOf(row.xp),
    achievements: earned.rows.map((entry) => ({ id: entry.achievement_id, earnedAt: entry.earned_at.toISOString() })),
    createdAt: row.created_at.toISOString(),
  };
}
