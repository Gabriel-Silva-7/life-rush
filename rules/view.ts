import { defaultWeeks, weekInChapter } from "./duration";
import balance from "../content/balance.json";
import { moneyOf, weatherExtra } from "./core";
import { lastChanceOf } from "./lastChance";
import type { LastChance } from "./lastChance";
import { prankShop } from "./sabotage";
import type { PrankShop } from "./sabotage";
import { scoreOf } from "./score";
import type { GameResult, GameState, ObjectiveId, PetId, PlayerKind, PlayerState, RoleId, ScoreBreakdown, Stats, WeatherId, WeekSummary } from "./types";

/** Jogador como os outros o veem: números públicos do placar. Nunca o objetivo. */
/** `money` é o dinheiro total (mão mais banco, menos dívida), o mesmo número da pontuação. */
export interface PublicPlayer extends Stats {
  readonly index: number;
  readonly name: string;
  /** Retrato (público: todos veem o rosto de todos). */
  readonly portraitId: string;
  readonly kind: PlayerKind;
  readonly placeId: string;
  readonly hospitalCount: number;
  /** O jogador deve ao banco (só o fato; os valores de mão, banco e dívida são privados). */
  readonly inDebt: boolean;
  readonly active: boolean;
  /** Pontuação agora, com o detalhamento por categoria (tudo o que pontua é público). */
  readonly score: number;
  readonly breakdown: ScoreBreakdown;
  /** Papel escolhido (público depois da escolha; os papéis oferecidos nunca aparecem aqui). */
  readonly role: RoleId | null;
  /** Pet de agora (tipo e humor) ou `null`; os pontos de Pet estão no detalhamento. */
  readonly pet: { readonly id: PetId; readonly mood: number } | null;
  /** Quantos pets do jogador já foram morar com a vizinha. */
  readonly petsGone: number;
}

/**
 * O jogador projetado para si mesmo: tudo menos o objetivo (que vem em `GameView.objective`) e o que é interno. O
 * papel vem inteiro (oferta, escolha e progresso): é do próprio jogador.
 */
export type PlayerView = Omit<PlayerState, "objective" | "recentEvents">;

export interface ObjectiveView {
  readonly id: ObjectiveId;
  readonly startMoney?: number;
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
  /** Ordem do turno da semana (índices dos jogadores, do primeiro ao último a jogar). Pública. */
  readonly order: readonly number[];
  readonly viewer: number;
  /**
   * Tela dividida entre vários humanos (hot-seat, fim de jogo): o resultado é de todos. Sem `(você)`, sem o objetivo
   * do espectador (nem o próprio: depois do fim ele ficaria visível para os outros).
   */
  readonly shared: boolean;
  /** É a vez do jogador projetado e nada o impede de agir (sem evento pendente nem multa por decidir, partida em andamento). */
  readonly canAct: boolean;
  readonly weather: WeatherId;
  readonly weatherExtra: number;
  /** Manchete do jornal desta semana (pública, a mesma para todos); `null` = sem manchete. */
  readonly news: string | null;
  readonly placeId: string;
  readonly hours: number;
  readonly player: PlayerView;
  readonly players: readonly PublicPlayer[];
  readonly objective: ObjectiveView | null;
  /**
   * Papéis oferecidos quando o jogador projetado ainda precisa escolher o seu (é a vez dele e a partida tem papéis);
   * `null` fora disso. Só o próprio jogador vê a oferta.
   */
  readonly roleChoice: readonly RoleId[] | null;
  readonly pendingEvent: string | null;
  /**
   * A Banca do Zoeiro do ponto de vista do jogador projetado (preço final e motivo de cada recusa por alvo, e o
   * seguro); `null` na tela dividida e fora da vez dele.
   */
  readonly prankShop: PrankShop | null;
  readonly lastSummary: WeekSummary | null;
  readonly result: GameResult | null;
  /** Só na última semana, com a partida em andamento: placar provisório e o que ainda rende pontos a quem vê. */
  readonly lastChance: LastChance | null;
}

export function viewFor(state: GameState, viewer: number, options: { readonly shared?: boolean } = {}): GameView {
  const shared = options.shared === true;
  const me = state.players[viewer];
  const { objective, recentEvents, ...player } = me;
  void objective;
  void recentEvents;
  const revealed = !shared && me.objective.revealed && weekInChapter(state.week) >= balance.objectives.revealWeek;
  return {
    week: state.week,
    weeks: state.weeks ?? defaultWeeks,
    phase: state.phase,
    turn: state.turn,
    order: state.order,
    viewer,
    shared,
    canAct: state.phase === "playing" && state.turn === viewer && me.pendingEvent === null && !me.prank.fineDue,
    weather: state.weather,
    weatherExtra: weatherExtra(state.weather),
    news: state.phase === "playing" ? state.news : null,
    placeId: me.placeId,
    hours: me.hours,
    player,
    players: state.players.map((other, index) => ({
      index,
      ...scoreOf(other, state.weeks),
      name: other.name,
      portraitId: other.portraitId,
      kind: other.kind,
      placeId: other.placeId,
      money: moneyOf(other),
      health: other.health,
      education: other.education,
      happiness: other.happiness,
      stress: other.stress,
      hospitalCount: other.hospitalCount,
      inDebt: other.debt > 0,
      active: state.phase === "playing" && state.turn === index,
      role: other.role.id,
      pet: other.pet.id ? { id: other.pet.id, mood: other.pet.mood } : null,
      petsGone: other.pet.gone.length,
    })),
    objective: revealed ? { id: me.objective.id, ...(me.objective.chapter ? { startMoney: me.objective.chapter.startMoney } : {}) } : null,
    roleChoice: !shared && state.phase === "playing" && state.turn === viewer && me.role.id === null && me.role.offer.length > 0 ? me.role.offer : null,
    pendingEvent: me.pendingEvent,
    prankShop: !shared && state.phase === "playing" && state.turn === viewer ? prankShop(state, viewer) : null,
    lastSummary: state.lastSummary,
    result: state.result,
    lastChance: lastChanceOf(state, viewer, revealed),
  };
}
