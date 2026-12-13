import { afterEach, describe, expect, it } from "vitest";
import { botChoose, currentContentVersion, viewFor } from "../../rules/index.js";
import { nextDeadline } from "../../rules/online/index.js";
import type { ClockOption } from "../../rules/online/index.js";
import type { Room } from "../../rules/online/index.js";
import { hashToken } from "../src/crypto.js";
import { createDb } from "../src/db.js";
import { testDatabaseUrl } from "./helpers.js";
import { LiveClient, msg, startLive } from "./live-helpers.js";
import type { LiveHarness } from "./live-helpers.js";

const SEED = 3_141_592_653;
const DAY = 24 * 60 * 60_000;
const ENV = { LIVE_TEST_SEED: String(SEED) };
let now: number;
let h: LiveHarness | undefined;

afterEach(async () => {
  await h?.close();
  h = undefined;
});

async function boot(resetDb = true) {
  if (resetDb) now = Date.now();
  h = await startLive(ENV, { now: () => now }, resetDb);
  return h;
}

async function stop() {
  await h!.close();
  h = undefined;
}

function client(index: number, previous?: LiveClient) {
  const guest = new LiveClient(h!, `203.0.113.${index}`);
  for (const [code, cookie] of previous?.cookies ?? []) guest.cookies.set(code, cookie);
  return guest;
}

async function startMatch(clock: ClockOption = "off") {
  const clients = [client(1), client(2)];
  const code = await clients[0].create("Ana");
  expect((await clients[1].join(code, "Beto")).status).toBe(200);
  for (const guest of clients) {
    expect(await guest.connect(code)).toBe(101);
    await guest.next("lobby");
  }
  clients[0].send(msg({ type: "options", clock }));
  clients[0].send(msg({ type: "start" }));
  await clients[0].next("game");
  return { code, clients };
}

async function checkpoint(code: string): Promise<Room> {
  const { rows } = await h!.db.query<{ checkpoint: Room }>("select checkpoint from rooms where code = $1", [code]);
  return rows[0].checkpoint;
}

