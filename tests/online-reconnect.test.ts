import { describe, expect, it } from "vitest";
import online from "../content/online.json";
import { autoProfile, botChoose, legalActions, runBots, viewFor } from "../rules";
import type { Action } from "../rules";
import { autoSeats, matchHost, nextDeadline, onlineConfig, PROTOCOL_VERSION, reconnectDelayMs, roomReduce, seatViews } from "../rules/online";
import type { Outgoing, Room, RoomInput, ServerMessage } from "../rules/online";
import { bigSeed, checkOutbox, inboxOf, lobbyWith, memberId, send, simulate } from "./online-harness";

// Queda e volta no núcleo da sala, sem rede e com relógio falso: quem cai fora da vez não muda nada; quem cai na vez
// tem 90 s antes de o automático (Bot Zen) assumir; quem volta retoma; "Sair da partida"; o anfitrião no saguão e no
// fim; 10 min sem nenhum humano; a mesma pessoa em outra aba; versão diferente.

const SEC = 1000;
const AUTO = onlineConfig.autoAfterMs;
const msg = (member: string, body: Record<string, unknown>): RoomInput => ({ type: "message", member, text: send({ v: PROTOCOL_VERSION, ...body }) });
const lastTo = (outbox: readonly Outgoing[], member: string) => [...outbox].reverse().find((entry) => entry.to === member)?.message;
const gameTo = (outbox: readonly Outgoing[], member: string) => {
  const message = lastTo(outbox, member);
  if (message?.type !== "game") throw new Error(`esperava a tela da partida, veio ${message?.type}`);
  return message;
};

/** Aplica uma entrada conferindo tudo o que sai (a `view` de cada um é a `viewFor` dele; passos dos outros mascarados). */
function feed(room: Room, input: RoomInput, now: number) {
  const result = roomReduce(room, input, now);
  checkOutbox(result.room!, result.outbox);
  return { room: result.room!, outbox: result.outbox };
}

function started(humans: number, seed: number, clock: "normal" | "fast" | "off" = "off"): Room {
  let { room } = lobbyWith(humans, bigSeed(seed));
  room = roomReduce(room, msg(memberId(0), { type: "options", clock }), 0).room!;
  return roomReduce(room, msg(memberId(0), { type: "start" }), 0).room!;
}

const activeMember = (room: Room) => room.members.find((member) => member.seat === room.game!.turn)!;
const otherMember = (room: Room, id: string) => room.members.find((member) => member.id !== id)!;

/** Uma jogada aceita que não termina a vez (para cair "no meio da vez"). */
function midTurnMove(room: Room, member: string, now: number): Room {
  const player = room.game!.turn;
  for (const action of legalActions(room.game!)) {
    if (action.type === "EndWeek") continue;
    const result = feed(room, msg(member, { type: "act", id: `meio-${action.type}`, action: action as unknown as Record<string, unknown> }), now);
    if (result.room.game !== room.game && result.room.game!.turn === player) return result.room;
  }
  throw new Error("nenhuma jogada que mantém a vez");
}

/** Joga a vez de `member` até o fim, escolhendo como um bot do lado do cliente (cada jogada vai como intenção). */
function endTurn(room: Room, member: string, now: number): { room: Room; outbox: readonly Outgoing[] } {
  const player = room.game!.turn;
  const week = room.game!.week;
  const same = (game: Room["game"]) => game!.phase === "playing" && game!.turn === player && game!.week === week;
  let current = room;
  let outbox: readonly Outgoing[] = [];
  for (let guard = 0; guard < 400 && same(current.game); guard++) {
    const action: Action = guard > 300 ? { type: "EndWeek" } : botChoose(current.game!, "bot_zen").action;
    const result = feed(current, msg(member, { type: "act", id: `fim-${guard}-${now}`, action: action as unknown as Record<string, unknown> }), now);
    current = result.room;
    outbox = result.outbox;
  }
  if (same(current.game)) throw new Error("a vez não terminou");
  return { room: current, outbox };
}

