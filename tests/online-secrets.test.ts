import { describe, expect, it } from "vitest";
import { autoSeats, onlineConfig, PROTOCOL_VERSION, roomReduce, snapshotFor } from "../rules/online";
import type { Outgoing, Room, RoomInput } from "../rules/online";
import { legalActions } from "../rules";
import type { ObjectiveId, PlayerState, RoleId } from "../rules";
import { bigSeed, lobbyWith, memberId, send, simulate } from "./online-harness";

// Varredura de segredos: ao longo de partidas inteiras, a sala recebe valores
// únicos (sentinelas) na mão, no banco, na dívida, no objetivo, no evento pendente, na oferta de papéis e no rngState de
// cada humano. Nenhuma mensagem que sai para um lugar pode conter um sentinela de OUTRO humano, nem a semente ou o
// rngState; e a tela do próprio lugar mostra os dele (a varredura não é vazia). O objetivo precisa ser um id real (os
// bots e o placar provisório o leem): quem recebe fica com "sage" e todos os outros com "bonvivant", que então não pode
// aparecer em nada que chega a ele.

const RNG = 3_987_654_321;

interface Secrets {
  readonly numbers: readonly number[];
  readonly texts: readonly string[];
}

const secretsOf = (player: number): Secrets => ({
  numbers: [7_100_011 + player * 1000, 7_200_023 + player * 1000, 7_300_037 + player * 1000],
  texts: [`SEGREDO_EVT_${player}`, `SEGREDO_PAPEL_${player}`],
});

const OWN_OBJECTIVE: ObjectiveId = "sage";
const OTHER_OBJECTIVE: ObjectiveId = "bonvivant";

/**
 * A sala com os sentinelas plantados em cada humano, do ponto de vista de `viewer` (o objetivo dele é outro). O evento
 * e a oferta de papel só em quem não está na vez nem no automático (ids que não existem travariam o bot).
 */
function plant(room: Room, viewer: number, now: number): Room {
  const game = room.game!;
  const auto = autoSeats(room, now);
  const players = game.players.map((player, index): PlayerState => {
    const objective = { ...player.objective, id: index === viewer ? OWN_OBJECTIVE : OTHER_OBJECTIVE, revealed: true };
    if (player.kind !== "human") return { ...player, objective: { ...objective, id: OWN_OBJECTIVE } };
    const [cash, bank, debt] = secretsOf(index).numbers;
    const [event, role] = secretsOf(index).texts;
    const idle = index !== game.turn && !auto.includes(index);
    return {
      ...player,
      cash,
      bank,
      debt,
      objective,
      pendingEvent: idle ? event : player.pendingEvent,
      role: idle && player.role.id === null ? { ...player.role, offer: [role as RoleId] } : player.role,
    };
  });
  return { ...room, game: { ...game, rngState: RNG, players } };
}

/** Varre as mensagens para `viewer`. */
function scan(room: Room, viewer: number, outbox: readonly Outgoing[]): number {
  let checked = 0;
  for (const { to, message } of outbox) {
    const member = room.members.find((candidate) => candidate.id === to);
    if (!member || member.seat !== viewer) continue;
    const text = JSON.stringify(message);
    expect(text).not.toContain(`"${OTHER_OBJECTIVE}"`);
    expect(text).not.toContain(String(RNG));
    expect(text).not.toContain(String(room.seed));
    room.seats!.forEach((seat, index) => {
      if (seat.kind !== "human" || index === member.seat) return;
      const secrets = secretsOf(index);
      for (const value of [...secrets.numbers.map(String), ...secrets.texts]) {
        if (text.includes(value)) throw new Error(`Segredo do lugar ${index} (${value}) numa mensagem "${message.type}" para o lugar ${member.seat}`);
      }
    });
    checked++;
  }
  return checked;
}

