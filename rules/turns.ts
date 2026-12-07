import balance from "../content/balance.json";
import type { GameEvent, GameState, PlayerKind, PlayerState, TravelMode, WeatherId, WeekSummary } from "./types";

// Gravação dos turnos: uma lista de passos (andar, abrir o lugar, escolher a ação, resultado, banco, evento, encerrar)
// montada a partir dos eventos que as regras já devolvem. Não muda nenhuma regra nem o RNG: só lê eventos. TS puro e
// serializável (só dados simples), para a interface reproduzir a vez de outro jogador e para servir a um online futuro.

type Of<T extends GameEvent["type"]> = Extract<GameEvent, { type: T }>;

/** Um passo da vez de um jogador, na ordem em que aconteceu. */
export type TurnStep =
  /** Deslocamento de `from` até `to` com o meio usado (`sameBuilding`: elevador da torre). */
  | { readonly kind: "travel"; readonly from: string; readonly to: string; readonly mode: TravelMode; readonly sameBuilding: boolean; readonly hours: number; readonly fare: number | null }
  /** O menu do lugar abre (antes da primeira ação ou operação do banco naquele lugar). */
  | { readonly kind: "open"; readonly placeId: string }
  /** A ação escolhida no menu. */
  | { readonly kind: "choose"; readonly placeId: string; readonly actionId: string; readonly jobId: string | null }
  /** O que a ação fez (o evento das regras, com as variações reais). */
  | { readonly kind: "result"; readonly event: Of<"ActionDone"> }
  /** Operação no banco. */
  | { readonly kind: "bank"; readonly event: Of<"BankDone"> }
  /** Resposta ao evento pessoal da semana. */
  | { readonly kind: "event"; readonly event: Of<"EventChosen"> }
  /** Fim da vez. */
  | { readonly kind: "end"; readonly placeId: string };

/** A vez inteira de um jogador numa semana. */
export interface TurnRecord {
  readonly player: number;
  readonly name: string;
  readonly kind: PlayerKind;
  readonly week: number;
  readonly weather: WeatherId;
  /** Onde a vez começou (o boneco parte daqui). */
  readonly startPlaceId: string;
  readonly steps: readonly TurnStep[];
  /**
   * Verdadeiro na versão pública da vez de um humano: sem dinheiro (mão, banco, dívida, tarifas), sem geladeira e sem o
   * evento pessoal. É a única versão que a interface mostra a outro humano.
   */
  readonly masked: boolean;
}

/** Contadores de um jogador num momento (base do resumo "desde a sua última vez"). Privado: só o dono vê. */
export interface PlayerMark {
  readonly cash: number;
  readonly bank: number;
  readonly debt: number;
  readonly health: number;
  readonly education: number;
  readonly happiness: number;
  readonly stress: number;
}

export const markKeys = ["cash", "bank", "debt", "health", "education", "happiness", "stress"] as const;
export type MarkKey = (typeof markKeys)[number];

/** Quem está na partida, como a gravação precisa: nome, humano ou bot e onde está agora. */
interface LogSeat {
  readonly name: string;
  readonly kind: PlayerKind;
}

/**
 * Estado da gravação (serializável). `open` é a vez em andamento; `last` guarda a última vez completa de cada jogador;
 * `history` e `weeks` são o registro recente (vezes completas e resumos de semana), numerados por `seq` para saber o que
 * aconteceu desde um momento. `marks` guarda, por jogador, os contadores e o `seq` do fim da última vez dele.
 */
export interface TurnLog {
  readonly seats: readonly LogSeat[];
  readonly week: number;
  readonly weather: WeatherId;
  readonly places: readonly string[];
  readonly open: TurnRecord | null;
  readonly last: readonly (TurnRecord | null)[];
  readonly seq: number;
  readonly history: readonly { readonly seq: number; readonly turn: TurnRecord }[];
  readonly weeks: readonly { readonly seq: number; readonly summary: WeekSummary; readonly next: WeatherId | null }[];
  readonly marks: readonly ({ readonly seq: number; readonly mark: PlayerMark } | null)[];
}

/** Quantas vezes e semanas o registro recente guarda (o suficiente para uma rodada inteira e uma virada). */
const HISTORY = 8;
const WEEKS = 2;

export function markOf(player: Pick<PlayerState, MarkKey>): PlayerMark {
  return { cash: player.cash, bank: player.bank, debt: player.debt, health: player.health, education: player.education, happiness: player.happiness, stress: player.stress };
}