describe("tempos da queda vêm de content/online.json", () => {
  it("ping de 25 s, 2 pings sem pong, 90 s até o automático, 60 s do anfitrião e a espera da reconexão", () => {
    expect(onlineConfig.pingMs).toBe(online.pingSeconds * SEC);
    expect(online.pingSeconds).toBe(25);
    expect(onlineConfig.missedPongs).toBe(2);
    expect(onlineConfig.autoAfterMs).toBe(90 * SEC);
    expect(onlineConfig.hostHandoffMs).toBe(60 * SEC);
    expect(onlineConfig.noHumanCloseMs).toBe(10 * 60 * SEC);
    expect(onlineConfig.reconnect.giveUpMs).toBe(10 * 60 * SEC);
  });

  it("reconexão: 0,5 s, 1 s, 2 s, 4 s e 8 s, depois a cada 10 s, sempre com variação aleatória", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 40].map((attempt) => reconnectDelayMs(attempt, 0.5))).toEqual([500, 1000, 2000, 4000, 8000, 10_000, 10_000, 10_000]);
    const jitter = onlineConfig.reconnect.jitter;
    expect(reconnectDelayMs(0, 0)).toBe(Math.round(500 * (1 - jitter)));
    expect(reconnectDelayMs(5, 1)).toBe(Math.round(10_000 * (1 + jitter)));
    // Aleatória, mas sempre crescente nas primeiras tentativas (a pior de uma não passa da melhor da seguinte com 25%).
    for (let attempt = 0; attempt < 4; attempt++) expect(reconnectDelayMs(attempt, 1)).toBeLessThan(reconnectDelayMs(attempt + 1, 0) * 2);
  });
});

