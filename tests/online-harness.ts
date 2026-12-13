import { expect } from "vitest";
import { botChoose, legalActions, publicStep, viewFor } from "../rules";
import type { Action, TurnStep } from "../rules";
import { clockView, PROTOCOL_VERSION, roomCodeFrom, roomReduce } from "../rules/online";
import type { Outgoing, Room, RoomInput, ServerMessage } from "../rules/online";
import { drawBelow } from "../rules/rng";

// Harness da sala online sem rede: 4 clientes falsos (bots do lado do cliente que escolhem uma ação legal na
// própria vez), relógio falso e injeção de falhas (quedas, voltas, ações fora da vez, `id` repetido, mensagens
// malformadas, tempo esgotado). Cada mensagem que sai é conferida contra o estado da sala logo depois da entrada.

export interface SimOptions {
  readonly seed: number;
  readonly humans: number;
  readonly clock?: "normal" | "fast" | "off";
  /** Chance (em 1000) de cada falha por passo do laço. */
  readonly faults?: {
    readonly drop?: number;
    readonly outOfTurn?: number;
    readonly duplicate?: number;
    readonly malformed?: number;
    /** O jogador da vez some sem cair (deixa o relógio acabar). */
    readonly stall?: number;
    readonly leave?: number;
  };
  /** Chamado com a sala e a entrada antes de cada `roomReduce` (o teste de segredos planta sentinelas aqui). */
  readonly inspect?: (room: Room, input: RoomInput, now: number) => void;
}

export interface SimResult {
  readonly room: Room;
  readonly sent: readonly Outgoing[];
  /** Ações aceitas que mudaram a partida, na ordem (para a equivalência com o hot-seat). */
  readonly applied: readonly { readonly seat: number; readonly action: Action }[];
  readonly counts: Readonly<Record<string, number>>;
}

/** Semente da sala com 9+ dígitos, para a varredura achar a semente se ela vazar. */
export const bigSeed = (seed: number) => 1_000_000_000 + ((seed * 2654435761) >>> 0) % 3_000_000_000;

export const memberId = (index: number) => `membro-${index}`;
export const send = (message: unknown) => JSON.stringify(message);

/** Mensagens que um lugar pode receber: confere as que dependem do jogo contra a sala depois da entrada. */
export function checkOutbox(room: Room, outbox: readonly Outgoing[]): void {
  for (const { to, message } of outbox) {
    expect(message.v).toBe(PROTOCOL_VERSION);
    const member = room.members.find((candidate) => candidate.id === to);
    // Quem foi tirado do saguão recebe só o aviso.
    if (!member) {
      expect(message.type).toBe("kicked");
      continue;
    }
    const text = JSON.stringify(message);
    expect(text).not.toContain("rngState");
    expect(text).not.toContain('"seed"');
    if (room.seed >= 100_000_000) expect(text).not.toContain(String(room.seed));
    if (message.type === "game") {
      expect(message.you).toBe(member.seat);
      expect(message.view).toEqual(viewFor(room.game!, member.seat!));
      if (message.live) checkSteps(room, member.seat!, message.live.player, message.live.steps);
      for (const turn of message.catchUp?.turns ?? []) checkSteps(room, member.seat!, turn.player, turn.steps);
    }
    if (message.type === "steps") checkSteps(room, member.seat!, message.player, message.steps);
  }
}

/** Passos da vez de `player` mandados a `seat`: de outro humano, só a versão pública. */
function checkSteps(room: Room, seat: number, player: number, steps: readonly TurnStep[]): void {
  if (player === seat || room.seats![player].kind === "bot") return;
  for (const item of steps) {
    expect(publicStep(item, "human")).toEqual(item);
    expect(item.kind).not.toBe("event");
    if (item.kind === "travel") expect(item.fare).toBeNull();
    if (item.kind === "result") expect([item.event.deltas.money, item.event.deltas.fridge, item.event.deltas.meals]).toEqual([0, 0, 0]);
    if (item.kind === "bank") expect([item.event.amount, item.event.cash, item.event.bank, item.event.debt]).toEqual([0, 0, 0, 0]);
  }
}

/** Uma sala no saguão com `humans` humanos conectados (o primeiro é o anfitrião). */
export function lobbyWith(humans: number, seed: number, now = 0): { room: Room; sent: Outgoing[] } {
  const sent: Outgoing[] = [];
  const code = roomCodeFrom([seed, seed >> 3, seed >> 6, seed >> 9, seed >> 12, seed >> 15]);
  let room = roomReduce(null, { type: "create", member: memberId(0), name: "Ana", code, seed }, now).room!;
  const names = ["Ana", "Beto", "Caio", "Duda"];
  for (let index = 0; index < humans; index++) {
    if (index > 0) room = roomReduce(room, { type: "join", member: memberId(index), name: names[index] }, now).room!;
    const result = roomReduce(room, { type: "connect", member: memberId(index) }, now);
    room = result.room!;
    sent.push(...result.outbox);
  }
  return { room, sent };
}

