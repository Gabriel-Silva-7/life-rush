import data from "../../content/replay.json";
import type { Action, CatchUp, GameEvent, GameView, PlayerView, TurnRecord, TurnStep } from "../../rules";
import type { AutoTurn, ClockView, SeatView, ServerMessage } from "../../rules/online";

// A partida online do lado do cliente: o que o aparelho guarda é SÓ o que o servidor mandou (a própria `GameView`, os
// passos mascarados da vez dos outros, a vez inteira dos bots, o "desde a sua última vez" e os dados da sala). Nada aqui
// roda regra de jogo nem prevê resultado: as intenções saem por `act` e a tela espera a `view` nova. TS puro, sem DOM.

/** Uma vez de outro jogador na fila do espectador: cresce passo a passo até `done`. */
export interface LiveTurn {
  readonly record: TurnRecord;
  readonly done: boolean;
}

/** Uma intenção mandada ao servidor e ainda sem resposta. */
export interface SentAction {
  readonly id: string;
  readonly action: Action;
}

export interface MatchState {
  readonly seq: number;
  /** O lugar deste aparelho na partida. */
  readonly you: number;
  /** Lugar do anfitrião (quem pode pedir "Jogar de novo"); `null` se ele saiu da sala. */
  readonly host: number | null;
  readonly view: GameView;
  readonly seats: readonly SeatView[];
  readonly clock: ClockView | null;
  /**
   * Vezes dos outros que o espectador ainda não viu até o fim, na ordem em que chegaram. A primeira é a que passa
   * agora; `step` é o passo dela que está na tela.
   */
  readonly queue: readonly LiveTurn[];
  readonly step: number;
  /** A última vez completa de cada outro jogador (para "Últimas jogadas"). */
  readonly recent: readonly TurnRecord[];
  /** "Desde a sua última vez": chega quando a vez deste lugar começa; some ao fechar. */
  readonly catchUp: CatchUp | null;
  /** Último lote de passos da própria vez (retorno e caminhada). `n` sobe a cada lote. */
  readonly own: { readonly n: number; readonly events: readonly GameEvent[]; readonly before: PlayerView } | null;
  /** O que a tela da vez mostra como "última jogada": os eventos da própria jogada ou a recusa dela. */
  readonly shown: { readonly n: number; readonly events: readonly GameEvent[] };
  readonly pending: SentAction | null;
  /** A última recusa do servidor a uma intenção deste aparelho (só ele a vê). */
  readonly refusal: { readonly n: number; readonly reason: string; readonly event: GameEvent | null } | null;
  /** Última semana cujo resumo já foi fechado neste aparelho. */
  readonly seenWeek: number;
}

/** O estado do cliente: a partida (depois da primeira tela) e as vezes de bots que chegaram antes dela. */
export interface MatchBox {
  readonly match: MatchState | null;
  readonly early: readonly TurnRecord[];
}

export const emptyMatch: MatchBox = { match: null, early: [] };

export type MatchInput =
  | { readonly kind: "message"; readonly message: ServerMessage }
  /** O aparelho mandou uma intenção (`act`). */
  | { readonly kind: "sent"; readonly id: string; readonly action: Action }
  /** A intenção não saiu (conexão fechada): nada fica esperando resposta. */
  | { readonly kind: "unsent"; readonly id: string }
  /** O espectador viu mais um passo. */
  | { readonly kind: "advance" }
  /** O espectador pulou para o estado atual (sem pedir nada ao servidor). */
  | { readonly kind: "skip" }
  /** O resumo da semana `week` foi fechado. */
  | { readonly kind: "seen"; readonly week: number }
  | { readonly kind: "catchUpSeen" }
  /** A sala voltou ao saguão ("Jogar de novo") ou a conexão foi refeita do zero. */
  | { readonly kind: "reset" };

/** Depois de quanto tempo sem resposta o botão escolhido mostra "enviando…". */
export const SENDING_AFTER_MS = 300;

/** Quantos passos atrás o espectador acelera e para qual velocidade (content/replay.json). */
export const liveCatchUp: { readonly after: number; readonly speed: number } = data.live;

// ---------------------------------------------------------------------------------------------------------------------
// Leitura