describe("queda", () => {
  it("caiu fora da vez: nada muda na partida; todos veem o selo “caiu”", () => {
    let room = started(3, 31);
    const active = activeMember(room);
    const idle = room.members.find((member) => member.id !== active.id)!;
    const before = room.game;
    const result = feed(room, { type: "disconnect", member: idle.id }, 5 * SEC);
    room = result.room;
    expect(room.game).toBe(before);
    const seen = gameTo(result.outbox, active.id).seats[idle.seat!];
    expect(seen).toMatchObject({ name: idle.name, kind: "human", connected: false, auto: false, left: false });
    // Passados 90 s, ainda fora da vez: a partida não anda por causa dele.
    const game = room.game;
    expect(feed(room, { type: "tick" }, 5 * SEC + AUTO).room.game).toBe(game);
    expect(seatViews(room, 5 * SEC + AUTO)[idle.seat!].auto).toBe(true);
  });

  it("caiu na vez: espera 90 s (relógio falso); depois o Bot Zen termina a vez, e a vez fica marcada", () => {
    let room = started(2, 32);
    const active = activeMember(room);
    const other = otherMember(room, active.id);
    room = feed(room, { type: "disconnect", member: active.id }, 10 * SEC).room;
    expect(nextDeadline(room, 11 * SEC)).toBe(10 * SEC + AUTO);
    const waiting = feed(room, { type: "tick" }, 10 * SEC + AUTO - 1);
    expect(waiting.room).toBe(room);
    expect(autoSeats(room, 10 * SEC + AUTO - 1)).toEqual([]);
    const before = room.game!;
    const result = feed(room, { type: "tick" }, 10 * SEC + AUTO);
    // Sem regra nova: é o mesmo estado que o runBots com o perfil do automático daria.
    expect(result.room.game).toEqual(runBots(before, [active.seat!], autoProfile).state);
    expect(autoProfile).toBe(online.autoProfile);
    expect(result.room.game!.turn).not.toBe(active.seat);
    expect(result.room.autoTurns).toContainEqual({ player: active.seat, week: before.week });
    // Quem assiste recebe os passos (mascarados) marcados como do automático e o lugar com "(automático)".
    const steps = inboxOf(result.outbox, other.id).filter((message): message is Extract<ServerMessage, { type: "steps" }> => message.type === "steps" && message.player === active.seat);
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.every((message) => message.auto)).toBe(true);
    const screen = gameTo(result.outbox, other.id);
    expect(screen.seats[active.seat!]).toMatchObject({ name: active.name, auto: true, connected: false, left: false });
    expect(screen.autoTurns).toContainEqual({ player: active.seat, week: before.week });
  });

  it("decide o evento pessoal e a multa pendentes pela regra de bot (o automático termina a vez mesmo travada)", () => {
    let room = started(2, 33);
    const active = activeMember(room);
    const player = room.game!.players[active.seat!];
    // Evento pendente e escolha de papel em aberto: o automático resolve tudo e passa a vez.
    expect(player.pendingEvent !== null || player.role.id === null).toBe(true);
    room = feed(room, { type: "disconnect", member: active.id }, 0).room;
    const after = feed(room, { type: "tick" }, AUTO).room.game!;
    expect(after.turn).not.toBe(active.seat);
    expect(after.players[active.seat!].pendingEvent).toBeNull();
  });

  it("continua fora: o bot joga as próximas vezes dele, sem esperar de novo; cada uma fica marcada", () => {
    let room = started(2, 34);
    const first = activeMember(room);
    const other = otherMember(room, first.id);
    room = feed(room, { type: "disconnect", member: first.id }, 0).room;
    room = feed(room, { type: "tick" }, AUTO).room;
    let now = AUTO;
    const weeks = new Set<number>();
    for (let guard = 0; guard < 6 && room.game!.phase === "playing"; guard++) {
      now += SEC;
      if (room.game!.turn === other.seat) room = endTurn(room, other.id, now).room;
      // Nunca para na vez de quem está fora (o automático já jogou dentro da mesma entrada).
      expect(room.game!.phase !== "playing" || room.game!.turn === other.seat).toBe(true);
      for (const turn of room.autoTurns) weeks.add(turn.week);
    }
    expect(weeks.size).toBeGreaterThan(2);
    expect(room.autoTurns.every((turn) => turn.player === first.seat)).toBe(true);
  });
});

describe("volta", () => {
  it("volta no meio da própria vez antes de 90 s: retoma dali, com a mesma tela e a vez até ali", () => {
    let room = started(2, 35);
    const active = activeMember(room);
    room = midTurnMove(room, active.id, SEC);
    const open = room.log!.open!;
    expect(open.player).toBe(active.seat);
    room = feed(room, { type: "disconnect", member: active.id }, 2 * SEC).room;
    const back = feed(room, { type: "connect", member: active.id }, 60 * SEC);
    const welcome = gameTo(back.outbox, active.id);
    expect(welcome).toMatchObject({ reason: "welcome", you: active.seat });
    expect(welcome.view).toEqual(viewFor(room.game!, active.seat!));
    expect(welcome.live?.steps).toEqual(open.steps);
    // O prazo de 90 s some: o automático não assume, e a próxima ação é dele.
    room = back.room;
    expect(autoSeats(room, 10 * 60 * SEC)).toEqual([]);
    expect(feed(room, { type: "tick" }, 200 * SEC).room.game).toBe(room.game);
    const next = endTurn(room, active.id, 201 * SEC).room;
    expect(next.game!.turn).not.toBe(active.seat);
    expect(next.autoTurns).toEqual([]);
  });

  it("volta depois que o bot assumiu: retoma na próxima vez dele, com o “desde a sua última vez”", () => {
    let room = started(2, 36);
    const active = activeMember(room);
    const other = otherMember(room, active.id);
    room = feed(room, { type: "disconnect", member: active.id }, 0).room;
    room = feed(room, { type: "tick" }, AUTO).room;
    const back = feed(room, { type: "connect", member: active.id }, AUTO + 5 * SEC);
    room = back.room;
    const welcome = gameTo(back.outbox, active.id);
    expect(welcome.reason).toBe("welcome");
    expect(welcome.autoTurns).toContainEqual({ player: active.seat, week: 1 });
    expect(welcome.seats[active.seat!]).toMatchObject({ connected: true, auto: false });
    // Os outros veem o selo sair.
    expect(gameTo(back.outbox, other.id).seats[active.seat!]).toMatchObject({ connected: true, auto: false });
    // Na próxima vez dele, é ele quem joga (o automático não assume mais).
    if (room.game!.turn === other.seat) room = endTurn(room, other.id, AUTO + 10 * SEC).room;
    expect(room.game!.turn).toBe(active.seat);
    const marked = room.autoTurns.length;
    room = midTurnMove(room, active.id, AUTO + 11 * SEC);
    expect(room.autoTurns).toHaveLength(marked);
  });
});

