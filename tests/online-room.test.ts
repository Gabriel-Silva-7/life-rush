import { describe, expect, it } from "vitest";
import names from "../content/names.json";
import online from "../content/online.json";
import { acceptHandoff, ackSummary, act, autoProfile, runBots, setupSession, startSession, viewFor } from "../rules";
import type { Session } from "../rules";
import { autoSeats, canOpenRoom, clockLimitMs, isRoomCode, nextDeadline, onlineConfig, PROTOCOL_VERSION, roomCodeFrom, roomInfo, roomReduce, seatOrder } from "../rules/online";
import type { Room, ServerMessage } from "../rules/online";
import { bigSeed, checkOutbox, inboxOf, lobbyWith, memberId, send, simulate } from "./online-harness";

// Online ao vivo: o núcleo puro da sala, sem rede.

const SEC = 1000;
const msg = (member: string, body: Record<string, unknown>) => ({ type: "message" as const, member, text: send({ v: PROTOCOL_VERSION, ...body }) });
const lastTo = (outbox: readonly { to: string; message: ServerMessage }[], member: string) => [...outbox].reverse().find((entry) => entry.to === member)?.message;

describe("números da sala vêm de content/online.json", () => {
  it("90 s, 3 min (e 90 s / sem relógio), 10 salas, 4 h, 10 min sem humano", () => {
    expect(onlineConfig.autoAfterMs).toBe(online.autoAfterSeconds * SEC);
    expect(online.autoAfterSeconds).toBe(90);
    expect(clockLimitMs("normal")).toBe(180 * SEC);
    expect(clockLimitMs("fast")).toBe(90 * SEC);
    expect(clockLimitMs("off")).toBeNull();
    expect(onlineConfig.defaultClock).toBe("normal");
    expect(onlineConfig.maxRooms).toBe(10);
    expect(canOpenRoom(9)).toBe(true);
    expect(canOpenRoom(10)).toBe(false);
    expect(onlineConfig.roomLifetimeMs).toBe(4 * 3600 * SEC);
    expect(onlineConfig.noHumanCloseMs).toBe(10 * 60 * SEC);
    expect(onlineConfig.minHumans).toBe(2);
  });

  it("código de 6 símbolos do alfabeto sem ambíguos", () => {
    const code = roomCodeFrom([0, 1, 2, 30, 31, -1]);
    expect(code).toBe("234Z2Z");
    expect(isRoomCode(code)).toBe(true);
    expect(isRoomCode("K7P2Q0")).toBe(false);
    expect(isRoomCode("K7P2Q")).toBe(false);
  });
});

