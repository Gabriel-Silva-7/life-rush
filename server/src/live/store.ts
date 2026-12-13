import { isDeepStrictEqual } from "node:util";
import type { FastifyBaseLogger } from "fastify";
import { validateSeats } from "../../../rules/hotseat.js";
import { onlineConfig, roomReduce } from "../../../rules/online/index.js";
import type { Room, RoomInput } from "../../../rules/online/index.js";
import { adaptSession, currentContentVersion, inspectSession, sameContentVersion } from "../../../rules/saveContent.js";
import { withTx } from "../db.js";
import type { Db } from "../db.js";

const RETENTION_MS = 24 * 60 * 60_000;

interface ActionRow {
  readonly ordinal: number;
  readonly seq: number;
  readonly seat: number | null;
  readonly input: RoomInput;
  readonly at: Date;
}

interface RoomRow {
  readonly checkpoint: Room;
  readonly ordinal: number;
  readonly replay_base: Room | null;
  readonly replay_after: number;
  readonly updated_at: Date;
  readonly purge_at: Date;
}

interface ReplayBase {
  readonly room: Room | null;
  readonly after: number;
}

interface Snapshot {
  readonly room: Room;
  readonly seats: readonly (readonly [string, string])[];
  readonly at: number;
  readonly purgeAt: number;
  readonly ordinal: number;
  readonly base: ReplayBase;
}

interface Pending {
  readonly actions: ActionRow[];
  readonly waiting: (() => void)[];
  snapshot: Snapshot;
  running?: Promise<void>;
}

function replay(row: RoomRow, actions: readonly ActionRow[]): Room {
  let room = row.replay_base;
  let ordinal = row.replay_after;
  for (const action of actions) {
    if (action.ordinal !== ++ordinal) throw new Error("log incompleto");
    const result = roomReduce(room, action.input, action.at.getTime());
    if (!result.room || result.room === room || result.refusal) throw new Error("transição inválida");
    room = result.room;
  }
  if (!room || ordinal !== row.ordinal || !isDeepStrictEqual(JSON.parse(JSON.stringify(room)), row.checkpoint)) {
    throw new Error("replay divergente");
  }
  return room;
}

function adapt(room: Room): Room {
  const contentVersion = currentContentVersion();
  if (!room.game) return { ...room, contentVersion };
  if (!room.seats || validateSeats(room.seats)) throw new Error("lugares incompatíveis");
  const session = adaptSession({ phase: "playing", seats: room.seats, seed: room.seed, game: room.game, holder: room.game.turn, handoff: null });
  if (inspectSession({ game: session.game, seats: session.seats }).length) throw new Error("conteúdo incompatível");
  return { ...room, game: session.game, contentVersion };
}

function restoreClock(room: Room, savedAt: number, now: number): Room {
  const clock = room.clock ?? onlineConfig.defaultClock;
  if (room.phase !== "playing" || !room.game) return clock === room.clock ? room : { ...room, clock, turnClock: null };
  // O checkpoint dá o último instante conhecido da sala antes do reinício.
  const downtime = Math.max(0, now - savedAt);
  if (!downtime && room.turnClock && clock === room.clock) return room;
  const turnClock = room.turnClock;
  return {
    ...room,
    clock,
    turnClock: turnClock
      ? {
          ...turnClock,
          startedAt: turnClock.startedAt + downtime,
          readyAt: turnClock.readyAt === null ? null : turnClock.readyAt + downtime,
        }
      : { player: room.game.turn, week: room.game.week, startedAt: now, readyAt: null },
    members: room.members.map((member) => member.connected || member.left ? member : { ...member, since: member.since + downtime }),
  };
}

/** Uma gravação em andamento por sala. Entradas que chegarem juntas compartilham a próxima transação. */
export class RoomStore {
  private readonly codes = new Set<string>();
  private readonly pending = new Map<string, Pending>();
  private readonly cursors = new Map<string, { ordinal: number; base: ReplayBase; purgeAt: number }>();

  constructor(private readonly db: Db, private readonly log: FastifyBaseLogger) {}

  has(code: string): boolean {
    return this.codes.has(code);
  }

  async load(now: number): Promise<{ room: Room; seats: Map<string, string> }[]> {
    await this.purge(now);
    const { rows } = await this.db.query<{ code: string; load: boolean }>(
      "select code, (phase <> 'closed' or close_reason = 'content') as load from rooms",
    );
    for (const { code } of rows) this.codes.add(code);
    const restored = [];
    const rebased = [];
    for (const { code, load } of rows) {
      if (!load) continue;
      const { rows: [row] } = await this.db.query<RoomRow>(
        "select checkpoint, ordinal, replay_base, replay_after, updated_at, purge_at from rooms where code = $1", [code],
      );
      const { rows: credentials } = await this.db.query<{ member_id: string; token_hash: string }>(
        "select member_id, token_hash from room_seats where room_code = $1", [code],
      );
      const seats = new Map(credentials.map(({ token_hash, member_id }) => [token_hash, member_id]));
      this.cursors.set(code, {
        ordinal: row.ordinal,
        base: { room: row.replay_base, after: row.replay_after },
        purgeAt: row.purge_at.getTime(),
      });
      const { checkpoint } = row;
      let room = checkpoint;
      if (checkpoint.phase !== "closed") {
        const sameContent = sameContentVersion(checkpoint.contentVersion, currentContentVersion());
        // Checkpoints antigos podem não ter a opção da sala ou o relógio da vez.
        const hasClock = checkpoint.clock != null && (checkpoint.phase !== "playing" || checkpoint.turnClock != null);
        let rebase = !sameContent || !hasClock;
        const actions = !rebase ? (await this.db.query<ActionRow>(
          "select ordinal, seq, seat, input, at from room_actions where room_code = $1 and ordinal > $2 order by ordinal",
          [code, row.replay_after],
        )).rows : [];
        try {
          const restoredRoom = !sameContent ? adapt(checkpoint) : hasClock ? replay(row, actions) : checkpoint;
          room = restoreClock(restoredRoom, row.updated_at.getTime(), now);
          rebase ||= room !== restoredRoom;
        } catch {
          this.log.warn({ room: code }, "não foi possível retomar a sala");
          room = { ...checkpoint, phase: "closed", closedReason: "content", turnClock: null };
        }
        if (rebase || room.phase === "closed") rebased.push({ room, seats });
      }
      restored.push({ room, seats });
    }
    await Promise.all(rebased.map(({ room, seats }) => this.save(room, seats, now)));
    return restored;
  }

