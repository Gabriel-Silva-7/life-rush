create table rooms (
  code text primary key,
  phase text not null check (phase in ('lobby', 'playing', 'ended', 'closed')),
  close_reason text,
  checkpoint json not null,
  ordinal integer not null check (ordinal >= 0),
  replay_base json,
  replay_after integer not null check (replay_after between 0 and ordinal),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  purge_at timestamptz not null
);

create index rooms_purge_at on rooms (purge_at);

create table room_seats (
  room_code text not null references rooms (code) on delete cascade,
  member_id uuid not null,
  token_hash text not null,
  primary key (room_code, member_id),
  unique (room_code, token_hash)
);

create table room_actions (
  room_code text not null references rooms (code) on delete cascade,
  ordinal integer not null check (ordinal > 0),
  seq integer not null check (seq >= 0),
  seat integer,
  input json not null,
  at timestamptz not null,
  primary key (room_code, ordinal)
);
