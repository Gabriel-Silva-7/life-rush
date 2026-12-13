import { autoProfile, runBots, stepBot } from "../bots";
import type { StepResult } from "../types";
import { newGame, step } from "../engine";
import { assignBots, normalizeSeats, validateSeats } from "../hotseat";
import type { Seats } from "../hotseat";
import { drawBelow, nextRandom } from "../rng";
import { botRoleChoice } from "../roles";
import { currentContentVersion, sameContentVersion } from "../saveContent";
import type { ContentVersion } from "../saveContent";
import { catchUpFor, logTurns, openingTurnLog, publicStep, publicTurn } from "../turns";
import type { TurnLog, TurnRecord, TurnStep } from "../turns";
import type { GameEvent, GameState } from "../types";
import { viewFor } from "../view";
import { clockLimitMs, onlineConfig } from "./config";
import type { ClockOption } from "./config";
import { decodeClientMessage, normalizeName, PROTOCOL_VERSION } from "./protocol";
import type { AutoTurn, ClientMessage, ClockView, CloseReason, ErrorCode, GameReason, LobbyView, NameRefusal, SeatView, ServerMessage } from "./protocol";

// Núcleo da sala online: `roomReduce(room, input, now)` é puro, como `rules/hotseat.ts`. Sem socket, sem banco e sem
// relógio do sistema (o tempo entra como parâmetro; a semente e o código vêm de quem cria a sala). O transporte só
// entrega as entradas e repassa a caixa de saída. Nenhuma regra de jogo nova: cada humano joga pelo mesmo `step`
// (com `by` = o lugar dele), os bots e os lugares no automático pelo mesmo `runBots`.
//
// Segredos: o `GameState`, a semente, o `rngState` e a gravação bruta nunca saem daqui. Tudo o que vai para um lugar
// sai de `viewFor(state, lugar)`, de `publicStep`/`publicTurn` (a vez de outro humano), da vez inteira de um bot, de
// `catchUpFor` do próprio lugar e dos dados da sala (nomes, presença, relógio). As mensagens de jogo são montadas só por
// `gameMessage` e `stepMessages`.

/** Um humano da sala. `id` vem do transporte (derivado da credencial do lugar) e nunca é mandado a nenhum cliente. */
export interface Member {
  readonly id: string;
  readonly name: string;
  readonly connected: boolean;
  /** Quando a presença mudou pela última vez (entrou, caiu ou voltou), em ms. */
  readonly since: number;
  /** Lugar na partida (depois do sorteio); `null` no saguão. */
  readonly seat: number | null;
  /** Saiu da partida de propósito: o automático joga por ele até o fim. */
  readonly left: boolean;
  /** Últimas respostas a `act`, pelo `id` do cliente (idempotência). */
  readonly recent: readonly { readonly id: string; readonly reply: ServerMessage }[];
}

export type RoomPhase = "lobby" | "playing" | "ended" | "closed";

/** Relógio da vez em andamento (começa no `ready` ou depois de `readyGraceSeconds`). */
export interface TurnClock {
  readonly player: number;
  readonly week: number;
  readonly startedAt: number;
  readonly readyAt: number | null;
  readonly graceElapsed?: true;
}

/** A sala inteira (serializável). Fica só no servidor. */
export interface Room {
  readonly code: string;
  readonly phase: RoomPhase;
  /** Semente da partida: nunca enviada, nem no fim. */
  readonly seed: number;
  readonly contentVersion: ContentVersion;
  readonly createdAt: number;
  /** Quando o saguão abriu (ao criar, ou ao voltar dele depois de uma partida): o saguão vence a partir daqui. */
  readonly lobbyAt: number;
  readonly endedAt: number | null;
  readonly closedReason: CloseReason | null;
  /** `id` do anfitrião (no saguão, quem pode tirar alguém, escolher o relógio e começar). */
  readonly host: string | null;
  readonly clock: ClockOption;
  /** Humanos, na ordem de entrada. */
  readonly members: readonly Member[];
  readonly seats: Seats | null;
  readonly game: GameState | null;
  readonly log: TurnLog | null;
  /** Sobe a cada mudança da partida. */
  readonly seq: number;
  readonly turnClock: TurnClock | null;
  /** Vezes de humanos jogadas (no todo ou em parte) pelo automático nesta partida. */
  readonly autoTurns: readonly AutoTurn[];
}