  save(room: Room, seats: ReadonlyMap<string, string>, now: number, input?: RoomInput): Promise<void> {
    const { code } = room;
    const cursor = this.cursors.get(code) ?? { ordinal: 0, base: { room: null, after: 0 }, purgeAt: now + RETENTION_MS };
    this.cursors.set(code, cursor);
    this.codes.add(code);
    const queued = this.pending.get(code);
    const actions = queued?.actions ?? [];
    if (input) {
      const seat = "member" in input ? room.members.find((member) => member.id === input.member)?.seat ?? null : null;
      actions.push({ ordinal: ++cursor.ordinal, seq: room.seq, seat, input, at: new Date(now) });
    } else {
      cursor.base = { room, after: cursor.ordinal };
    }
    // Detectar o vencimento ou adaptar uma sala parada não renova a retenção.
    if (input && (room.phase !== "closed" || input.type === "message")) cursor.purgeAt = (room.endedAt ?? now) + RETENTION_MS;
    const snapshot = { room, seats: [...seats], at: now, ...cursor };
    const entry: Pending = queued ?? { actions, snapshot, waiting: [] };
    entry.snapshot = snapshot;
    this.pending.set(code, entry);
    const attempted = new Promise<void>((resolve) => entry.waiting.push(resolve));
    void this.write(code, entry);
    return attempted;
  }

  private write(code: string, entry: Pending): Promise<void> {
    if (entry.running) return entry.running;
    const { snapshot } = entry;
    const actions = entry.actions.slice();
    const waiting = entry.waiting.splice(0);
    entry.running = this.commit(snapshot, actions).then(() => {
      entry.running = undefined;
      entry.actions.splice(0, actions.length);
      for (const done of waiting) done();
      if (entry.snapshot !== snapshot) return this.write(code, entry);
      this.pending.delete(code);
    }, (error: unknown) => {
      entry.running = undefined;
      this.log.error({ room: code, dbCode: sqlCode(error) }, "falha ao gravar sala");
      for (const done of [...waiting, ...entry.waiting.splice(0)]) done();
    });
    return entry.running;
  }

  async flush(): Promise<void> {
    await Promise.all([...this.pending].map(([code, entry]) => this.write(code, entry)));
  }

  private async commit({ room, seats, at, purgeAt, ordinal, base }: Snapshot, actions: readonly ActionRow[]): Promise<void> {
    await withTx(this.db, async (client) => {
      await client.query("set local statement_timeout = '5s'");
      await client.query(
        `insert into rooms (code, phase, close_reason, checkpoint, ordinal, replay_base, replay_after, created_at, updated_at, purge_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         on conflict (code) do update set phase = excluded.phase, close_reason = excluded.close_reason, checkpoint = excluded.checkpoint,
           ordinal = excluded.ordinal, replay_base = excluded.replay_base, replay_after = excluded.replay_after,
           updated_at = excluded.updated_at, purge_at = excluded.purge_at`,
        [room.code, room.phase, room.closedReason, JSON.stringify(room), ordinal, base.room && JSON.stringify(base.room),
          base.after, new Date(room.createdAt), new Date(at), new Date(purgeAt)],
      );
      await client.query("delete from room_seats where room_code = $1", [room.code]);
      await client.query(
        `insert into room_seats (room_code, token_hash, member_id)
         select $1, * from unnest($2::text[], $3::uuid[])`,
        [room.code, seats.map(([hash]) => hash), seats.map(([, member]) => member)],
      );
      if (actions.length) {
        await client.query(
          `insert into room_actions (room_code, ordinal, seq, seat, input, at)
           select $1, * from unnest($2::int[], $3::int[], $4::int[], $5::json[], $6::timestamptz[])
           on conflict (room_code, ordinal) do nothing`,
          [room.code, actions.map((action) => action.ordinal), actions.map((action) => action.seq),
            actions.map((action) => action.seat), actions.map((action) => JSON.stringify(action.input)), actions.map((action) => action.at)],
        );
      }
    });
  }

  async purge(now: number, openCodes: Iterable<string> = []): Promise<string[]> {
    const { rows } = await this.db.query<{ code: string }>(
      "delete from rooms where purge_at <= $1 and code <> all($2::text[]) returning code",
      [new Date(now), [...openCodes, ...this.pending.keys()]],
    );
    for (const { code } of rows) {
      if (this.pending.has(code)) continue;
      this.codes.delete(code);
      this.cursors.delete(code);
    }
    return rows.map(({ code }) => code);
  }
}

// Erros do Postgres podem incluir valores das linhas. Só o SQLSTATE entra no log.
function sqlCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Z0-9]{5}$/.test(code) ? code : undefined;
}