describe("saguão", () => {
  it("criar, entrar com nome, nomes repetidos e vagas", () => {
    let room = roomReduce(null, { type: "create", member: "a", name: "  Ana \u0007 ", code: "K7P2QX", seed: 5 }, 0).room!;
    expect(room.members.map((member) => member.name)).toEqual(["Ana"]);
    expect(room.host).toBe("a");
    expect(roomReduce(null, { type: "create", member: "a", name: "   ", code: "K7P2QX", seed: 5 }, 0).refusal).toBe("empty_name");
    expect(roomReduce(room, { type: "join", member: "b", name: "ANA" }, 0).refusal).toBe("duplicate_name");
    expect(roomReduce(room, { type: "join", member: "b", name: "x".repeat(17) }, 0).refusal).toBe("name_too_long");
    for (const [id, name] of [["b", "Beto"], ["c", "Caio"], ["d", "Duda"]]) room = roomReduce(room, { type: "join", member: id, name }, 0).room!;
    expect(roomReduce(room, { type: "join", member: "e", name: "Eva" }, 0).refusal).toBe("room_full");
    expect(roomInfo(room)).toEqual({ code: "K7P2QX", phase: "lobby", host: "Ana", humans: 4, maxHumans: 4 });
  });

  it("todos conectados veem o saguão; só o anfitrião escolhe o relógio, tira alguém e começa", () => {
    let { room } = lobbyWith(3, 11);
    const host = memberId(0);
    const guest = memberId(1);
    expect(roomReduce(room, msg(guest, { type: "options", clock: "fast" }), 0).outbox).toEqual([{ to: guest, message: { v: PROTOCOL_VERSION, type: "error", code: "not_host" } }]);
    expect(roomReduce(room, msg(guest, { type: "start" }), 0).room).toBe(room);
    let result = roomReduce(room, msg(host, { type: "options", clock: "fast" }), 0);
    room = result.room!;
    expect(room.clock).toBe("fast");
    expect(result.outbox.map((entry) => entry.to).sort()).toEqual([memberId(0), memberId(1), memberId(2)]);
    expect(roomReduce(room, msg(host, { type: "kick", member: 0 }), 0).outbox[0].message).toMatchObject({ type: "error", code: "bad_target" });
    result = roomReduce(room, msg(host, { type: "kick", member: 2 }), 0);
    room = result.room!;
    expect(room.members.map((member) => member.id)).toEqual([memberId(0), memberId(1)]);
    expect(result.outbox[0]).toEqual({ to: memberId(2), message: { v: PROTOCOL_VERSION, type: "kicked" } });
    const lobby = lastTo(result.outbox, guest);
    expect(lobby).toMatchObject({ type: "lobby", lobby: { you: 1, host: 0, clock: "fast", members: [{ name: "Ana", connected: true }, { name: "Beto", connected: true }] } });
    // Quem foi tirado pode entrar de novo enquanto a sala está no saguão.
    expect(roomReduce(room, { type: "join", member: memberId(2), name: "Caio" }, 0).refusal).toBeUndefined();
  });

  it("mínimo de 2 humanos para começar", () => {
    const { room } = lobbyWith(1, 3);
    expect(roomReduce(room, msg(memberId(0), { type: "start" }), 0).outbox[0].message).toMatchObject({ type: "error", code: "not_enough_humans" });
  });

  it("o anfitrião que cai no saguão passa o papel ao próximo humano conectado depois de 60 s; o que sai passa na hora", () => {
    let { room } = lobbyWith(3, 4);
    room = roomReduce(room, { type: "disconnect", member: memberId(0) }, 1000).room!;
    expect(roomReduce(room, { type: "tick" }, 1000 + 59 * SEC).room!.host).toBe(memberId(0));
    const moved = roomReduce(room, { type: "tick" }, 1000 + 60 * SEC);
    expect(moved.room!.host).toBe(memberId(1));
    expect(lastTo(moved.outbox, memberId(2))).toMatchObject({ type: "lobby", lobby: { host: 1 } });
    // Volta como jogador comum.
    expect(roomReduce(moved.room, { type: "connect", member: memberId(0) }, 2000 + 60 * SEC).room!.host).toBe(memberId(1));
    const left = roomReduce(lobbyWith(2, 4).room, msg(memberId(0), { type: "leave" }), 0).room!;
    expect(left.host).toBe(memberId(1));
    expect(left.members).toHaveLength(1);
    expect(roomReduce(left, msg(memberId(1), { type: "leave" }), 0).room!.phase).toBe("closed");
  });

  it("o saguão vence em 30 min; ninguém entra depois do começo", () => {
    const { room } = lobbyWith(2, 4);
    expect(roomReduce(room, { type: "tick" }, 30 * 60 * SEC).room!.phase).toBe("closed");
    const started = roomReduce(room, msg(memberId(0), { type: "start" }), 0).room!;
    expect(roomReduce(started, { type: "join", member: "novo", name: "Zé" }, 0).refusal).toBe("wrong_phase");
  });
});

describe("começar", () => {
  it("vagas viram bots com nome de content/names.json, lugares sorteados pela semente, mesma semente = mesma mesa", () => {
    for (const humans of [2, 3, 4]) {
      const seed = bigSeed(humans * 7);
      const { room } = lobbyWith(humans, seed);
      const result = roomReduce(room, msg(memberId(0), { type: "start" }), 0);
      const started = result.room!;
      checkOutbox(started, result.outbox);
      const seats = started.seats!;
      expect(seats).toHaveLength(4);
      expect(seats.filter((seat) => seat.kind === "human")).toHaveLength(humans);
      for (const seat of seats.filter((candidate) => candidate.kind === "bot")) expect(names.names).toContain(seat.name);
      expect(new Set(seats.map((seat) => seat.profile).filter(Boolean)).size).toBe(4 - humans);
      // Cada humano está no lugar sorteado, com o próprio nome.
      for (const member of started.members) expect(seats[member.seat!].name).toBe(member.name);
      const order = seatOrder(4, seed);
      expect(started.members.map((member) => member.seat)).toEqual(started.members.map((_, index) => order.indexOf(index)));
      expect(roomReduce(room, msg(memberId(0), { type: "start" }), 0).room).toEqual(started);
      // Cada humano conectado recebe a tela inicial; os bots que abrem a semana já jogaram.
      for (const member of started.members) expect(lastTo(result.outbox, member.id)).toMatchObject({ type: "game", reason: "start", you: member.seat });
      expect(started.game!.players[started.game!.turn].kind).toBe("human");
    }
    const tables = new Set([1, 2, 3, 4, 5, 6].map((seed) => JSON.stringify(seatOrder(4, bigSeed(seed)))));
    expect(tables.size).toBeGreaterThan(1);
  });
});