describe("sair da partida", () => {
  it("o bot assume de vez; o lugar mantém o nome e conta no placar; quem saiu não age mais nem volta a jogar", () => {
    let room = started(3, 37);
    const active = activeMember(room);
    const result = feed(room, msg(active.id, { type: "leave" }), SEC);
    room = result.room;
    expect(room.game!.turn).not.toBe(active.seat);
    expect(room.game!.players[active.seat!].name).toBe(active.name);
    expect(room.autoTurns).toContainEqual({ player: active.seat, week: 1 });
    const other = otherMember(room, active.id);
    expect(gameTo(result.outbox, other.id).seats[active.seat!]).toMatchObject({ name: active.name, auto: true, left: true });
    // Mesmo conectado e depois de voltar, continua no automático.
    room = feed(room, { type: "disconnect", member: active.id }, 2 * SEC).room;
    room = feed(room, { type: "connect", member: active.id }, 3 * SEC).room;
    expect(autoSeats(room, 3 * SEC)).toContain(active.seat);
    expect(feed(room, msg(active.id, { type: "act", id: "x", action: { type: "EndWeek" } }), 4 * SEC).outbox[0].message).toMatchObject({ type: "rejected", reason: "left" });
  });
});

describe("anfitrião", () => {
  it("no saguão: 60 s fora passa o papel ao próximo por ordem de entrada; quem volta é jogador comum", () => {
    let { room } = lobbyWith(3, 38);
    room = feed(room, { type: "disconnect", member: memberId(0) }, 0).room;
    expect(nextDeadline(room, SEC)).toBe(onlineConfig.hostHandoffMs);
    expect(feed(room, { type: "tick" }, onlineConfig.hostHandoffMs - 1).room.host).toBe(memberId(0));
    const moved = feed(room, { type: "tick" }, onlineConfig.hostHandoffMs);
    expect(moved.room.host).toBe(memberId(1));
    const back = feed(moved.room, { type: "connect", member: memberId(0) }, onlineConfig.hostHandoffMs + SEC);
    expect(back.room.host).toBe(memberId(1));
    expect(lastTo(back.outbox, memberId(0))).toMatchObject({ type: "lobby", lobby: { you: 0, host: 1 } });
    expect(lastTo(feed(back.room, msg(memberId(0), { type: "start" }), onlineConfig.hostHandoffMs + 2 * SEC).outbox, memberId(0))).toMatchObject({ type: "error", code: "not_host" });
  });

  it("na partida: nada muda; no fim, o “Jogar de novo” passa ao próximo humano conectado", () => {
    const { room: ended } = simulate({ seed: 39, humans: 3, clock: "off" });
    const host = memberId(0);
    const now = ended.endedAt! + SEC;
    expect(matchHost(ended)).toBe(host);
    const dropped = feed(ended, { type: "disconnect", member: host }, now);
    expect(matchHost(dropped.room)).toBe(memberId(1));
    // Todos veem quem pode chamar de novo.
    const seat = dropped.room.members[1].seat;
    expect(gameTo(dropped.outbox, memberId(2)).host).toBe(seat);
    expect(lastTo(feed(dropped.room, msg(memberId(2), { type: "again" }), now).outbox, memberId(2))).toMatchObject({ type: "error", code: "not_host" });
    const again = feed(dropped.room, msg(memberId(1), { type: "again" }), now + SEC);
    expect(again.room.phase).toBe("lobby");
    expect(again.room.host).toBe(memberId(1));
    expect(again.room.members.map((member) => member.id)).toEqual([memberId(1), memberId(2)]);
  });

  it("quem saiu da partida não responde pelo anfitrião", () => {
    let room = started(2, 40);
    room = feed(room, msg(memberId(0), { type: "leave" }), SEC).room;
    expect(matchHost(room)).toBe(memberId(1));
  });
});