export type RoomInput =
  /** Cria a sala; quem cria é o anfitrião. `code` e `seed` vêm do servidor (`crypto`). */
  | { readonly type: "create"; readonly member: string; readonly name: string; readonly code: string; readonly seed: number }
  /** Entra no saguão com um nome (só no saguão, com vaga). */
  | { readonly type: "join"; readonly member: string; readonly name: string }
  | { readonly type: "connect"; readonly member: string }
  | { readonly type: "disconnect"; readonly member: string }
  /**
   * Texto de uma mensagem do cliente, ainda não lido: a sala valida (`decodeClientMessage`). `seed`: semente nova vinda
   * do servidor (`crypto`), usada só se a mensagem recomeça a partida ("Jogar de novo").
   */
  | { readonly type: "message"; readonly member: string; readonly text: string; readonly seed?: number }
  /** Passagem do tempo: queda, relógio, anfitrião e vencimento da sala. */
  | { readonly type: "tick" };

export type RoomRefusal = NameRefusal | "duplicate_name" | "room_full" | "wrong_phase" | "not_in_room" | "room_exists" | "no_room";

/** Uma mensagem para um humano da sala (`to` = `Member.id`). Só vai a quem está conectado. */
export interface Outgoing {
  readonly to: string;
  readonly message: ServerMessage;
}

export interface ReduceResult {
  /** `null` só quando não havia sala e a entrada não a criou. */
  readonly room: Room | null;
  readonly outbox: readonly Outgoing[];
  /** Presente quando a entrada foi recusada (a sala volta idêntica). Para o HTTP de criar e entrar. */
  readonly refusal?: RoomRefusal;
}

const v = PROTOCOL_VERSION;
const nameKey = (name: string) => name.toLocaleLowerCase("pt-BR");
const same = (room: Room | null, refusal?: RoomRefusal): ReduceResult => ({ room, outbox: [], ...(refusal ? { refusal } : {}) });

// ---------------------------------------------------------------------------------------------------------------------
// Leitura da sala

/** Lugares humanos que o `autoProfile` joga agora: saiu de propósito, ou caiu há pelo menos `autoAfterSeconds`. */
export function autoSeats(room: Room, now: number): readonly number[] {
  return room.members.flatMap((member) =>
    member.seat !== null && (member.left || (!member.connected && now - member.since >= onlineConfig.autoAfterMs)) ? [member.seat] : [],
  );
}

/** Algum humano que ainda joga (não saiu da partida) está conectado. */
const anyoneConnected = (room: Room) => room.members.some((member) => member.connected && !member.left);

/**
 * Quem responde pelo anfitrião na partida (só para o "Jogar de novo" do fim): o anfitrião, se está conectado e não saiu;
 * senão, o próximo humano conectado depois dele por ordem de entrada. `null` se não há nenhum.
 */
export function matchHost(room: Room): string | null {
  const able = (member: Member) => member.connected && !member.left;
  const start = room.members.findIndex((member) => member.id === room.host);
  if (start >= 0 && able(room.members[start])) return room.members[start].id;
  const order = start < 0 ? room.members : [...room.members.slice(start + 1), ...room.members.slice(0, start)];
  return order.find(able)?.id ?? null;
}

/** Quando o relógio da vez começa a contar e quando acaba (`null` = sem relógio ou sem vez humana). */
function clockSpan(room: Room): { readonly start: number; readonly deadline: number | null; readonly limit: number | null } | null {
  const clock = room.turnClock;
  if (!clock) return null;
  const graceEnd = clock.startedAt + onlineConfig.readyGraceMs;
  const start = clock.readyAt === null ? graceEnd : Math.min(clock.readyAt, graceEnd);
  const limit = clockLimitMs(room.clock);
  return { start, limit, deadline: limit === null ? null : start + limit };
}

export function clockView(room: Room, now: number): ClockView | null {
  const span = clockSpan(room);
  if (!span || !room.turnClock) return null;
  const running = span.limit !== null && now >= span.start;
  const remainingMs = span.limit === null ? null : Math.max(0, span.limit - Math.max(0, now - span.start));
  return { player: room.turnClock.player, limitMs: span.limit, remainingMs, running };
}