/** Sala começada com `humans` humanos (todos conectados) e o relógio dado. */
function started(humans: number, seed: number, clock: "normal" | "fast" | "off" = "normal"): Room {
  let { room } = lobbyWith(humans, bigSeed(seed));
  room = roomReduce(room, msg(memberId(0), { type: "options", clock }), 0).room!;
  return roomReduce(room, msg(memberId(0), { type: "start" }), 0).room!;
}

const activeMember = (room: Room) => room.members.find((member) => member.seat === room.game!.turn)!;

describe("vez, automático e relógio", () => {
  it("quem caiu na vez: depois de 90 s o bot_zen joga pelo runBots do L0 (o mesmo estado que runBots daria)", () => {
    let room = started(2, 21, "off");
    const active = activeMember(room);
    room = roomReduce(room, { type: "disconnect", member: active.id }, 5 * SEC).room!;
    expect(roomReduce(room, { type: "tick" }, 94 * SEC).room).toBe(room);
    expect(autoSeats(room, 95 * SEC)).toEqual([active.seat]);
    const before = room.game!;
    const result = roomReduce(room, { type: "tick" }, 95 * SEC);
    const expected = runBots(before, [active.seat!], autoProfile).state;
    expect(result.room!.game).toEqual(expected);
    expect(result.room!.game!.turn).not.toBe(active.seat);
    const other = room.members.find((member) => member.id !== active.id)!;
    expect(lastTo(result.outbox, other.id)).toMatchObject({ type: "game", seats: expect.arrayContaining([expect.objectContaining({ name: active.name, auto: true, connected: false })]) });
    // Volta: deixa de estar no automático e recebe a tela atual, a vez em andamento e o "desde a sua última vez".
    const back = roomReduce(result.room, { type: "connect", member: active.id }, 100 * SEC);
    expect(autoSeats(back.room!, 100 * SEC)).toEqual([]);
    expect(back.outbox[0]).toMatchObject({ to: active.id, message: { type: "game", reason: "welcome", you: active.seat } });
  });

  it("ninguém conectado: a partida espera e fecha depois de 10 min", () => {
    let room = started(2, 22, "fast");
    for (const member of room.members) room = roomReduce(room, { type: "disconnect", member: member.id }, SEC).room!;
    const game = room.game;
    expect(roomReduce(room, { type: "tick" }, 9 * 60 * SEC).room!.game).toBe(game);
    expect(roomReduce(room, { type: "tick" }, SEC + 10 * 60 * SEC).room!.phase).toBe("closed");
    expect(nextDeadline(room, 2 * SEC)).toBe(SEC + 10 * 60 * SEC);
  });

  it("relógio: começa no ready (ou depois de 20 s); ao acabar, o bot termina a vez", () => {
    let room = started(2, 23, "fast");
    const active = activeMember(room);
    room = roomReduce(room, msg(active.id, { type: "ready" }), 10 * SEC).room!;
    const deadline = 10 * SEC + 90 * SEC;
    expect(nextDeadline(room, 11 * SEC)).toBe(deadline);
    const waiting = roomReduce(room, { type: "tick" }, deadline - 1);
    expect(waiting.room).toBe(room);
    const result = roomReduce(room, { type: "tick" }, deadline);
    const game = result.room!.game!;
    expect(game.turn).not.toBe(active.seat);
    // Só aquela vez: o lugar não fica no automático.
    expect(autoSeats(result.room!, deadline)).toEqual([]);
    expect(lastTo(result.outbox, active.id)).toMatchObject({ type: "game", clock: { player: game.turn, limitMs: 90 * SEC, running: false } });
    const next = result.room!;
    expect(nextDeadline(next, deadline + 1)).toBe(deadline + 20 * SEC);
    const grace = roomReduce(next, { type: "tick" }, deadline + 20 * SEC);
    for (const member of next.members) {
      expect(lastTo(grace.outbox, member.id)).toMatchObject({ type: "game", clock: { player: game.turn, remainingMs: 90 * SEC, running: true } });
    }
    expect(nextDeadline(grace.room!, deadline + 20 * SEC)).toBe(deadline + 110 * SEC);
    const lateReady = roomReduce(grace.room!, msg(activeMember(next).id, { type: "ready" }), deadline + 25 * SEC);
    expect(lastTo(lateReady.outbox, active.id)).toMatchObject({ type: "game", clock: { remainingMs: 85 * SEC } });
    const back = roomReduce(lateReady.room!, { type: "tick" }, deadline + 110 * SEC).room!;
    expect(back.game!.turn).toBe(active.seat);
    expect(autoSeats(back, deadline + 110 * SEC)).toEqual([]);
    expect(roomReduce(back, msg(active.id, { type: "ready" }), deadline + 111 * SEC).room!.turnClock?.readyAt).toBe(deadline + 111 * SEC);
  });

  it("o bot decide o evento e a Multa-surpresa pendentes ao acabar o tempo", () => {
    let room = started(4, 23, "fast");
    const active = activeMember(room);
    const game = room.game!;
    room = {
      ...room,
      game: {
        ...game,
        players: game.players.map((player, index) => index === active.seat
          ? { ...player, pendingEvent: "assalto", prank: { ...player.prank, fineDue: true } }
          : player),
      },
    };
    room = roomReduce(room, msg(active.id, { type: "ready" }), SEC).room!;
    const before = roomReduce(room, { type: "tick" }, 91 * SEC - 1);
    expect(before.room).toBe(room);
    const after = roomReduce(room, msg(active.id, { type: "act", id: "atrasada", action: { type: "EndWeek" } }), 91 * SEC);
    expect(after.room!.game!.turn).not.toBe(active.seat);
    expect(lastTo(after.outbox, active.id)).toMatchObject({ type: "rejected", id: "atrasada", reason: "not_your_turn" });
    const recorded = inboxOf(after.outbox, active.id).find((message) => message.type === "steps" && message.auto);
    expect(recorded).toMatchObject({ type: "steps", auto: true, done: true });
    if (recorded?.type !== "steps") throw new Error("Faltam os passos da vez");
    expect(recorded.steps).toContainEqual(expect.objectContaining({ kind: "event", event: expect.objectContaining({ type: "EventChosen" }) }));
    expect(after.room!.game!.players[active.seat!].prank.fineDue).toBe(false);
  });

  it.each([
    ["normal", 0, 5, 95],
    ["fast", 0, 5, 90],
    ["fast", null, 5, 95],
  ] as const)("relógio %s com ready em %s e queda em %s: vence o primeiro prazo", (option, ready, drop, end) => {
    let room = started(4, 23, option);
    const active = activeMember(room);
    if (ready !== null) room = roomReduce(room, msg(active.id, { type: "ready" }), ready * SEC).room!;
    room = roomReduce(room, { type: "disconnect", member: active.id }, drop * SEC).room!;
    if (ready === null) room = roomReduce(room, { type: "tick" }, 20 * SEC).room!;
    expect(nextDeadline(room, drop * SEC)).toBe(end * SEC);
    expect(roomReduce(room, { type: "tick" }, end * SEC - 1).room).toBe(room);
    expect(roomReduce(room, { type: "tick" }, end * SEC).room!.game!.turn).not.toBe(active.seat);
    const reconnected = roomReduce(room, { type: "connect", member: active.id }, end * SEC);
    expect(reconnected.room!.game!.turn).not.toBe(active.seat);
    expect(lastTo(reconnected.outbox, active.id)).toMatchObject({ type: "game", reason: "welcome" });
  });

  it("sem relógio, só a espera de queda vale", () => {
    const room = started(2, 24, "off");
    expect(nextDeadline(room, 0)).toBe(onlineConfig.roomLifetimeMs);
    expect(roomReduce(room, msg(memberId(0), { type: "options", clock: "fast" }), SEC).outbox[0].message).toMatchObject({ type: "error", code: "wrong_phase" });
    expect(roomReduce(room, { type: "tick" }, 3 * 3600 * SEC).room).toBe(room);
    expect(roomReduce(room, { type: "tick" }, 4 * 3600 * SEC).room!.phase).toBe("closed");
  });

  it("sair da partida: o lugar fica no automático de vez e o placar mantém o nome", () => {
    let room = started(3, 25, "off");
    const active = activeMember(room);
    room = roomReduce(room, msg(active.id, { type: "leave" }), SEC).room!;
    expect(room.game!.turn).not.toBe(active.seat);
    expect(autoSeats(room, SEC)).toContain(active.seat);
    expect(roomReduce(room, msg(active.id, { type: "act", id: "z", action: { type: "EndWeek" } }), 2 * SEC).outbox[0].message).toMatchObject({ type: "rejected", reason: "left" });
  });

  it("ações: by vem do lugar, recusas só para quem mandou, id repetido não aplica de novo", () => {
    let room = started(2, 26, "off");
    const active = activeMember(room);
    const other = room.members.find((member) => member.id !== active.id)!;
    const out = roomReduce(room, msg(other.id, { type: "act", id: "1", action: { type: "EndWeek", by: active.seat } }), SEC);
    expect(out.room!.game).toBe(room.game);
    expect(out.outbox).toEqual([{ to: other.id, message: { v: PROTOCOL_VERSION, type: "rejected", id: "1", reason: "not_your_turn" } }]);
    const bad = roomReduce(room, msg(active.id, { type: "act", id: "2", action: { type: "Walk", to: "lugar_que_nao_existe" } }), SEC);
    expect(bad.outbox).toHaveLength(1);
    expect(bad.outbox[0].message).toMatchObject({ type: "rejected", id: "2" });
    const { pendingEvent } = room.game!.players[active.seat!];
    const action = pendingEvent ? { type: "ChooseEvent", eventId: pendingEvent, optionIndex: 0 } : { type: "EndWeek" };
    const done = roomReduce(room, msg(active.id, { type: "act", id: "3", action }), SEC);
    expect(done.outbox[0]).toEqual({ to: active.id, message: { v: PROTOCOL_VERSION, type: "accepted", id: "3", seq: room.seq + 1 } });
    room = done.room!;
    const again = roomReduce(room, msg(active.id, { type: "act", id: "3", action }), 2 * SEC);
    expect(again.room).toBe(room);
    expect(again.outbox).toEqual([done.outbox[0]]);
  });

  it("versão: hello com outro conteúdo ou mensagem de outra versão do protocolo recebe outdated", () => {
    const room = started(2, 27);
    const member = memberId(1);
    const hello = (contentVersion: unknown) => roomReduce(room, msg(member, { type: "hello", contentVersion }), 0);
    expect(hello(room.contentVersion).outbox).toEqual([]);
    expect(hello({ ...room.contentVersion, balance: room.contentVersion.balance + 1 }).outbox[0].message.type).toBe("outdated");
    expect(roomReduce(room, { type: "message", member, text: send({ v: PROTOCOL_VERSION + 1, type: "ready" }) }, 0).outbox[0].message.type).toBe("outdated");
  });
});