describe("persistência do online", () => {
  it.each([true, false])("restaura o relógio rápido e desconta a indisponibilidade (ready: %s)", async (ready) => {
    await boot();
    const { code, clients } = await startMatch("fast");
    const lobbyHost = client(3);
    const lobbyCode = await lobbyHost.create("Lia");
    await lobbyHost.connect(lobbyCode);
    await lobbyHost.next("lobby");
    lobbyHost.send(msg({ type: "options", clock: "fast" }));
    await lobbyHost.next("lobby", 0, undefined, (message) => message.lobby.clock === "fast");
    const game = h!.hub!.peek(code)!.game!;
    const active = h!.hub!.peek(code)!.members.findIndex((member) => member.seat === game.turn);
    const watcher = 1 - active;

    now += 5_000;
    if (ready) {
      clients[active].send(msg({ type: "ready" }));
      await clients[watcher].next("game", 0, undefined, (message) => message.clock?.running === true);
      now += 25_000;
    }
    await stop();
    now += 5 * 60_000;
    await boot(false);

    const spectator = client(watcher + 1, clients[watcher]);
    await spectator.connect(code);
    const welcome = await spectator.next("game");
    expect(welcome.view.turn).toBe(game.turn);
    expect(welcome.clock).toEqual({ player: game.turn, limitMs: 90_000, remainingMs: ready ? 65_000 : 90_000, running: ready });
    expect(h!.hub!.peek(code)!.clock).toBe("fast");

    if (!ready) {
      expect(nextDeadline(h!.hub!.peek(code)!, now)).toBe(now + 15_000);
      now += 15_000;
      h!.hub!.tick(code);
      const started = await spectator.next("game", 0, undefined, (message) => message.clock?.running === true);
      expect(started.clock?.remainingMs).toBe(90_000);
    }

    // O relógio vence primeiro se já estava rodando. Com a carência, o prazo de queda chega primeiro.
    const remaining = ready ? 65_000 : 75_000;
    expect(nextDeadline(h!.hub!.peek(code)!, now)).toBe(now + remaining);
    now += remaining - 1;
    h!.hub!.tick(code);
    expect(h!.hub!.peek(code)!.game!.turn).toBe(game.turn);
    now += 1;
    h!.hub!.tick(code);
    expect((await spectator.next("game", 0, undefined, (message) => message.view.turn !== game.turn)).autoTurns)
      .toContainEqual({ player: game.turn, week: game.week });

    const host = client(3, lobbyHost);
    await host.connect(lobbyCode);
    expect((await host.next("lobby")).lobby.clock).toBe("fast");
  });

  it("preserva o tempo restante de uma queda anterior ao reinício com o relógio desligado", async () => {
    await boot();
    const { code, clients } = await startMatch();
    const room = h!.hub!.peek(code)!;
    const active = room.members.findIndex((member) => member.seat === room.game!.turn);
    const watcher = 1 - active;
    clients[active].socket!.terminate();
    await clients[watcher].next("game", 0, undefined, (message) => message.seats[room.game!.turn].connected === false);
    now += 70_000;
    await stop();
    now += 5 * 60_000;
    await boot(false);
    const spectator = client(watcher + 1, clients[watcher]);
    await spectator.connect(code);
    expect((await spectator.next("game")).clock).toMatchObject({ remainingMs: null, running: false });
    expect(nextDeadline(h!.hub!.peek(code)!, now)).toBe(now + 20_000);
    now += 20_000;
    h!.hub!.tick(code);
    await spectator.next("game", 0, undefined, (message) => message.view.turn !== room.game!.turn);
  });

  it.each([true, false])("retoma checkpoints sem relógio da vez e preserva uma opção explícita (opção ausente: %s)", async (missingOption) => {
    await boot();
    const { code, clients } = await startMatch();
    const before = h!.hub!.peek(code)!;
    const active = before.members.findIndex((member) => member.seat === before.game!.turn);
    await stop();
    const db = createDb(testDatabaseUrl);
    try {
      await db.query("update rooms set checkpoint = (checkpoint::jsonb - $2::text[])::json where code = $1", [
        code, missingOption ? ["turnClock", "clock"] : ["turnClock"],
      ]);
    } finally {
      await db.end();
    }
    now += 5 * 60_000;
    await boot(false);
    const player = client(active + 1, clients[active]);
    await player.connect(code);
    const welcome = await player.next("game");
    expect(welcome.view.turn).toBe(before.game!.turn);
    expect(welcome.clock).toMatchObject({ remainingMs: missingOption ? 180_000 : null, running: false });
    expect((await checkpoint(code)).clock).toBe(missingOption ? "normal" : "off");
    if (missingOption) {
      player.send(msg({ type: "ready" }));
      await player.next("game", 0, undefined, (message) => message.clock?.running === true);
      expect(nextDeadline(h!.hub!.peek(code)!, now)).toBe(now + 180_000);
    }
    await stop();
    await boot(false);
    expect(h!.hub!.peek(code)!.game).toEqual(before.game);
  });

  it("grava ações, retoma a mesma vez e preserva a idempotência e os cookies", async () => {
    await boot();
    const { code, clients } = await startMatch();
    const host = clients[0];
    const lobbyCode = await host.create("Lia");
    expect((await clients[1].join(lobbyCode, "Rui")).status).toBe(200);

    const room = h!.hub!.peek(code)!;
    const active = room.members.findIndex((member) => member.seat === room.game!.turn);
    const action = botChoose(room.game!, "bot_grana").action;
    const act = msg({ type: "act", id: "antes-do-reinicio", action });
    clients[active].send(act);
    const ack = await clients[active].next("accepted");
    const saved = await checkpoint(code);
    expect(saved.seq).toBeGreaterThan(room.seq);
    expect(saved.seq).toBe(ack.seq);
    const actions = await h!.db.query<{ input: { text?: string }; seq: number }>(
      "select input, seq from room_actions where room_code = $1 order by ordinal", [code],
    );
    expect(actions.rows.filter(({ input }) => input.text && JSON.parse(input.text).id === ack.id)).toEqual([
      { input: expect.objectContaining({ type: "message", text: JSON.stringify(act) }), seq: ack.seq },
    ]);

    const credentials = await h!.db.query<{ token_hash: string; member_id: string }>(
      "select token_hash, member_id from room_seats where room_code = $1", [code],
    );
    const dbText = JSON.stringify([credentials.rows, actions.rows, saved]);
    const secretFields = [
      "rngState", "replay_base", "checkpoint", "token_hash", ...credentials.rows.flatMap((row) => [row.member_id, row.token_hash]),
    ];
    for (const guest of clients) {
      const token = guest.cookies.get(code)!.split("=")[1];
      expect(dbText).not.toContain(token);
      expect(dbText).not.toContain(guest.ip);
      expect(credentials.rows.some(({ token_hash }) => token_hash === hashToken(h!.config.sessionSecret, `lr_seat:${code}:${token}`))).toBe(true);
      secretFields.push(token);
    }

    await stop();
    for (const guest of clients) {
      await guest.next("restarting");
      expect(await guest.waitClose()).toEqual({ code: 1012, reason: "restart" });
    }
    await boot(false);
    const restored = h!.hub!.peek(code)!;
    expect(restored).toMatchObject({ seq: saved.seq, game: saved.game, log: saved.log, host: saved.host });
    expect(restored.members.every((member) => !member.connected)).toBe(true);

    const resumed = clients.map((guest, index) => client(index + 1, guest));
    for (const [index, guest] of resumed.entries()) {
      expect((await guest.http("GET", `/api/rooms/${code}`)).json.member).toBe(true);
      expect(await guest.connect(code)).toBe(101);
      const welcome = await guest.next("game");
      const seat = saved.members[index].seat!;
      expect(welcome).toMatchObject({ reason: "welcome", seq: ack.seq, you: seat, view: viewFor(saved.game!, seat) });
      const frames = guest.raw.join("\n");
      for (const field of secretFields) expect(frames).not.toContain(field);
      expect(frames).not.toContain(String(SEED));
    }
    resumed[active].send(act);
    expect(await resumed[active].next("accepted")).toEqual(ack);
    expect((await checkpoint(code)).seq).toBe(saved.seq);

    const next = resumed[saved.members.findIndex((member) => member.seat === saved.game!.turn)];
    next.send(msg({ type: "act", id: "depois-do-reinicio", action: botChoose(saved.game!, "bot_grana").action }));
    await next.next("accepted", 0, undefined, (message) => message.id === "depois-do-reinicio");
    expect((await checkpoint(code)).seq).toBe(saved.seq + 1);

    expect(await resumed[1].connect(lobbyCode)).toBe(101);
    expect((await resumed[1].next("lobby")).lobby).toMatchObject({
      you: 1, host: 0, members: [{ name: "Lia", connected: false }, { name: "Rui", connected: true }],
    });
  });

  it("apaga salas encerradas ou inativas há 24 h e seus lugares e ações", async () => {
    await boot();
    const ana = client(1);
    const closed = await ana.create("Ana");
    await ana.connect(closed);
    await ana.next("lobby");
    ana.send(msg({ type: "leave" }));
    await ana.waitClose();
    const idle = await ana.create("Lia");
    await stop();

    now += DAY - 1;
    await boot(false);
    expect((await h!.db.query("select code from rooms")).rows).toHaveLength(2);
    // A sala inativa ainda estava no banco, mas já tinha vencido quando a API voltou.
    expect(h!.hub!.peek(idle)).toBeNull();
    const later = await client(2).create("Rui");
    now += 1;
    await h!.hub!.sweep();
    expect((await h!.db.query("select code from rooms")).rows).toEqual([{ code: later }]);
    await stop();

    now += DAY;
    await boot(false);
    for (const table of ["rooms", "room_seats", "room_actions"]) {
      expect((await h!.db.query(`select * from ${table}`)).rows).toHaveLength(0);
    }
  });

  it("uma falha na transação mantém a partida viva e o log pendente volta a ser gravado", async () => {
    await boot();
    const { code, clients } = await startMatch();
    const room = h!.hub!.peek(code)!;
    const active = clients[room.members.findIndex((member) => member.seat === room.game!.turn)];
    await h!.db.query("alter table room_actions add constraint reject_write check (false) not valid");
    const act = msg({ type: "act", id: "sem-banco", action: botChoose(room.game!, "bot_grana").action });
    active.send(act);
    const ack = await active.next("accepted");
    expect(ack.seq).toBeGreaterThan(room.seq);
    expect(active.closed).toBeNull();
    expect((await checkpoint(code)).seq).toBe(room.seq);
    expect(h!.logs.join("")).toContain("falha ao gravar sala");
    expect(h!.logs.join("")).not.toContain("sem-banco");
    await h!.db.query("alter table room_actions drop constraint reject_write");
    await h!.hub!.sweep();
    expect((await checkpoint(code)).seq).toBe(ack.seq);
    await stop();
    await boot(false);
    expect(h!.hub!.peek(code)!.seq).toBe(ack.seq);
  });

  it("usa memória quando o banco de salas está indisponível no boot", async () => {
    await boot();
    await h!.db.query("drop table rooms cascade");
    await stop();
    await boot(false);
    const ana = client(1);
    const code = await ana.create("Ana");
    expect(await ana.connect(code)).toBe(101);
    expect((await ana.next("lobby")).lobby.code).toBe(code);
    expect(h!.logs.join("")).toContain("falha ao carregar salas do banco");
  });

  it.each([true, false])("adapta o conteúdo antigo ou informa que a sala fechou (compatível: %s)", async (compatible) => {
    await boot();
    const { code, clients } = await startMatch();
    await stop();

    const db = createDb(testDatabaseUrl);
    const bank = 2837;
    const rngState = 4_024_816_001;
    try {
      const { rows: [{ checkpoint: room }] } = await db.query<{ checkpoint: Room }>("select checkpoint from rooms where code = $1", [code]);
      const old = { ...room.contentVersion, events: 0 };
      const privateSeat = room.members[0].seat!;
      const players = room.game!.players.map((player, seat) => seat === privateSeat
        ? { ...player, bank, placeId: compatible ? player.placeId : "local_removido_sem_substituto" }
        : player);
      const older = { ...room, contentVersion: old, game: { ...room.game!, contentVersion: old, players, rngState } };
      await db.query("update rooms set checkpoint = $2 where code = $1", [code, JSON.stringify(older)]);
    } finally {
      await db.end();
    }

    await boot(false);
    const resumed = client(2, clients[1]);
    expect(await resumed.connect(code)).toBe(101);
    if (!compatible) {
      expect(await resumed.next("closed")).toMatchObject({ reason: "content" });
      expect((await resumed.waitClose()).code).toBe(1000);
      expect(h!.hub!.openRooms).toBe(0);
      return;
    }
    const welcome = await resumed.next("game");
    expect(h!.hub!.peek(code)!.contentVersion).toEqual(currentContentVersion());
    expect(welcome.view.player.bank).not.toBe(bank);
    const frames = resumed.raw.join("\n");
    expect(frames).not.toContain(`"bank":${bank}`);
    expect(frames).not.toContain("rngState");
    expect(frames).not.toContain(String(rngState));
    const owner = client(1, clients[0]);
    expect(await owner.connect(code)).toBe(101);
    expect((await owner.next("game")).view.player.bank).toBe(bank);
    await stop();
    await boot(false);
    expect(h!.hub!.peek(code)!.game!.rngState).toBe(rngState);
  });
});
