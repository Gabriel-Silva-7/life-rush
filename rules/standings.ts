import balance from "../content/balance.json";
import { moneyOf } from "./core";
import { scoreCategories, scoreCategoriesFor, scoreOf } from "./score";
import type { PlayerState, ScoreBreakdown } from "./types";

// Placar provisório no meio da partida. É o único ponto em que a ordem da última semana e a tela "Última chance" leem
// a pontuação (categorias de content/scoring.json, pela própria `scoreOf`).

const limits = balance.limits;

/** Uma parcela da pontuação: o id da categoria e quantos pontos ela soma (o desconto entra negativo). */
export interface ScorePart {
  readonly id: string;
  readonly points: number;
}

export interface Standing {
  readonly player: number;
  readonly name: string;
  readonly score: number;
  /** As parcelas da pontuação, na ordem em que a pontuação as define. */
  readonly parts: readonly ScorePart[];
  /** 1 = líder. Sem empates: o desempate já foi aplicado. */
  readonly rank: number;
}

/**
 * Parcelas da pontuação a partir do detalhamento, na ordem das categorias (`content/scoring.json`). Só as categorias
 * ativas entram; a penalidade de Estresse já vem negativa.
 */
export function scoreParts(breakdown: ScoreBreakdown): readonly ScorePart[] {
  return scoreCategories.filter((category) => category.active).map((category) => ({ id: category.id, points: breakdown[category.id] }));
}

/**
 * Placar provisório, do líder ao último. Desempate: mais dinheiro (mão mais banco, menos dívida), depois mais Saúde,
 * depois a posição em `tiebreak` (uma ordem dos lugares; quem aparece antes fica à frente). Sem `tiebreak`, a ordem
 * dos lugares.
 */
export function standingsOf(players: readonly PlayerState[], tiebreak: readonly number[] = players.map((_, index) => index), weeks?: number): readonly Standing[] {
  const rows = players.map((player, index) => {
    const { score, breakdown } = scoreOf(player, weeks);
    return { index, player, score, parts: scoreParts(breakdown), seat: tiebreak.indexOf(index) };
  });
  rows.sort(
    (a, b) =>
      b.score - a.score ||
      moneyOf(b.player) - moneyOf(a.player) ||
      b.player.health - a.player.health ||
      a.seat - b.seat,
  );
  return rows.map((row, position) => ({ player: row.index, name: row.player.name, score: row.score, parts: row.parts, rank: position + 1 }));
}

/** Quanto uma categoria ainda pode render a um jogador: o que soma hoje, o teto e o ganho de um passo típico. */
export interface ScoreRoom {
  readonly id: string;
  /** Pontos de hoje (a penalidade entra negativa). */
  readonly points: number;
  /** Pontos da categoria no melhor caso (o teto da categoria; 0 na penalidade). */
  readonly ceiling: number;
  /** Quanto ainda cabe: `ceiling - points` (nunca negativo). */
  readonly room: number;
  /**
   * Um passo típico (`step`: +$100, +10 no atributo, −10 de Estresse, cumprir o objetivo) e quantos pontos ele daria
   * agora; `null` nas categorias sem passo típico (Carreira, Casa, Pontualidade, Papel, Pet).
   */
  readonly step: { readonly amount: number; readonly points: number } | null;
}

type Probe = { readonly amount: number; readonly step: (p: PlayerState) => PlayerState };

const attributeProbe = (key: "health" | "education" | "happiness"): Probe => ({
  amount: 10,
  step: (p) => ({ ...p, [key]: Math.min(limits.attribute.max, p[key] + 10) }),
});

/** Passo típico das categorias que o têm. As contas passam pela própria `scoreOf`. */
const probes: Readonly<Record<string, Probe>> = {
  money: { amount: 100, step: (p) => ({ ...p, cash: p.cash + 100 }) },
  health: attributeProbe("health"),
  education: attributeProbe("education"),
  happiness: attributeProbe("happiness"),
  missions: { amount: 1, step: (p) => ({ ...p, objective: { ...p.objective, done: true } }) },
  stress: { amount: 10, step: (p) => ({ ...p, stress: Math.max(limits.attribute.min, p.stress - 10) }) },
};

/** O que cada categoria da pontuação ainda pode render ao jogador (na ordem das categorias). */
export function scoreRoomOf(player: PlayerState, weeks?: number): readonly ScoreRoom[] {
  const categories = scoreCategoriesFor(weeks);
  const parts = scoreParts(scoreOf(player, weeks).breakdown);
  const partOf = (p: PlayerState, id: string) => scoreParts(scoreOf(p, weeks).breakdown).find((part) => part.id === id)?.points ?? 0;
  return parts.map(({ id, points }) => {
    const category = categories.find((row) => row.id === id);
    const ceiling = category?.penalty ? 0 : Math.max(points, category?.max ?? points);
    const probe = probes[id];
    const step = probe ? { amount: probe.amount, points: partOf(probe.step(player), id) - points } : null;
    return { id, points, ceiling, room: Math.max(0, ceiling - points), step };
  });
}
