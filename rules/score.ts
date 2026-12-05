import balance from "../content/balance.json";
import { clamp } from "./core";
import type { GameResult, PlayerResult, PlayerState, ScoreBreakdown } from "./types";

/** Os pesos em centésimos são inteiros. A divisão arredonda cada categoria para baixo. */
function weighted(points: number, weight: number): number {
  return Math.floor(points * weight / 100);
}

/** Pontuação final provisória: quatro categorias mais o objetivo, menos o desconto do estresse. */
export function scoreOf(player: PlayerState): { readonly score: number; readonly breakdown: ScoreBreakdown } {
  const { moneyCap, moneyDivisor, weights, stress } = balance.score;
  const { threshold, divisor } = stress;
  const breakdown: ScoreBreakdown = {
    money: weighted(Math.floor(clamp(player.money, 0, moneyCap) / moneyDivisor), weights.money),
    health: weighted(player.health, weights.health),
    education: weighted(player.education, weights.education),
    happiness: weighted(player.happiness, weights.happiness),
    objective: player.objective.done ? balance.objectives.bonus : 0,
    stressPenalty: Math.floor(Math.max(0, player.stress - threshold) / divisor),
  };
  const { money, health, education, happiness, objective, stressPenalty } = breakdown;
  return { score: money + health + education + happiness + objective - stressPenalty, breakdown };
}

/**
 * Ranking com desempate documentado: maior pontuação; depois quem cumpriu o objetivo; depois mais dinheiro;
 * depois mais saúde; por fim o menor índice de turno (o humano vem antes dos bots).
 */
export function rankPlayers(players: readonly PlayerState[]): GameResult {
  const rows = players.map((player, index) => {
    const { score, breakdown } = scoreOf(player);
    return { index, player, score, breakdown };
  });
  rows.sort(
    (a, b) =>
      b.score - a.score ||
      Number(b.player.objective.done) - Number(a.player.objective.done) ||
      b.player.money - a.player.money ||
      b.player.health - a.player.health ||
      a.index - b.index,
  );
  const ranking: PlayerResult[] = rows.map((row, position) => ({
    player: row.index,
    name: row.player.name,
    kind: row.player.kind,
    score: row.score,
    breakdown: row.breakdown,
    objectiveDone: row.player.objective.done,
    rank: position + 1,
  }));
  return { ranking, winner: ranking[0].player };
}