/** Joga uma partida inteira com 4 clientes falsos. */
export function simulate(options: SimOptions): SimResult {
  const faults = options.faults ?? {};
  let rng = (options.seed * 2654435761) >>> 0;
  const roll = (n: number) => {
    const draw = drawBelow(rng, n);
    rng = draw.rngState;
    return draw.value;
  };
  const chance = (perMille: number | undefined) => (perMille ?? 0) > 0 && roll(1000) < perMille!;
  let now = 0;
  const lobby = lobbyWith(options.humans, bigSeed(options.seed), now);
  let room = lobby.room;
  const sent: Outgoing[] = [...lobby.sent];
  const applied: { seat: number; action: Action }[] = [];
  const counts: Record<string, number> = {};
  const count = (key: string) => (counts[key] = (counts[key] ?? 0) + 1);
  const feed = (input: RoomInput) => {
    options.inspect?.(room, input, now);
    const result = roomReduce(room, input, now);
    room = result.room!;
    checkOutbox(room, result.outbox);
    sent.push(...result.outbox);
    return result;
  };
  const host = memberId(0);
  if (options.clock) feed({ type: "message", member: host, text: send({ v: PROTOCOL_VERSION, type: "options", clock: options.clock }) });
  feed({ type: "message", member: host, text: send({ v: PROTOCOL_VERSION, type: "start" }) });
  expect(room.phase).toBe("playing");

  let ids = 0;
  let turnActions = 0;
  let lastTurn = -1;
  let stalledUntil = -1;
  for (let guard = 0; guard < 60_000 && room.phase === "playing"; guard++) {
    now += 1000;
    const beforeTick = room.game!;
    const expired = clockView(room, now)?.remainingMs === 0;
    const connected = room.members.some((member) => member.seat === beforeTick.turn && member.connected);
    feed({ type: "tick" });
    if (expired && connected && room.game !== beforeTick) count("timeout");
    if (room.game!.phase !== "playing") break;
    const game = room.game!;
    const active = room.members.find((member) => member.seat === game.turn);
    if (game.turn !== lastTurn) {
      lastTurn = game.turn;
      turnActions = 0;
    }
    if (chance(faults.drop)) {
      const member = room.members[roll(room.members.length)];
      const connected = room.members.filter((candidate) => candidate.connected).length;
      if (!member.connected) {
        feed({ type: "connect", member: member.id });
        count("reconnect");
      } else if (connected > 1) {
        feed({ type: "disconnect", member: member.id });
        count("drop");
      }
    } else if (chance(faults.malformed)) {
      const member = room.members[roll(room.members.length)];
      const junk = ["{", "null", send({ v: PROTOCOL_VERSION, type: "act", id: "x", action: { type: "Walk", to: "home", extra: 1 } }), send({ v: 99, type: "ready" }), "x".repeat(5000)];
      const result = feed({ type: "message", member: member.id, text: junk[roll(junk.length)] });
      if (member.connected) expect(["error", "outdated"]).toContain(result.outbox[0]?.message.type);
      count("malformed");
    } else if (chance(faults.outOfTurn)) {
      const member = room.members.find((candidate) => candidate.seat !== game.turn);
      if (member) {
        const result = feed({ type: "message", member: member.id, text: send({ v: PROTOCOL_VERSION, type: "act", id: `fora-${ids++}`, action: { type: "EndWeek" } }) });
        expect(room.game).toBe(game);
        expect(result.outbox[0]?.message).toMatchObject({ type: "rejected", reason: member.left ? "left" : "not_your_turn" });
        count("outOfTurn");
      }
    } else if (game.week >= 10 && chance(faults.leave) && active && !active.left) {
      feed({ type: "message", member: active.id, text: send({ v: PROTOCOL_VERSION, type: "leave" }) });
      count("leave");
    } else if (chance(faults.stall) && active && stalledUntil < now) {
      stalledUntil = now + 400_000;
      count("stall");
    } else if (active && active.connected && !active.left && stalledUntil < now && game.phase === "playing") {
      const legal = legalActions(game);
      const action: Action =
        turnActions > 40 || legal.length === 0
          ? { type: "EndWeek" }
          : roll(10) < 7
            ? botChoose(game, "bot_grana").action
            : legal[roll(legal.length)];
      turnActions++;
      const id = `a-${ids++}`;
      const text = send({ v: PROTOCOL_VERSION, type: "act", id, action });
      const result = feed({ type: "message", member: active.id, text });
      const first = result.outbox[0]?.message;
      expect(first && (first.type === "accepted" || first.type === "rejected") && first.id === id).toBe(true);
      if (first?.type === "accepted" && room.game !== game) applied.push({ seat: active.seat!, action });
      if (chance(faults.duplicate)) {
        const before = room;
        const again = feed({ type: "message", member: active.id, text });
        expect(again.outbox).toEqual([{ to: active.id, message: first }]);
        expect(room).toBe(before);
        count("duplicate");
      }
    }
  }
  // Fim: quem ainda está fora volta e vê o resultado.
  for (const member of room.members) if (!member.connected) feed({ type: "connect", member: member.id });
  return { room, sent, applied, counts };
}

/** As mensagens de cada humano, por `Member.id`. */
export function inboxOf(sent: readonly Outgoing[], member: string): ServerMessage[] {
  return sent.flatMap((entry) => (entry.to === member ? [entry.message] : []));
}