/** Quantos passos já chegaram e o espectador ainda não viu. */
export function stepsBehind(match: Pick<MatchState, "queue" | "step">): number {
  return match.queue.reduce((sum, turn) => sum + turn.record.steps.length, 0) - match.step;
}

/** O passo que o espectador vê agora, ou `null` (nada novo: espera a próxima jogada). */
export function currentStep(match: Pick<MatchState, "queue" | "step">): TurnStep | null {
  return match.queue[0]?.record.steps[match.step] ?? null;
}

/** Velocidade do replay ao vivo: a escolhida, ou a de alcançar quando o espectador ficou mais de N passos atrás. */
export function liveSpeed(behind: number, chosen: number): number {
  return behind > liveCatchUp.after ? Math.max(chosen, liveCatchUp.speed) : chosen;
}

/** É a vez deste aparelho (partida em andamento). */
export const isMyTurn = (match: Pick<MatchState, "view" | "you">) => match.view.phase === "playing" && match.view.turn === match.you;

/** O resumo da semana que acabou de fechar ainda não foi visto aqui. */
export const summaryDue = (match: Pick<MatchState, "view" | "seenWeek">) =>
  match.view.phase === "playing" && match.view.lastSummary !== null && match.view.lastSummary.week > match.seenWeek;

/** O nome de quem teve a vez jogada pelo automático (caiu ou saiu), como aparece no placar e nas jogadas. */
export const autoName = (name: string) => `${name} (automático)`;

/** O selo de presença de um lugar humano: `null` = conectado e jogando (ou bot). */
export function presenceOf(seat: SeatView | undefined): "left" | "auto" | "away" | null {
  if (!seat || seat.kind !== "human") return null;
  if (seat.left) return "left";
  if (seat.auto) return "auto";
  return seat.connected === false ? "away" : null;
}

/** Marca a vez como jogada pelo automático (no nome de quem a jogou), uma vez só. */
function markAuto(record: TurnRecord, auto: boolean): TurnRecord {
  if (!auto || record.name.endsWith(autoName(""))) return record;
  return { ...record, name: autoName(record.name) };
}

const autoIn = (turns: readonly AutoTurn[], record: TurnRecord) => turns.some((turn) => turn.player === record.player && turn.week === record.week);

/** Os lugares de bot (o selo "bot" no resumo e no placar). */
export const botSeats = (seats: readonly SeatView[]): readonly number[] => seats.flatMap((seat, index) => (seat.kind === "bot" ? [index] : []));

// ---------------------------------------------------------------------------------------------------------------------
// Conversões (só leitura do que chegou)

/** Os passos da própria vez como os eventos que a tela já sabe mostrar (caminhada, retorno da ação, banco, evento). */
export function ownEvents(steps: readonly TurnStep[], player: number): GameEvent[] {
  return steps.flatMap((step): GameEvent[] => {
    switch (step.kind) {
      case "travel":
        return [{
          type: "Walked",
          player,
          from: step.from,
          to: step.to,
          hours: step.hours,
          ...(step.mode !== "foot" ? { mode: step.mode } : {}),
          ...(step.sameBuilding ? { sameBuilding: true as const } : {}),
          ...(step.fare ? { fare: step.fare } : {}),
        }];
      case "result":
      case "bank":
      case "event":
        return [step.event];
      default:
        return [];
    }
  });
}

/**
 * A recusa do servidor como o evento de recusa que a tela já sabe explicar ("Nada mudou. …"), montado a partir da
 * intenção que este aparelho mandou e do motivo devolvido. `null` quando a recusa não é do motor (ex.: saiu da partida).
 */