/** Gravação nova a partir de um estado (cada jogador onde está agora, sem histórico). */
export function newTurnLog(game: GameState): TurnLog {
  return {
    seats: game.players.map((player) => ({ name: player.name, kind: player.kind })),
    week: game.week,
    weather: game.weather,
    places: game.players.map((player) => player.placeId),
    open: null,
    last: game.players.map(() => null),
    seq: 0,
    history: [],
    weeks: [],
    marks: game.players.map(() => null),
  };
}

/**
 * Gravação do começo da partida: todos no lugar inicial, na semana 1. Serve para gravar a vez dos bots que jogam antes
 * do primeiro humano (o estado recebido pode ser o de depois deles).
 */
export function openingTurnLog(game: GameState): TurnLog {
  const log = newTurnLog(game);
  return { ...log, week: 1, places: log.places.map(() => balance.startPlaceId) };
}

function begin(log: TurnLog, player: number): TurnRecord {
  const seat = log.seats[player];
  return { player, name: seat.name, kind: seat.kind, week: log.week, weather: log.weather, startPlaceId: log.places[player], steps: [], masked: false };
}

/** Passos que o lugar ainda precisa abrir antes de uma ação ali (o menu abre uma vez por chegada). */
function opened(turn: TurnRecord, placeId: string): readonly TurnStep[] {
  for (let index = turn.steps.length - 1; index >= 0; index--) {
    const step = turn.steps[index];
    if (step.kind === "travel") return step.to === placeId ? [{ kind: "open", placeId }] : [];
    if (step.kind === "open") return step.placeId === placeId ? [] : [{ kind: "open", placeId }];
  }
  return [{ kind: "open", placeId }];
}

/**
 * Junta os eventos de uma jogada à gravação. `before` é o estado ANTES da jogada (opcional): com ele, quem encerra a
 * própria vez ganha a marca dos contadores daquele momento. Devolve a gravação nova e as vezes que terminaram agora.
 * Recusas não entram (não mudam nada).
 */
export function logTurns(log: TurnLog, events: readonly GameEvent[], before?: GameState | null): { readonly log: TurnLog; readonly finished: readonly TurnRecord[] } {
  let state = log;
  const finished: TurnRecord[] = [];
  const add = (player: number, ...steps: TurnStep[]) => {
    const turn = state.open && state.open.player === player ? state.open : begin(state, player);
    let next = turn;
    for (const step of steps) {
      // O banco é um lugar só: a operação acontece onde o jogador está.
      const prefix = step.kind === "choose" ? opened(next, step.placeId) : step.kind === "bank" ? opened(next, state.places[player]) : [];
      next = { ...next, steps: [...next.steps, ...prefix, step] };
    }
    state = { ...state, open: next };
  };
  for (const event of events) {
    switch (event.type) {
      case "Walked":
        add(event.player, { kind: "travel", from: event.from, to: event.to, mode: event.mode ?? "foot", sameBuilding: event.sameBuilding === true, hours: event.hours, fare: event.fare ?? null });
        state = { ...state, places: state.places.map((place, index) => (index === event.player ? event.to : place)) };
        break;
      case "ActionDone":
        add(event.player, { kind: "choose", placeId: event.placeId, actionId: event.actionId, jobId: event.jobId ?? null }, { kind: "result", event });
        break;
      case "BankDone":
        add(event.player, { kind: "bank", event });
        break;
      case "EventChosen":
        add(event.player, { kind: "event", event });
        break;
      case "TurnEnded": {
        add(event.player, { kind: "end", placeId: state.places[event.player] });
        const turn = state.open!;
        const seq = state.seq + 1;
        const mark = before && before.turn === event.player ? { seq, mark: markOf(before.players[event.player]) } : state.marks[event.player];
        finished.push(turn);
        state = {
          ...state,
          open: null,
          seq,
          last: state.last.map((entry, index) => (index === event.player ? turn : entry)),
          history: [...state.history, { seq, turn }].slice(-HISTORY),
          marks: state.marks.map((entry, index) => (index === event.player ? mark : entry)),
        };
        break;
      }
      case "WeekEnded": {
        const seq = state.seq + 1;
        state = { ...state, seq, weeks: [...state.weeks, { seq, summary: event.summary, next: null }].slice(-WEEKS) };
        break;
      }
      case "WeekStarted":
        state = {
          ...state,
          week: event.week,
          weather: event.weather,
          weeks: state.weeks.map((entry, index) => (index === state.weeks.length - 1 && entry.next === null ? { ...entry, next: event.weather } : entry)),
        };
        break;
      default:
        break;
    }
  }
  return { log: state, finished };
}