describe("sala sem ninguém", () => {
  it("nenhum humano conectado por 10 min: a sala fecha (quem saiu da partida não conta como presente)", () => {
    let room = started(2, 41);
    room = feed(room, msg(memberId(0), { type: "leave" }), SEC).room;
    room = feed(room, { type: "disconnect", member: memberId(1) }, 2 * SEC).room;
    // O que saiu ainda está com a conexão aberta, mas não segura a sala.
    expect(room.members[0].connected).toBe(true);
    const game = room.game;
    expect(feed(room, { type: "tick" }, 2 * SEC + 9 * 60 * SEC).room.game).toBe(game);
    const closed = feed(room, { type: "tick" }, 2 * SEC + onlineConfig.noHumanCloseMs);
    expect(closed.room.phase).toBe("closed");
    expect(lastTo(closed.outbox, memberId(0))).toEqual({ v: PROTOCOL_VERSION, type: "closed", reason: "abandoned" });
  });

  it("alguém volta antes de 10 min: a sala continua", () => {
    let room = started(2, 42);
    for (const member of room.members) room = feed(room, { type: "disconnect", member: member.id }, 0).room;
    room = feed(room, { type: "connect", member: memberId(1) }, 9 * 60 * SEC).room;
    expect(feed(room, { type: "tick" }, 11 * 60 * SEC).room.phase).toBe("playing");
  });
});

describe("outra aba e outra versão", () => {
  it("a mesma pessoa conecta de novo (outra aba): recebe a tela atual e o lugar não “cai” para ninguém", () => {
    let room = started(2, 43);
    const active = activeMember(room);
    const other = otherMember(room, active.id);
    const since = room.members.find((member) => member.id === active.id)!.since;
    const again = feed(room, { type: "connect", member: active.id }, 30 * SEC);
    room = again.room;
    expect(gameTo(again.outbox, active.id)).toMatchObject({ reason: "welcome", you: active.seat });
    expect(gameTo(again.outbox, other.id).seats[active.seat!]).toMatchObject({ connected: true, auto: false });
    expect(room.members.find((member) => member.id === active.id)!.since).toBe(since);
  });

  it("versão do protocolo ou do conteúdo diferente: `outdated` só para quem mandou, e a sala não muda", () => {
    const room = started(2, 44);
    const member = memberId(1);
    const old = feed(room, { type: "message", member, text: send({ v: PROTOCOL_VERSION - 1, type: "hello", contentVersion: room.contentVersion }) }, 0);
    expect(old.room).toBe(room);
    expect(old.outbox).toEqual([{ to: member, message: { v: PROTOCOL_VERSION, type: "outdated" } }]);
    const content = feed(room, msg(member, { type: "hello", contentVersion: { ...room.contentVersion, events: room.contentVersion.events + 1 } }), 0);
    expect(content.room).toBe(room);
    expect(content.outbox).toEqual([{ to: member, message: { v: PROTOCOL_VERSION, type: "outdated" } }]);
  });
});