function dropDeadline(room: Room): number {
  const active = room.members.find((member) => member.seat === room.game?.turn);
  return active && !active.connected ? active.since + onlineConfig.autoAfterMs : Infinity;
}

function turnDeadline(room: Room): number | null {
  const deadline = Math.min(clockSpan(room)?.deadline ?? Infinity, dropDeadline(room));
  return Number.isFinite(deadline) ? deadline : null;
}

export function seatViews(room: Room, now: number): readonly SeatView[] {
  const auto = autoSeats(room, now);
  return (room.seats ?? []).map((seat, index) => {
    const member = room.members.find((candidate) => candidate.seat === index);
    if (!member) return { name: seat.name, kind: seat.kind, connected: null, auto: false, left: false };
    return { name: seat.name, kind: seat.kind, connected: member.connected, auto: auto.includes(index), left: member.left };
  });
}

export function lobbyView(room: Room, member: string): LobbyView {
  return {
    code: room.code,
    you: room.members.findIndex((candidate) => candidate.id === member),
    host: room.members.findIndex((candidate) => candidate.id === room.host),
    members: room.members.map((candidate) => ({ name: candidate.name, connected: candidate.connected })),
    clock: room.clock,
    minHumans: onlineConfig.minHumans,
    maxHumans: onlineConfig.seats,
  };
}

/** Dados públicos da sala para a tela de entrada ("Sala de Ana · 2/4 · esperando"). */
export function roomInfo(room: Room): { readonly code: string; readonly phase: RoomPhase; readonly host: string | null; readonly humans: number; readonly maxHumans: number } {
  const host = room.members.find((member) => member.id === room.host);
  return { code: room.code, phase: room.phase, host: host ? host.name : null, humans: room.members.length, maxHumans: onlineConfig.seats };
}

/** A vez em andamento como `seat` pode vê-la: a própria inteira; a de outro, pela máscara pública. */
function liveFor(log: TurnLog | null, seat: number): TurnRecord | null {
  const open = log?.open ?? null;
  if (!open) return null;
  return open.player === seat ? open : publicTurn(open);
}

/**
 * A tela de um lugar: a ÚNICA função que monta uma mensagem com a projeção do jogo. Tudo sai de `viewFor(game, seat)`
 * (nunca do `GameState`), da gravação mascarada para este lugar e dos dados da sala.
 */
export function gameMessage(room: Room, seat: number, now: number, reason: GameReason, catchUp: boolean): ServerMessage {
  const game = room.game!;
  const player = game.players[seat];
  return {
    v,
    type: "game",
    reason,
    seq: room.seq,
    you: seat,
    host: room.members.find((member) => member.id === matchHost(room))?.seat ?? null,
    view: viewFor(game, seat),
    seats: seatViews(room, now),
    clock: clockView(room, now),
    live: reason === "welcome" ? liveFor(room.log, seat) : null,
    catchUp: catchUp && room.log ? catchUpFor(room.log, seat, player) : null,
    autoTurns: room.autoTurns,
  };
}

/** O que a sala manda a um humano ao conectar (ou o que o teste de segredos varre): o saguão ou a tela da partida. */
export function snapshotFor(room: Room, member: string, now: number): ServerMessage | null {
  const target = room.members.find((candidate) => candidate.id === member);
  if (!target) return null;
  if (room.phase === "closed") return { v, type: "closed", reason: room.closedReason ?? "expired" };
  if (room.phase === "lobby" || target.seat === null) return { v, type: "lobby", lobby: lobbyView(room, member) };
  return gameMessage(room, target.seat, now, "welcome", true);
}

// ---------------------------------------------------------------------------------------------------------------------
// Caixa de saída

const toConnected = (room: Room, build: (member: Member) => ServerMessage | null): Outgoing[] =>
  room.members.flatMap((member) => {
    if (!member.connected) return [];
    const message = build(member);
    return message ? [{ to: member.id, message }] : [];
  });

const lobbyBroadcast = (room: Room): Outgoing[] => toConnected(room, (member) => ({ v, type: "lobby", lobby: lobbyView(room, member.id) }));

/** Um trecho novo da gravação: a vez de um jogador e os passos que ainda não foram mandados. */
interface Chunk {
  readonly turn: TurnRecord;
  readonly steps: readonly TurnStep[];
  readonly done: boolean;
  /** Passos jogados pelo automático por um humano (caiu, saiu ou o tempo acabou). */
  readonly auto: boolean;
}

