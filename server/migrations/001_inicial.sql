-- Life Rush · contas. Só o necessário (LGPD): e-mail, hash da senha, sub do Google, nome de exibição, XP, conquistas e
-- eventos de recompensa. Nada de IP, user-agent nem dado da partida além do que a recompensa precisa.

create table accounts (
  id uuid primary key default gen_random_uuid(),
  -- E-mail normalizado (minúsculas, NFKC). Único entre contas locais e do Google.
  email text not null,
  password_hash text,
  google_sub text,
  display_name text not null,
  email_verified_at timestamptz,
  xp integer not null default 0 check (xp >= 0),
  created_at timestamptz not null default now(),
  constraint accounts_email_unique unique (email),
  constraint accounts_google_sub_unique unique (google_sub),
  constraint accounts_has_credential check (password_hash is not null or google_sub is not null)
);

-- Sessão no servidor. Só o hash (HMAC-SHA-256) do token de 256 bits fica aqui.
create table sessions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references accounts (id) on delete cascade,
  token_hash text not null unique,
  -- cookie: o navegador (httpOnly). token: Bearer em memória, para um lugar extra do hot-seat.
  kind text not null check (kind in ('cookie', 'token')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index sessions_account_idx on sessions (account_id);
create index sessions_expires_idx on sessions (expires_at);

-- Verificação de e-mail e recuperação de senha: uso único, só o hash, 1 h.
create table email_tokens (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references accounts (id) on delete cascade,
  kind text not null check (kind in ('verify', 'reset')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index email_tokens_account_idx on email_tokens (account_id);

-- Google (OIDC): o state vale uma vez e fica preso ao navegador que iniciou (cookie de vínculo).
create table oauth_states (
  state_hash text primary key,
  binding_hash text not null,
  nonce text not null,
  code_verifier text not null,
  expires_at timestamptz not null
);

-- Google com e-mail igual ao de uma conta local: nada é vinculado sem a senha dessa conta.
create table oauth_pending_links (
  token_hash text primary key,
  google_sub text not null,
  email text not null,
  display_name text not null,
  expires_at timestamptz not null
);

-- Quem reivindicou qual lugar de qual partida. Um lugar tem uma conta; uma conta tem um lugar por partida.
create table game_claims (
  game_id uuid not null,
  seat smallint not null check (seat between 0 and 3),
  account_id uuid not null references accounts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (game_id, seat),
  constraint game_claims_one_seat_per_account unique (game_id, account_id)
);

-- Eventos de recompensa. A unicidade é a idempotência: reload, retentativa e retomada do save não duplicam.
create table xp_events (
  id bigint generated always as identity primary key,
  account_id uuid not null references accounts (id) on delete cascade,
  kind text not null check (kind in ('week', 'end', 'achievement')),
  game_id uuid,
  seat smallint,
  week smallint,
  ref text,
  xp integer not null check (xp >= 0),
  detail jsonb,
  created_at timestamptz not null default now()
);
create unique index xp_events_week_uq on xp_events (game_id, seat, week) where kind = 'week';
create unique index xp_events_end_uq on xp_events (game_id, seat) where kind = 'end';
create unique index xp_events_achievement_uq on xp_events (account_id, ref) where kind = 'achievement';
create index xp_events_account_idx on xp_events (account_id);

create table account_achievements (
  account_id uuid not null references accounts (id) on delete cascade,
  achievement_id text not null,
  game_id uuid,
  earned_at timestamptz not null default now(),
  primary key (account_id, achievement_id)
);