const hideMoney = <T extends { readonly money: number; readonly fridge: number; readonly meals: number }>(deltas: T): T => ({ ...deltas, money: 0, fridge: 0, meals: 0 });

/**
 * Um passo como outro jogador pode vê-lo, para mandar a vez de um humano aos outros passo a passo (online ao vivo).
 * Bot: o passo igual (nada de um bot é segredo). Humano: os lugares, os deslocamentos e as ações continuam; somem o
 * dinheiro (mão, banco, dívida, valores do banco e tarifas), o estoque da geladeira e as refeições. O evento pessoal da
 * semana some inteiro (`null`: o passo não vai a ninguém). É a mesma máscara de `publicTurn`, que a usa por dentro.
 */
export function publicStep(step: TurnStep, kind: PlayerKind): TurnStep | null {
  if (kind === "bot") return step;
  switch (step.kind) {
    case "travel":
      return { ...step, fare: null };
    case "result":
      return { kind: "result", event: { ...step.event, deltas: hideMoney(step.event.deltas) } };
    case "bank":
      return { kind: "bank", event: { ...step.event, amount: 0, cash: 0, bank: 0, debt: 0 } };
    case "event":
      return null;
    default:
      return step;
  }
}

/**
 * A vez como outro jogador pode vê-la: cada passo por `publicStep` (bot: igual; humano: sem dinheiro, geladeira,
 * refeições e evento pessoal, que nem o placar mostra).
 */
export function publicTurn(turn: TurnRecord): TurnRecord {
  if (turn.kind === "bot" || turn.masked) return turn;
  const steps = turn.steps.flatMap((step): TurnStep[] => {
    const shown = publicStep(step, turn.kind);
    return shown ? [shown] : [];
  });
  return { ...turn, steps, masked: true };
}

/** A última vez de cada outro jogador, já na versão pública (para o placar e o "Ver turno de X"). */
export function lastTurnsFor(log: TurnLog, viewer: number): readonly TurnRecord[] {
  return log.last.flatMap((turn, index) => (turn && index !== viewer ? [publicTurn(turn)] : []));
}

/** Uma variação de contador do próprio jogador desde a última vez dele. */
export interface MarkChange {
  readonly key: MarkKey;
  readonly before: number;
  readonly after: number;
}

/** O que aconteceu com um jogador desde o fim da última vez dele (só para ele, depois de confirmar a passagem). */
export interface CatchUp {
  readonly player: number;
  /** Viradas de semana no meio (com a parte deste jogador: cobranças, fome, juros, aluguel…). */
  readonly weeks: readonly { readonly week: number; readonly next: WeatherId | null; readonly row: WeekSummary["players"][number] }[];
  /** Contadores que mudaram (mão, banco, dívida, atributos). */
  readonly changes: readonly MarkChange[];
  /** O que os outros fizeram no meio, na versão pública. */
  readonly turns: readonly TurnRecord[];
}

/**
 * Resumo "desde a sua última vez" de `player`, com o estado atual dele. `null` se ainda não houve uma vez anterior (a
 * primeira vez da partida) ou se nada aconteceu.
 */
export function catchUpFor(log: TurnLog, player: number, now: Pick<PlayerState, MarkKey>): CatchUp | null {
  const since = log.marks[player];
  if (!since) return null;
  const current = markOf(now);
  const changes = markKeys.flatMap((key): MarkChange[] => (current[key] !== since.mark[key] ? [{ key, before: since.mark[key], after: current[key] }] : []));
  const weeks = log.weeks.flatMap((entry) => {
    if (entry.seq <= since.seq) return [];
    const row = entry.summary.players.find((candidate) => candidate.player === player);
    return row ? [{ week: entry.summary.week, next: entry.next, row }] : [];
  });
  const turns = log.history.flatMap((entry) => (entry.seq > since.seq && entry.turn.player !== player ? [publicTurn(entry.turn)] : []));
  if (changes.length === 0 && weeks.length === 0 && turns.length === 0) return null;
  return { player, weeks, changes, turns };
}