const sameTurn = (left: TurnRecord | null, right: TurnRecord) => left !== null && left.player === right.player && left.week === right.week;

/** Os passos que a gravação ganhou entre `prev` (a vez aberta antes) e agora (`finished` + a vez aberta nova). */
function chunksOf(prev: TurnRecord | null, finished: readonly TurnRecord[], open: TurnRecord | null): Chunk[] {
  const chunks: Chunk[] = [];
  let carried = prev;
  for (const turn of finished) {
    chunks.push({ turn, steps: turn.steps.slice(sameTurn(carried, turn) ? carried!.steps.length : 0), done: true, auto: false });
    carried = null;
  }
  if (open) {
    const steps = open.steps.slice(sameTurn(carried, open) ? carried!.steps.length : 0);
    if (steps.length > 0) chunks.push({ turn: open, steps, done: false, auto: false });
  }
  return chunks;
}

/** Os passos novos como `seat` pode vê-los: vez de bot inteira; a própria completa; a de outro humano por `publicStep`. */
function stepMessages(chunks: readonly Chunk[], seat: number, seq: number): ServerMessage[] {
  return chunks.flatMap((chunk): ServerMessage[] => {
    const { turn } = chunk;
    if (turn.kind === "bot") return chunk.done ? [{ v, type: "turn", seq, turn }] : [];
    const steps = turn.player === seat ? chunk.steps : chunk.steps.flatMap((item) => {
      const shown = publicStep(item, turn.kind);
      return shown ? [shown] : [];
    });
    if (steps.length === 0 && !chunk.done) return [];
    return [{ v, type: "steps", seq, player: turn.player, week: turn.week, steps, done: chunk.done, auto: chunk.auto }];
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Partida

/** Termina a vez de `player` pelo `autoProfile` (o tempo acabou): o papel se pendente, depois `stepBot`, até a vez passar. */
function finishTurn(state: GameState, player: number): StepResult {
  let current = state;
  const events: GameEvent[] = [];
  const week = state.week;
  for (let guard = 0; guard < 5000; guard++) {
    if (current.phase !== "playing" || current.turn !== player || current.week !== week) break;
    const { role } = current.players[player];
    let result: StepResult;
    if (role.id === null && role.offer.length > 0) {
      const choice = botRoleChoice(autoProfile, role.offer, current.rngState);
      result = step({ ...current, rngState: choice.rngState }, { type: "ChooseRole", roleId: choice.role, by: player });
    } else {
      result = stepBot(current, autoProfile);
    }
    if (result.state === current) break;
    current = result.state;
    events.push(...result.events);
  }
  return { state: current, events };
}

/**
 * Depois de uma mudança no jogo (`state` com os `events` que a produziram a partir de `before`): os bots e os lugares no
 * automático jogam (`runBots`), a gravação anda, o relógio da vez é refeito e cada humano conectado recebe os passos
 * novos (na versão dele) e a tela nova. `extra` vai antes, para quem agiu (o `accepted`). `forced`: lugar cuja vez o
 * automático terminou agora (o tempo acabou), para marcar a vez.
 */
function progress(room: Room, before: GameState, state: GameState, events: readonly GameEvent[], now: number, reason: GameReason, extra: readonly Outgoing[] = [], forced: number | null = null): ReduceResult {
  const auto = autoSeats(room, now);
  const bots = runBots(state, auto);
  const all = [...events, ...bots.events];
  const game = bots.state;
  const prevOpen = room.log!.open;
  const logged = logTurns(room.log!, all, before);
  const byAuto = (turn: TurnRecord) => turn.kind === "human" && (auto.includes(turn.player) || turn.player === forced);
  const chunks = chunksOf(prevOpen, logged.finished, logged.log.open).map((chunk) => ({ ...chunk, auto: chunk.steps.length > 0 && byAuto(chunk.turn) }));
  const marked = chunks.filter((chunk) => chunk.auto && !room.autoTurns.some((turn) => turn.player === chunk.turn.player && turn.week === chunk.turn.week));
  const autoTurns = marked.length === 0 ? room.autoTurns : [...room.autoTurns, ...marked.map((chunk) => ({ player: chunk.turn.player, week: chunk.turn.week }))];
  const ended = game.phase === "ended";
  const previousClock = room.turnClock;
  const turnClock: TurnClock | null = ended
    ? null
    : previousClock && previousClock.player === game.turn && previousClock.week === game.week && reason !== "start"
      ? previousClock
      : { player: game.turn, week: game.week, startedAt: now, readyAt: null };
  const started = turnClock !== null && turnClock !== previousClock ? turnClock.player : null;
  const seq = room.seq + 1;
  const next: Room = {
    ...room,
    phase: ended ? "ended" : "playing",
    endedAt: ended ? now : null,
    game,
    log: logged.log,
    seq,
    turnClock,
    autoTurns,
  };
  const outbox: Outgoing[] = [...extra];
  for (const member of next.members) {
    if (!member.connected || member.seat === null) continue;
    for (const message of stepMessages(chunks, member.seat, seq)) outbox.push({ to: member.id, message });
    outbox.push({ to: member.id, message: gameMessage(next, member.seat, now, reason, member.seat === started) });
  }
  return { room: next, outbox };
}

/** Telas novas para todos (presença ou relógio mudaram; o jogo não). */
function refresh(room: Room, now: number): Outgoing[] {
  if (room.phase === "lobby") return lobbyBroadcast(room);
  if (room.phase === "closed" || !room.game) return [];
  return toConnected(room, (member) => (member.seat === null ? null : gameMessage(room, member.seat, now, "update", false)));
}

/** Ordem dos lugares: sorteada pela semente num fluxo próprio (não gasta amostra do RNG da partida). */
export function seatOrder(count: number, seed: number): number[] {
  let state = nextRandom((seed ^ 0x6c756761) >>> 0);
  const order = Array.from({ length: count }, (_, index) => index);
  for (let index = count - 1; index > 0; index--) {
    const draw = drawBelow(state, index + 1);
    state = draw.rngState;
    [order[index], order[draw.value]] = [order[draw.value], order[index]];
  }
  return order;
}

/**
 * Começa a partida: os humanos (na ordem de entrada) e as vagas como bots vão para lugares sorteados; os bots recebem os
 * perfis na ordem de `botOrder` e nomes sorteados de `content/names.json` (`assignBots`); `newGame` com a semente da
 * sala; os bots que abrem a semana jogam.
 */
function startGame(room: Room, now: number): ReduceResult {
  const entries = [
    ...room.members.map((member) => ({ member: member.id as string | null, name: member.name, kind: "human" as const })),
    ...Array.from({ length: onlineConfig.seats - room.members.length }, () => ({ member: null, name: "", kind: "bot" as const })),
  ];
  const shuffled = seatOrder(entries.length, room.seed).map((index) => entries[index]);
  const seats = normalizeSeats(assignBots(shuffled.map((entry) => ({ name: entry.name, kind: entry.kind, profile: null })), room.seed));
  const refusal = validateSeats(seats);
  if (refusal) throw new Error(`Lugares inválidos ao começar a sala: ${refusal}`);
  const members = room.members.map((member) => ({ ...member, seat: shuffled.findIndex((entry) => entry.member === member.id) }));
  const game = newGame(room.seed, seats);
  const opened: Room = { ...room, phase: "playing", members, seats, game, log: openingTurnLog(game), seq: 0, turnClock: null, autoTurns: [] };
  return progress(opened, game, game, [], now, "start");
}

// ---------------------------------------------------------------------------------------------------------------------
// Entradas

const withMember = (room: Room, id: string, change: (member: Member) => Member): Room => ({
  ...room,
  members: room.members.map((member) => (member.id === id ? change(member) : member)),
});

const reply = (to: string, message: ServerMessage): Outgoing => ({ to, message });
const errorTo = (room: Room, to: string, code: ErrorCode): ReduceResult => ({ room, outbox: [reply(to, { v, type: "error", code })] });

function nameRefusal(room: Room, name: string): RoomRefusal | null {
  if (name === "") return "empty_name";
  if (name.length > onlineConfig.nameMaxLength) return "name_too_long";
  if (room.members.some((member) => nameKey(member.name) === nameKey(name))) return "duplicate_name";
  return null;
}

/** Próximo anfitrião depois de `from` na ordem de entrada (de preferência conectado). */
function nextHost(members: readonly Member[], from: string): string | null {
  const start = members.findIndex((member) => member.id === from);
  const others = [...members.slice(start + 1), ...members.slice(0, Math.max(0, start))].filter((member) => member.id !== from);
  return (others.find((member) => member.connected) ?? others[0])?.id ?? null;
}

function close(room: Room, reason: CloseReason): ReduceResult {
  const closed: Room = { ...room, phase: "closed", closedReason: reason, turnClock: null };
  return { room: closed, outbox: toConnected(room, () => ({ v, type: "closed", reason })) };
}

function removeMember(room: Room, id: string): Room {
  const members = room.members.filter((member) => member.id !== id);
  const host = room.host === id ? nextHost(room.members, id) : room.host;
  return { ...room, members, host };
}

/**
 * "Jogar de novo": a sala volta ao saguão com os mesmos humanos que continuam conectados (quem caiu ou saiu da partida
 * perde o lugar), sem lugares sorteados, e com uma semente nova para a próxima partida. `host`: quem pediu (o anfitrião
 * da partida, que pode ser o substituto de um anfitrião que caiu) passa a ser o anfitrião do saguão.
 */
function backToLobby(room: Room, seed: number, now: number, host: string): ReduceResult {
  const members = room.members
    .filter((member) => member.connected && !member.left)
    .map((member): Member => ({ ...member, seat: null, left: false, recent: [] }));
  const next: Room = { ...room, phase: "lobby", seed: seed >>> 0, lobbyAt: now, endedAt: null, host, members, seats: null, game: null, log: null, seq: 0, turnClock: null, autoTurns: [] };
  return { room: next, outbox: lobbyBroadcast(next) };
}

/** Semente da partida seguinte quando o transporte não mandou uma (derivada da anterior, num fluxo próprio). */
const derivedSeed = (seed: number) => nextRandom((seed ^ 0x6e6f7661) >>> 0);

function onMessage(room: Room, member: Member, message: ClientMessage, now: number, seed?: number): ReduceResult {
  const isHost = room.host === member.id;
  const fail = (code: ErrorCode): ReduceResult => errorTo(room, member.id, code);
  switch (message.type) {
    case "hello":
      return sameContentVersion(message.contentVersion, room.contentVersion) ? same(room) : { room, outbox: [reply(member.id, { v, type: "outdated" })] };
    case "options": {
      if (room.phase !== "lobby") return fail("wrong_phase");
      if (!isHost) return fail("not_host");
      const next = { ...room, clock: message.clock };
      return { room: next, outbox: lobbyBroadcast(next) };
    }
    case "kick": {
      if (room.phase !== "lobby") return fail("wrong_phase");
      if (!isHost) return fail("not_host");
      const target = room.members[message.member];
      if (!target || target.id === member.id) return fail("bad_target");
      const next = removeMember(room, target.id);
      return { room: next, outbox: [...(target.connected ? [reply(target.id, { v, type: "kicked" })] : []), ...lobbyBroadcast(next)] };
    }
    case "start":
      if (room.phase !== "lobby") return fail("wrong_phase");
      if (!isHost) return fail("not_host");
      if (room.members.length < onlineConfig.minHumans) return fail("not_enough_humans");
      return startGame(room, now);
    case "leave": {
      if (room.phase === "lobby") {
        const next = removeMember(room, member.id);
        if (next.members.length === 0) return close(next, "empty");
        return { room: next, outbox: lobbyBroadcast(next) };
      }
      if (room.phase !== "playing" || member.left) return same(room);
      const next = withMember(room, member.id, (current) => ({ ...current, left: true, since: now }));
      const game = next.game!;
      if (game.turn === member.seat) return progress(next, game, game, [], now, "update");
      return { room: next, outbox: refresh(next, now) };
    }
    case "ready": {
      const clock = room.turnClock;
      if (room.phase !== "playing" || !clock || clock.player !== member.seat || clock.readyAt !== null) return same(room);
      const next = { ...room, turnClock: { ...clock, readyAt: now } };
      return { room: next, outbox: refresh(next, now) };
    }
    case "act":
      return onAct(room, member, message.id, message.action, now);
    case "again":
      if (room.phase !== "ended") return fail("wrong_phase");
      if (matchHost(room) !== member.id) return fail("not_host");
      return backToLobby(room, seed ?? derivedSeed(room.seed), now, member.id);
  }
}

function onAct(room: Room, member: Member, id: string, action: Extract<ClientMessage, { type: "act" }>["action"], now: number): ReduceResult {
  const seen = member.recent.find((entry) => entry.id === id);
  if (seen) return { room, outbox: [reply(member.id, seen.reply)] };
  if ((room.phase !== "playing" && room.phase !== "ended") || member.seat === null || !room.game) return errorTo(room, member.id, "wrong_phase");
  const remember = (target: Room, message: ServerMessage): Room =>
    withMember(target, member.id, (current) => ({ ...current, recent: [...current.recent, { id, reply: message }].slice(-onlineConfig.recentActions) }));
  const rejected = (reason: string, target = room, outbox: readonly Outgoing[] = []): ReduceResult => {
    const message: ServerMessage = { v, type: "rejected", id, reason };
    return { room: remember(target, message), outbox: [...outbox, reply(member.id, message)] };
  };
  if (member.left) return rejected("left");
  const game = room.game;
  const deadline = turnDeadline(room);
  if (room.phase === "playing" && game.turn === member.seat && deadline !== null && now >= deadline) {
    const expired = onTick(room, now);
    if (expired.room && expired.room !== room) return rejected("not_your_turn", expired.room, expired.outbox);
  }
  const result = step(game, { ...action, by: member.seat });
  if (result.state === game) {
    const refusal = result.events.find((event): event is Extract<GameEvent, { reason: unknown }> => "reason" in event);
    if (refusal) return rejected(String(refusal.reason));
    const message: ServerMessage = { v, type: "accepted", id, seq: room.seq };
    return { room: remember(room, message), outbox: [reply(member.id, message)] };
  }
  const message: ServerMessage = { v, type: "accepted", id, seq: room.seq + 1 };
  return progress(remember(room, message), game, result.state, result.events, now, "update", [reply(member.id, message)]);
}

function onTick(room: Room, now: number): ReduceResult {
  if (room.phase === "closed") return same(room);
  if (now - room.createdAt >= onlineConfig.roomLifetimeMs) return close(room, "lifetime");
  if (room.phase === "lobby") {
    if (now - room.lobbyAt >= onlineConfig.lobbyExpireMs) return close(room, "expired");
    const host = room.members.find((member) => member.id === room.host);
    if (host && !host.connected && now - host.since >= onlineConfig.hostHandoffMs) {
      const next = nextHost(room.members, host.id);
      const candidate = room.members.find((member) => member.id === next);
      if (candidate && candidate.connected) {
        const moved = { ...room, host: candidate.id };
        return { room: moved, outbox: lobbyBroadcast(moved) };
      }
    }
    return same(room);
  }
  if (room.phase === "ended") return room.endedAt !== null && now - room.endedAt >= onlineConfig.endedKeepMs ? close(room, "expired") : same(room);
  // Partida: sem nenhum humano conectado, a partida espera (nada joga sozinho) até fechar.
  if (!anyoneConnected(room)) {
    const emptySince = Math.max(...room.members.map((member) => member.since));
    return now - emptySince >= onlineConfig.noHumanCloseMs ? close(room, "abandoned") : same(room);
  }
  const game = room.game!;
  if (game.phase !== "playing") return same(room);
  const span = clockSpan(room);
  if (span && span.deadline !== null && now >= span.deadline && span.deadline < dropDeadline(room)) {
    const finished = finishTurn(game, game.turn);
    return progress(room, game, finished.state, finished.events, now, "update", [], game.turn);
  }
  if (autoSeats(room, now).includes(game.turn)) return progress(room, game, game, [], now, "update");
  const clock = room.turnClock;
  if (span && span.limit !== null && clock && clock.readyAt === null && !clock.graceElapsed && now >= span.start) {
    const next: Room = { ...room, turnClock: { ...clock, graceElapsed: true } };
    return { room: next, outbox: refresh(next, now) };
  }
  return same(room);
}

/**
 * A transição da sala: puro e determinístico (a mesma sala e as mesmas entradas dão as mesmas saídas). Uma entrada que
 * não vale devolve a sala idêntica (com `refusal` em criar e entrar, ou um `error` para quem mandou).
 */
export function roomReduce(room: Room | null, input: RoomInput, now: number): ReduceResult {
  if (input.type === "create") {
    if (room) return same(room, "room_exists");
    const name = normalizeName(input.name);
    const empty: Room = {
      code: input.code,
      phase: "lobby",
      seed: input.seed >>> 0,
      contentVersion: currentContentVersion(),
      createdAt: now,
      lobbyAt: now,
      endedAt: null,
      closedReason: null,
      host: input.member,
      clock: onlineConfig.defaultClock,
      members: [],
      seats: null,
      game: null,
      log: null,
      seq: 0,
      turnClock: null,
      autoTurns: [],
    };
    const refusal = nameRefusal(empty, name);
    if (refusal) return same(null, refusal);
    return { room: { ...empty, members: [newMember(input.member, name, now)] }, outbox: [] };
  }
  if (!room) return same(null, "no_room");
  if (input.type === "tick") return onTick(room, now);
  const member = room.members.find((candidate) => candidate.id === input.member);
  if (input.type === "join") {
    if (member) return same(room);
    if (room.phase !== "lobby") return same(room, "wrong_phase");
    if (room.members.length >= onlineConfig.seats) return same(room, "room_full");
    const name = normalizeName(input.name);
    const refusal = nameRefusal(room, name);
    if (refusal) return same(room, refusal);
    const next = { ...room, members: [...room.members, newMember(input.member, name, now)] };
    return { room: next, outbox: lobbyBroadcast(next) };
  }
  if (!member) return same(room, "not_in_room");
  if (room.phase === "closed") return input.type === "connect" ? { room, outbox: [reply(member.id, { v, type: "closed", reason: room.closedReason ?? "expired" })] } : same(room);
  switch (input.type) {
    case "connect": {
      // Uma reconexão pode chegar antes do callback de um prazo que já venceu.
      const deadline = turnDeadline(room);
      const expired = room.phase === "playing" && !member.connected && member.seat === room.game?.turn && deadline !== null && now >= deadline
        ? onTick(room, now)
        : same(room);
      const currentRoom = expired.room ?? room;
      if (currentRoom.phase === "closed") return expired;
      const next = withMember(currentRoom, member.id, (current) => ({ ...current, connected: true, since: current.connected ? current.since : now }));
      const self = snapshotFor(next, member.id, now);
      const others = refresh(next, now).filter((entry) => entry.to !== member.id);
      return { room: next, outbox: [...expired.outbox, ...(self ? [reply(member.id, self)] : []), ...others] };
    }
    case "disconnect": {
      if (!member.connected) return same(room);
      const next = withMember(room, member.id, (current) => ({ ...current, connected: false, since: now }));
      return { room: next, outbox: refresh(next, now) };
    }
    case "message": {
      const parsed = decodeClientMessage(input.text);
      if (!parsed.ok) return { room, outbox: [reply(member.id, parsed.error === "outdated" ? { v, type: "outdated" } : { v, type: "error", code: "bad_message" })] };
      return onMessage(room, member, parsed.message, now, input.seed);
    }
  }
}

function newMember(id: string, name: string, now: number): Member {
  return { id, name, connected: false, since: now, seat: null, left: false, recent: [] };
}

/** O próximo momento em que um `tick` pode mudar a sala, ou `null`. Prazos vencidos são tratados imediatamente. */
export function nextDeadline(room: Room, now: number): number | null {
  if (room.phase === "closed") return null;
  const times: number[] = [room.createdAt + onlineConfig.roomLifetimeMs];
  if (room.phase === "lobby") {
    times.push(room.lobbyAt + onlineConfig.lobbyExpireMs);
    const host = room.members.find((member) => member.id === room.host);
    if (host && !host.connected && room.members.some((member) => member.connected)) times.push(host.since + onlineConfig.hostHandoffMs);
  }
  if (room.phase === "ended" && room.endedAt !== null) times.push(room.endedAt + onlineConfig.endedKeepMs);
  if (room.phase === "playing") {
    if (!anyoneConnected(room)) times.push(Math.max(...room.members.map((member) => member.since)) + onlineConfig.noHumanCloseMs);
    else {
      // Lugares fora da vez serão considerados quando o jogo avançar.
      const deadline = turnDeadline(room);
      if (deadline !== null) times.push(deadline);
      const span = clockSpan(room);
      if (span?.deadline != null && room.turnClock?.readyAt === null && !room.turnClock.graceElapsed) times.push(span.start);
    }
  }
  return Math.max(now, Math.min(...times));
}
