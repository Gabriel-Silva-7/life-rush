import { offers } from "./catalog";
import type { Offer } from "./catalog";
import { clampAttribute, clampCash } from "./core";
import { actionPreview } from "./preview";
import type { ActionPreview } from "./preview";
import { scoreOf } from "./score";
import { objectiveDefs, objectiveValue } from "./objectives";
import { scoreRoomOf, standingsOf } from "./standings";
import type { ScoreRoom, Standing } from "./standings";
import { isFinalWeek } from "./turnOrder";
import type { GameState, ObjectiveId, PlayerState } from "./types";

// "Última chance": o que a tela da última semana mostra a um jogador. Placar provisório de todos (público) e, só para
// quem vê, o que cada categoria ainda pode render e o andamento do próprio objetivo.

export interface ObjectiveProgress {
  readonly id: ObjectiveId;
  readonly current: number;
  readonly threshold: number;
  readonly met: boolean;
}

export interface LastChance {
  readonly week: number;
  /** Ordem do turno da semana (lugares, do primeiro ao último). */
  readonly order: readonly number[];
  /** Placar provisório no momento, do líder ao último. */
  readonly standings: readonly Standing[];
  /** O que cada categoria ainda pode render a quem vê. Sem o objetivo quando ele não está revelado a quem vê. */
  readonly room: readonly ScoreRoom[];
  /** Andamento do objetivo de quem vê (`null` se não está revelado a ele). */
  readonly objective: ObjectiveProgress | null;
  /** As ações que mais somam pontos agora a quem vê (pela prévia de ação), da melhor para a pior. */
  readonly moves: readonly ChanceMove[];
}

/** Uma ação possível agora e quantos pontos ela somaria (o pior caso, quando o resultado é sorteado). */
export interface ChanceMove {
  readonly placeId: string;
  readonly actionId: string;
  readonly jobId?: string;
  /** Pontos a mais no placar depois da viagem e da ação. */
  readonly points: number;
  /** Horas da viagem mais a ação. */
  readonly hours: number;
}

/** Quantas ações a tela sugere. */
export const chanceMoveCount = 3;

/** O jogador como ficaria depois da prévia: dinheiro, atributos, emprego e bens (o pior caso de cada número). */
function afterPreview(player: PlayerState, offer: Offer, preview: ActionPreview): PlayerState {
  const next: Record<string, unknown> = { ...player, cash: clampCash(player.cash + preview.money.min) };
  for (const change of preview.attributes) next[change.attribute] = clampAttribute(player[change.attribute] + change.delta.min);
  const job = offer.kind === "apply" && offer.job ? { jobId: offer.job, xp: 0, promoted: false } : preview.promotes && player.job ? { ...player.job, promoted: true } : player.job;
  return {
    ...(next as unknown as PlayerState),
    job,
    equipment: offer.unlock ? { ...player.equipment, [offer.unlock]: true } : player.equipment,
    housing: offer.moves ? { ...player.housing, tier: offer.moves } : player.housing,
  };
}

/**
 * As ações que mais somam pontos agora a `viewer`: cada oferta do catálogo passa pela prévia de ação (viagem a pé,
 * horas, dinheiro, efeitos e requisitos, com o clima e a manchete da semana) e o jogador resultante pela própria
 * `scoreOf`. Só entram ações possíveis agora que somam pontos.
 */
export function chanceMoves(state: GameState, viewer: number, count = chanceMoveCount): readonly ChanceMove[] {
  const me = state.players[viewer];
  const base = scoreOf(me, state.weeks).score;
  const moves: ChanceMove[] = [];
  for (const offer of offers) {
    const preview = actionPreview(me, state.weather, offer, { week: state.week, news: state.news });
    if (preview.blocker) continue;
    const points = scoreOf(afterPreview(me, offer, preview), state.weeks).score - base;
    if (points <= 0) continue;
    moves.push({ placeId: offer.placeId, actionId: offer.actionId, ...(offer.kind === "apply" && offer.job ? { jobId: offer.job } : {}), points, hours: preview.totalHours });
  }
  return moves.sort((a, b) => b.points - a.points || a.hours - b.hours).slice(0, count);
}

/**
 * A "Última chance" de `viewer`, ou `null` fora da última semana (ou com a partida encerrada). Com `showObjective`
 * falso o objetivo de quem vê fica de fora (tela dividida, objetivo ainda não revelado).
 */
export function lastChanceOf(state: GameState, viewer: number, showObjective: boolean): LastChance | null {
  if (state.phase !== "playing" || !isFinalWeek(state.week, state.weeks)) return null;
  const me = state.players[viewer];
  const def = objectiveDefs[me.objective.id];
  const current = objectiveValue(me);
  return {
    week: state.week,
    order: state.order,
    standings: standingsOf(state.players, state.order, state.weeks),
    room: scoreRoomOf(me, state.weeks).filter((row) => showObjective || row.id !== "missions"),
    objective: showObjective ? { id: me.objective.id, current, threshold: def.threshold, met: current >= def.threshold } : null,
    moves: chanceMoves(state, viewer),
  };
}