describe("varredura de segredos com sentinelas", () => {
  it.each([
    [2, 41, "fast"],
    [3, 42, "normal"],
    [4, 43, "fast"],
  ] as const)("%i humanos (semente %i): nada secreto de outro humano em nenhuma mensagem", (humans, seed, clock) => {
    let scanned = 0;
    let own = 0;
    let index = 0;
    const inspect = (room: Room, input: RoomInput, now: number) => {
      if (room.phase !== "playing" || room.game!.phase !== "playing") return;
      if (index++ % 4 !== 0) return;
      for (const viewer of room.members) {
        const planted = plant(room, viewer.seat!, now);
        const result = roomReduce(planted, input, now);
        if (result.room?.game?.phase === "playing") scanned += scan(result.room, viewer.seat!, result.outbox);
        const snapshot = snapshotFor(planted, viewer.id, now);
        if (!snapshot) continue;
        scanned += scan(planted, viewer.seat!, [{ to: viewer.id, message: snapshot }]);
        // A própria tela mostra os próprios sentinelas: a varredura enxerga o que plantou.
        const text = JSON.stringify(snapshot);
        expect(text).toContain(String(secretsOf(viewer.seat!).numbers[0]));
        if (planted.game!.players[viewer.seat!].pendingEvent === secretsOf(viewer.seat!).texts[0]) expect(text).toContain(secretsOf(viewer.seat!).texts[0]);
        if (planted.game!.week >= 4) {
          expect(text).toContain(`"${OWN_OBJECTIVE}"`);
          own++;
        }
      }
    };
    const result = simulate({ seed, humans, clock, faults: { drop: 40, outOfTurn: 20, duplicate: 50, malformed: 10, stall: 3 }, inspect });
    expect(result.room.phase).toBe("ended");
    expect(scanned).toBeGreaterThan(500);
    expect(own).toBeGreaterThan(100);
    // Fim da partida: cada um vê o próprio objetivo; dos outros, só se cumpriram.
    for (const member of result.room.members) {
      const ended = plant(result.room, member.seat!, 0);
      const text = JSON.stringify(snapshotFor(ended, member.id, 0));
      expect(scan(ended, member.seat!, [{ to: member.id, message: snapshotFor(ended, member.id, 0)! }])).toBe(1);
      expect(text).toContain(`"${OWN_OBJECTIVE}"`);
    }
  }, 180_000);

  it("queda, volta (`welcome` com a vez até ali e o “desde a sua última vez”) e o bot assumindo: nada secreto de outro humano", () => {
    const SEC = 1000;
    let { room } = lobbyWith(3, bigSeed(77));
    room = roomReduce(room, { type: "message", member: memberId(0), text: send({ v: PROTOCOL_VERSION, type: "start" }) }, 0).room!;
    let scanned = 0;
    const kinds = new Set<string>();
    /** Aplica a entrada à sala real e, para cada humano, à sala com os sentinelas dele, varrendo tudo o que sai. */
    const step = (input: RoomInput, now: number) => {
      for (const viewer of room.members) {
        const planted = plant(room, viewer.seat!, now);
        const result = roomReduce(planted, input, now);
        const after = result.room!;
        for (const { to, message } of result.outbox) if (to === viewer.id) kinds.add(message.type === "game" ? `game:${message.reason}` : message.type);
        scanned += scan(after, viewer.seat!, result.outbox);
      }
      room = roomReduce(room, input, now).room!;
    };
    const active = room.members.find((member) => member.seat === room.game!.turn)!;
    const others = room.members.filter((member) => member.id !== active.id);
    // Uma jogada no meio da vez, a queda na vez, 90 s e o automático; depois a volta.
    const move = legalActions(room.game!).find((action) => action.type === "Walk");
    if (move) step({ type: "message", member: active.id, text: send({ v: PROTOCOL_VERSION, type: "act", id: "meio", action: move }) }, SEC);
    step({ type: "disconnect", member: active.id }, 2 * SEC);
    step({ type: "tick" }, 2 * SEC + onlineConfig.autoAfterMs);
    expect(room.autoTurns.some((turn) => turn.player === active.seat)).toBe(true);
    // Outro humano cai fora da vez e volta no meio da vez de alguém.
    step({ type: "disconnect", member: others[1].id }, 100 * SEC);
    const current = room.members.find((member) => member.seat === room.game!.turn)!;
    const walk = legalActions(room.game!).find((action) => action.type === "Walk");
    if (walk && current.connected) step({ type: "message", member: current.id, text: send({ v: PROTOCOL_VERSION, type: "act", id: "meio-2", action: walk }) }, 101 * SEC);
    step({ type: "connect", member: others[1].id }, 102 * SEC);
    step({ type: "connect", member: active.id }, 103 * SEC);
    // Outra aba da mesma pessoa: outra tela inteira.
    step({ type: "connect", member: others[0].id }, 104 * SEC);
    expect(kinds).toContain("steps");
    expect(kinds).toContain("game:welcome");
    expect(scanned).toBeGreaterThanOrEqual(12);
  });
});