describe("simulação de 4 clientes com partidas completas", () => {
  const faults = { drop: 40, outOfTurn: 30, duplicate: 100, malformed: 20, stall: 4, leave: 10 };

  it.each([
    [2, 1, "fast"],
    [3, 2, "normal"],
    [4, 3, "off"],
    [4, 4, "fast"],
    [2, 5, "off"],
    [3, 6, "fast"],
  ] as const)("%i humanos (semente %i, relógio %s): a partida termina, sem mensagem fora do lugar", (humans, seed, clock) => {
    const result = simulate({ seed, humans, clock, faults });
    const room = result.room;
    expect(room.phase).toBe("ended");
    expect(room.game!.result).not.toBeNull();
    for (const member of room.members) {
      const inbox = inboxOf(result.sent, member.id);
      const last = [...inbox].reverse().find((message) => message.type === "game");
      expect(last).toMatchObject({ type: "game", you: member.seat });
      if (last?.type === "game") expect(last.view).toEqual(viewFor(room.game!, member.seat!));
    }
    // As falhas aconteceram de fato.
    expect(result.counts.duplicate ?? 0).toBeGreaterThan(0);
    expect(result.counts.outOfTurn ?? 0).toBeGreaterThan(0);
    expect(result.counts.malformed ?? 0).toBeGreaterThan(0);
    if (humans === 4 && clock === "fast") expect(result.counts.timeout ?? 0).toBeGreaterThan(0);
    // Fim: o resultado fica 1 h e a sala fecha.
    const closed = roomReduce(room, { type: "tick" }, room.endedAt! + 60 * 60 * SEC);
    expect(closed.room!.phase).toBe("closed");
  }, 120_000);

  it("mesma semente e mesmas entradas dão as mesmas saídas", () => {
    const one = simulate({ seed: 9, humans: 3, clock: "fast", faults });
    const two = simulate({ seed: 9, humans: 3, clock: "fast", faults });
    expect(JSON.stringify(two.sent)).toBe(JSON.stringify(one.sent));
    expect(two.room).toEqual(one.room);
  }, 120_000);

  it("equivalência com o hot-seat: as mesmas ações dão o mesmo GameState final", () => {
    for (const [humans, seed] of [[2, 31], [4, 32]] as const) {
      const sim = simulate({ seed, humans, clock: "off", faults: { duplicate: 100, outOfTurn: 30, malformed: 20 } });
      expect(sim.room.phase).toBe("ended");
      let session: Session = startSession(setupSession(sim.room.seats!, sim.room.seed), sim.room.seed).session;
      for (const { seat, action } of sim.applied) {
        for (let guard = 0; guard < 4 && session.phase !== "playing"; guard++) session = (session.phase === "summary" ? ackSummary(session) : acceptHandoff(session)).session;
        session = act(session, { ...action, by: seat }).session;
      }
      expect(session.game).toEqual(sim.room.game);
    }
  }, 120_000);
});

