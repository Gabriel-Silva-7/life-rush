// Dados do HUD de pontuação: quanto cada atributo e o dinheiro valem em pontos, o total, a posição na partida e os
// efeitos ativos. TS puro e portável. Os pontos saem só de `scoreOf` e a posição só de `rankPlayers`: a interface
// nunca calcula ponto por conta própria. Lê só a `GameView` (o placar público e o próprio jogador), para servir também
// ao online, em que o cliente não tem o `GameState`. Se a pontuação mudar de categorias, este é o único arquivo a ajustar.
import balance from "../content/balance.json";
import { jobById, viewFor } from "../rules";
import type { GameState, GameView, PlayerView, ScoreBreakdown } from "../rules";
import { activeEffects, hudStatLabels, rentBadge } from "./hud";
import type { EffectId, RentBadge } from "./hud";

/** Os números em destaque no HUD, nesta ordem. */
export type ScoredKey = "health" | "education" | "happiness" | "career";

export const scoredLabels: Readonly<Record<ScoredKey, string>> = {
  health: hudStatLabels.health,
  education: hudStatLabels.education,
  happiness: hudStatLabels.happiness,
  career: "Carreira",
};

export interface ScoredStat {
  readonly key: ScoredKey;
  readonly label: string;
  /** Valor do atributo (0..100); `null` na carreira, que mostra o cargo em `text`. */
  readonly value: number | null;
  /** Texto curto do valor: o número do atributo ou o cargo atual. */
  readonly text: string;
  /** Pontos que este número rende agora; `null` quando a pontuação não o conta (sem selo). */
  readonly points: number | null;
  /** Mesmo conteúdo do destaque, para leitores de tela. */
  readonly aria: string;
}

export interface HudStanding {
  /** Posição (1 = líder), na ordem de `rankPlayers` (o desempate dela decide os empates). */
  readonly rank: number;
  readonly of: number;
  /** Líder: vantagem sobre o 2º. Demais: distância até o líder. Nunca negativa. */
  readonly gap: number;
  /** "1º lugar, +12 pts à frente" ou "3º lugar, 8 pts atrás do líder". */
  readonly text: string;
}

export interface HudScoreEffect {
  readonly id: EffectId;
  /** Nome curto, visível ao lado do ícone. */
  readonly text: string;
  /** O que o efeito faz agora. */
  readonly detail: string;
}

export interface HudScore {
  readonly player: number;
  readonly stats: readonly ScoredStat[];
  /** Dinheiro total (mão mais banco, menos dívida) e quanto ele rende. */
  readonly money: { readonly points: number; readonly text: string; readonly aria: string };
  /** Desconto do estresse, em pontos positivos (0 = nenhum). */
  readonly stressPenalty: number;
  /** Pontos de Missões já conquistados (o objetivo secreto vale só na checagem final). */
  readonly objective: number;
  readonly total: number;
  readonly standing: HudStanding;
  readonly effects: readonly HudScoreEffect[];
  /** Selo do aluguel (vence, pago, atrasado, despejo, sem-teto); `null` antes do primeiro vencimento. Não pontua. */
  readonly rent: RentBadge | null;
}

/** Pontos de uma categoria, se a pontuação a conta. */
function pointsOf(breakdown: ScoreBreakdown, key: string): number | null {
  const value = (breakdown as unknown as Readonly<Record<string, unknown>>)[key];
  return typeof value === "number" ? value : null;
}

const pts = (n: number) => `${n} ${Math.abs(n) === 1 ? "pt" : "pts"}`;

function careerText(player: Pick<PlayerView, "job">): string {
  const def = player.job ? jobById(player.job.jobId) : undefined;
  if (!player.job || !def) return "Sem emprego";
  return player.job.promoted ? `${def.label} (promovido)` : def.label;
}

function standingText(rank: number, of: number, gap: number): string {
  const place = `${rank}º lugar`;
  if (of <= 1) return place;
  if (rank === 1) return gap === 0 ? `${place}, empatado com o 2º` : `${place}, +${pts(gap)} à frente`;
  return gap === 0 ? `${place}, empatado com o líder` : `${place}, ${pts(gap)} atrás do líder`;
}

/**
 * Placar da projeção, do líder ao último, com o desempate de `rankPlayers`: no fim, o próprio resultado; na partida,
 * pontos, depois dinheiro, Saúde e o menor lugar (o objetivo cumprido só é decidido na checagem final, então ainda não
 * desempata ninguém).
 */
function rankingOf(view: Pick<GameView, "players" | "result">): readonly { readonly player: number; readonly score: number }[] {
  if (view.result) return view.result.ranking;
  return [...view.players].sort((a, b) => b.score - a.score || b.money - a.money || b.health - a.health || a.index - b.index).map((row) => ({ player: row.index, score: row.score }));
}

/** Tudo o que o HUD mostra sobre pontos para o jogador projetado, só com o que a projeção dele traz. */
export function hudScoreFromView(view: Pick<GameView, "viewer" | "player" | "players" | "result"> & Partial<Pick<GameView, "week">>): HudScore {
  const index = view.viewer;
  const player = view.player;
  const { score, breakdown } = view.players[index];
  const ranking = rankingOf(view);
  const row = ranking.findIndex((entry) => entry.player === index);
  const rank = row + 1;
  const gap = rank === 1 ? (ranking.length > 1 ? score - ranking[1].score : 0) : ranking[0].score - score;

  const stats = (["health", "education", "happiness", "career"] as const).map((key): ScoredStat => {
    const label = scoredLabels[key];
    const points = pointsOf(breakdown, key);
    const value = key === "career" ? null : player[key];
    const text = value === null ? careerText(player) : String(value);
    const worth = points === null ? "" : `, vale ${pts(points)}`;
    return { key, label, value, text, points, aria: `${label}: ${text}${value === null ? "" : ` de ${balance.limits.attribute.max}`}${worth}` };
  });
  const money = breakdown.money;

  return {
    player: index,
    stats,
    money: { points: money, text: `= ${pts(money)}`, aria: `Dinheiro vale ${pts(money)}` },
    stressPenalty: -breakdown.stress,
    objective: breakdown.missions,
    total: score,
    standing: { rank, of: ranking.length, gap: Math.max(0, gap), text: standingText(rank, ranking.length, Math.max(0, gap)) },
    effects: activeEffects(player).map((effect) => ({ id: effect.id, text: effect.label, detail: effect.detail })),
    rent: rentBadge(player, view.week),
  };
}

/** O mesmo HUD a partir do estado inteiro (hot-seat e testes): é `hudScoreFromView` da projeção de `index`. */
export function hudScoreOf(state: GameState, index: number): HudScore {
  return hudScoreFromView(viewFor(state, index));
}
