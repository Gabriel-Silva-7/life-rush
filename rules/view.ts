import balance from "../content/balance.json";
import { weatherExtra } from "./core";
import type { GameResult, GameState, ObjectiveId, PlayerKind, PlayerState, Stats, WeatherId, WeekSummary } from "./types";

/** Jogador como os outros o veem: números públicos do placar. Nunca o objetivo. */
export interface PublicPlayer extends Stats {
  readonly index: number;
  readonly name: string;
  readonly kind: PlayerKind;
  readonly placeId: string;
  readonly hospitalCount: number;
  readonly debt: boolean;
  readonly active: boolean;
}

/** O jogador projetado para si mesmo: tudo menos o objetivo (que vem em `GameView.objective`) e o que é interno. */
export type PlayerView = Omit<PlayerState, "objective" | "recentEvents">;

export interface ObjectiveView {
  readonly id: ObjectiveId;
}

/**
 * Projeção do estado para um jogador (contrato: `viewFor`). As vistas só leem isto.
 * Esconde: o objetivo dos outros (sempre) e o próprio antes da semana de revelação; o evento pendente dos outros.
 * `player`, `placeId`, `hours` e `week` espelham o jogador projetado para quem só quer o essencial.
 */
export interface GameView {
  readonly week: number;
  readonly weeks: number;
  readonly phase: GameState["phase"];
  readonly turn: number;
  readonly viewer: number;
  /**
   * Tela dividida entre vários humanos (hot-seat, fim de jogo): o resultado é de todos. Sem `(você)`, sem o objetivo
   * do espectador (nem o próprio: depois do fim ele ficaria visível para os outros).
   */
  readonly shared: boolean;
  /** É a vez do jogador projetado e nada o impede de agir (sem evento pendente, partida em andamento). */
  readonly canAct: boolean;
  readonly weather: WeatherId;
  readonly weatherExtra: number;
  readonly placeId: string;
  readonly hours: number;
  readonly player: PlayerView;
  readonly players: readonly PublicPlayer[];
  readonly objective: ObjectiveView | null;
  readonly pendingEvent: string | null;
  readonly lastSummary: WeekSummary | null;
  readonly result: GameResult | null;
}

export function viewFor(state: GameState, viewer: number, options: { readonly shared?: boolean } = {}): GameView {
  const shared = options.shared === true;
  const me = state.players[viewer];
  const { objective, recentEvents, ...player } = me;
  void objective;
  void recentEvents;
  const revealed = !shared && me.objective.revealed && state.week >= balance.objectives.revealWeek;
  return {
    week: state.week,
    weeks: balance.weeks,
    phase: state.phase,
    turn: state.turn,
    viewer,
    shared,
    canAct: state.phase === "playing" && state.turn === viewer && me.pendingEvent === null,
    weather: state.weather,
    weatherExtra: weatherExtra(state.weather),
    placeId: me.placeId,
    hours: me.hours,
    player,
    players: state.players.map((other, index) => ({
      index,
      name: other.name,
      kind: other.kind,
      placeId: other.placeId,
      money: other.money,
      health: other.health,
      education: other.education,
      happiness: other.happiness,
      stress: other.stress,
      hospitalCount: other.hospitalCount,
      debt: other.debt,
      active: state.phase === "playing" && state.turn === index,
    })),
    objective: revealed ? { id: me.objective.id } : null,
    pendingEvent: me.pendingEvent,
    lastSummary: state.lastSummary,
    result: state.result,
  };
}