export function rejectionEvent(action: Action, reason: string, player: number): GameEvent | null {
  const why = reason as never;
  switch (action.type) {
    case "Walk":
      return { type: "WalkRejected", player, to: action.to, reason: why, ...(action.mode && action.mode !== "foot" ? { mode: action.mode } : {}), ...(action.pay ? { pay: action.pay } : {}) };
    case "DoAction":
      return { type: "ActionRejected", player, placeId: action.placeId, actionId: action.actionId, reason: why, ...(action.params ? { jobId: action.params.jobId } : {}) };
    case "Bank":
      return { type: "BankRejected", player, op: action.op, amount: action.amount, reason: why };
    case "ChooseEvent":
      return { type: "EventRejected", player, eventId: action.eventId, optionIndex: action.optionIndex, reason: why };
    case "EndWeek":
      return { type: "EndWeekRejected", player, reason: why };
    case "ChooseRole":
      return { type: "RoleRejected", player, roleId: action.roleId, reason: why };
    case "Prank":
      return { type: "PrankRejected", player, target: action.target, effect: action.effect, reason: why, ...(action.placeId ? { placeId: action.placeId } : {}) };
    case "BuyInsurance":
      return { type: "InsuranceRejected", player, reason: why };
    case "ResolveFine":
      return { type: "FineRejected", player, reason: why };
    case "CloseRentNotice":
      return { type: "RentNoticeRejected", player, reason: why };
    default:
      return null;
  }
}

/** Texto curto de uma recusa que não vem do motor (o servidor da sala). */
export function roomRefusalText(reason: string): string {
  switch (reason) {
    case "left":
      return "Você saiu da partida: o automático joga por você até o fim.";
    case "not_your_turn":
      return "Não é a sua vez.";
    default:
      return "O servidor recusou a jogada. Nada mudou.";
  }
}

/** A intenção como vai pelo fio: sem `by` (o servidor usa o lugar da conexão). */
export function intentOf(action: Action): Action {
  const { by, ...rest } = action as Action & { readonly by?: number };
  void by;
  return rest as Action;
}

let idCounter = 0;