describe("“Jogar de novo” (depois do fim)", () => {
  it("o anfitrião volta a sala ao saguão com quem continua conectado e uma semente nova; o saguão vence a partir daí", () => {
    const { room: ended } = simulate({ seed: 5, humans: 3, clock: "off" });
    expect(ended.phase).toBe("ended");
    const host = memberId(0);
    const guest = memberId(1);
    const gone = memberId(2);
    const now = ended.endedAt! + 5 * SEC;
    // Quem caiu fica de fora; quem não é anfitrião não pode; durante a partida também não.
    let room = roomReduce(ended, { type: "disconnect", member: gone }, now).room!;
    expect(lastTo(roomReduce(room, msg(guest, { type: "again" }), now).outbox, guest)).toEqual({ v: PROTOCOL_VERSION, type: "error", code: "not_host" });
    // O transporte manda a semente; o núcleo nunca a repassa.
    const result = roomReduce(room, { ...msg(host, { type: "again" }), seed: 1_234_567 }, now);
    room = result.room!;
    checkOutbox(room, result.outbox);
    expect(room.phase).toBe("lobby");
    expect(room.seed).toBe(1_234_567);
    expect(room.members.map((member) => member.id)).toEqual([host, guest]);
    expect(room.members.every((member) => member.seat === null && !member.left && member.recent.length === 0)).toBe(true);
    expect([room.game, room.seats, room.log, room.turnClock, room.endedAt]).toEqual([null, null, null, null, null]);
    expect(room.host).toBe(host);
    expect(result.outbox.map((entry) => [entry.to, entry.message.type])).toEqual([[host, "lobby"], [guest, "lobby"]]);
    expect(JSON.stringify(result.outbox)).not.toContain("1234567");
    expect(lastTo(roomReduce(room, msg(host, { type: "again" }), now).outbox, host)).toEqual({ v: PROTOCOL_VERSION, type: "error", code: "wrong_phase" });
    // O saguão novo vence contado da volta, não da criação da sala.
    expect(roomReduce(room, { type: "tick" }, now + onlineConfig.lobbyExpireMs - SEC).room!.phase).toBe("lobby");
    expect(roomReduce(room, { type: "tick" }, now + onlineConfig.lobbyExpireMs).room!.phase).toBe("closed");
    expect(nextDeadline(room, now)).toBe(now + onlineConfig.lobbyExpireMs);
    // E a partida seguinte começa normalmente.
    const again = roomReduce(room, msg(host, { type: "start" }), now + SEC);
    expect(again.room!.phase).toBe("playing");
    checkOutbox(again.room!, again.outbox);
  });

  it("sem semente do transporte, a próxima sai da anterior (nunca igual) e continua sem sair da sala", () => {
    const { room: ended } = simulate({ seed: 6, humans: 2, clock: "off" });
    const now = ended.endedAt! + SEC;
    const result = roomReduce(ended, msg(memberId(0), { type: "again" }), now);
    expect(result.room!.phase).toBe("lobby");
    expect(result.room!.seed).not.toBe(ended.seed);
    expect(JSON.stringify(result.outbox)).not.toContain(String(result.room!.seed));
  });

  it("a tela da partida diz quem é o anfitrião (o lugar dele), para o “Jogar de novo”", () => {
    const { room } = lobbyWith(2, bigSeed(8));
    const result = roomReduce(room, msg(memberId(0), { type: "start" }), 0);
    const game = inboxOf(result.outbox, memberId(1)).find((message) => message.type === "game");
    expect(game?.type === "game" && game.host).toBe(result.room!.members[0].seat);
  });
});