/** `id` de uma intenção (idempotência no servidor): curto, único neste aparelho e sem informação do jogo. */
export function newActionId(random: () => number = Math.random): string {
  idCounter = (idCounter + 1) % 1_000_000;
  return `a${Math.floor(random() * 36 ** 8).toString(36)}${idCounter.toString(36)}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Transições

/** Tira da frente da fila as vezes que acabaram e já foram vistas até o último passo. */
function settle(queue: readonly LiveTurn[], step: number): { readonly queue: readonly LiveTurn[]; readonly step: number } {
  let rest = queue;
  let at = step;
  while (rest.length > 0 && rest[0].done && at >= rest[0].record.steps.length) {
    rest = rest.slice(1);
    at = 0;
  }
  return { queue: rest, step: at };
}

/** Guarda a vez completa como a última de quem a jogou. */
function remember(recent: readonly TurnRecord[], turn: TurnRecord): readonly TurnRecord[] {
  return [...recent.filter((entry) => entry.player !== turn.player), turn].sort((left, right) => left.player - right.player);
}

/**
 * Recebe passos novos da vez de outro jogador (a vez nasce na fila com o primeiro passo que chega). `auto`: estes passos
 * foram jogados pelo automático, e a vez fica marcada.
 */
function withSteps(match: MatchState, player: number, week: number, steps: readonly TurnStep[], done: boolean, auto: boolean): MatchState {
  const index = match.queue.findIndex((turn) => !turn.done && turn.record.player === player && turn.record.week === week);
  const seat = match.seats[player];
  const base: TurnRecord = index >= 0
    ? match.queue[index].record
    : {
        player,
        name: seat?.name ?? match.view.players[player]?.name ?? "",
        kind: seat?.kind ?? "human",
        week,
        weather: match.view.weather,
        // Os passos chegam antes da `view` nova: onde o jogador está agora é onde a vez dele começou.
        startPlaceId: match.view.players[player]?.placeId ?? match.view.placeId,
        steps: [],
        masked: (seat?.kind ?? "human") === "human",
      };
  const record: TurnRecord = markAuto({ ...base, steps: [...base.steps, ...steps] }, auto);
  const entry: LiveTurn = { record, done };
  const queue = index >= 0 ? match.queue.map((turn, at) => (at === index ? entry : turn)) : [...match.queue, entry];
  return { ...match, ...settle(queue, match.step), recent: done ? remember(match.recent, record) : match.recent };
}

function fromGame(box: MatchBox, message: Extract<ServerMessage, { type: "game" }>): MatchState {
  const previous = box.match;
  const fresh = message.reason !== "update" || previous === null;
  const base = {
    seq: message.seq,
    you: message.you,
    host: message.host,
    view: message.view,
    seats: message.seats,
    clock: message.clock,
  };
  const autoTurns = message.autoTurns ?? [];
  const caught = (message.catchUp?.turns ?? []).map((turn) => markAuto(turn, autoIn(autoTurns, turn)));
  const catchUp = message.catchUp ? { ...message.catchUp, turns: caught } : null;
  if (!fresh) return { ...previous, ...base, catchUp: catchUp ?? previous.catchUp };
  // Começo da partida (com as vezes dos bots que abriram a semana) ou volta à sala no meio dela (com a vez até ali).
  const queue: LiveTurn[] = message.reason === "start" ? box.early.map((record) => ({ record, done: true })) : [];
  if (message.live && message.live.player !== message.you) queue.push({ record: markAuto(message.live, autoIn(autoTurns, message.live)), done: false });
  const recent = [...box.early, ...caught].reduce(remember, [] as readonly TurnRecord[]);
  return {
    ...base,
    ...settle(queue, 0),
    recent,
    catchUp,
    own: null,
    shown: { n: 0, events: [] },
    pending: null,
    refusal: null,
    // Quem volta à sala não revê um resumo antigo; quem acabou de começar não tem resumo.
    seenWeek: previous?.seenWeek ?? (message.reason === "welcome" ? (message.view.lastSummary?.week ?? 0) : 0),
  };
}

function onMessage(box: MatchBox, message: ServerMessage): MatchBox {
  const match = box.match;
  switch (message.type) {
    case "game":
      return { match: fromGame(box, message), early: [] };
    case "turn":
      if (!match) return { ...box, early: [...box.early, message.turn] };
      return { match: { ...match, ...settle([...match.queue, { record: message.turn, done: true }], match.step), recent: remember(match.recent, message.turn) }, early: [] };
    case "steps": {
      if (!match) return box;
      if (message.player !== match.you) return { ...box, match: withSteps(match, message.player, message.week, message.steps, message.done, message.auto === true) };
      // A própria vez (passos completos): o retorno e a caminhada; a `view` nova chega logo depois.
      const events = ownEvents(message.steps, match.you);
      const n = Math.max(match.own?.n ?? 0, match.shown.n) + 1;
      return { ...box, match: { ...match, own: { n, events, before: match.view.player }, shown: { n, events } } };
    }
    case "accepted":
      if (!match || match.pending?.id !== message.id) return box;
      return { ...box, match: { ...match, pending: null } };
    case "rejected": {
      if (!match || match.pending?.id !== message.id) return box;
      const event = rejectionEvent(match.pending.action, message.reason, match.you);
      const n = Math.max(match.own?.n ?? 0, match.shown.n) + 1;
      return {
        ...box,
        match: { ...match, pending: null, refusal: { n, reason: message.reason, event }, shown: event ? { n, events: [event] } : match.shown },
      };
    }
    default:
      return box;
  }
}

/** A transição do estado do cliente: só o que o servidor mandou e o que o próprio aparelho fez na tela. */
export function matchReduce(box: MatchBox, input: MatchInput): MatchBox {
  const match = box.match;
  switch (input.kind) {
    case "message":
      return onMessage(box, input.message);
    case "reset":
      return emptyMatch;
    case "sent":
      return match ? { ...box, match: { ...match, pending: { id: input.id, action: input.action } } } : box;
    case "unsent":
      return match && match.pending?.id === input.id ? { ...box, match: { ...match, pending: null } } : box;
    case "advance":
      return match && currentStep(match) ? { ...box, match: { ...match, ...settle(match.queue, match.step + 1) } } : box;
    case "skip": {
      if (!match) return box;
      // Fica só a vez em andamento (se houver), já no último passo que chegou.
      const open = match.queue.filter((turn) => !turn.done).slice(-1);
      return { ...box, match: { ...match, queue: open, step: open[0]?.record.steps.length ?? 0 } };
    }
    case "seen":
      return match ? { ...box, match: { ...match, seenWeek: Math.max(match.seenWeek, input.week) } } : box;
    case "catchUpSeen":
      return match ? { ...box, match: { ...match, catchUp: null } } : box;
  }
}
