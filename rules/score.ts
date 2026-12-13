import { chapterOf, defaultWeeks } from "./duration";
import { objectivesCompleted } from "./objectives";
import scoring from "../content/scoring.json";
import { moneyOf } from "./core";
import { jobById } from "./jobs";
import { usableEquipment } from "./living";
import { petPoints } from "./pets";
import { rolePoints } from "./roles";
import type { EquipmentId, GameResult, HousingTier, PlayerResult, PlayerState, ScoreBreakdown, ScoreCategoryId } from "./types";

// Pontuação por categoria. Puro e portável: só lê o jogador e content/scoring.json. Toda conta é inteira e arredonda
// para baixo; cada categoria para no próprio teto.

const defs = scoring.categories;

function scoreCategoryMax(id: ScoreCategoryId, weeks = defaultWeeks): number {
  if (id === "money" || id === "missions") return maxOf[id] * chapterOf(weeks);
  return maxOf[id];
}

export const scoreMoneyCap = (weeks = defaultWeeks): number => scoreCategoryMax("money", weeks) / defs.money.points * defs.money.per;

export function scoreCategoriesFor(weeks = defaultWeeks): readonly ScoreCategory[] {
  if (weeks === defaultWeeks) return scoreCategories;
  return scoreCategories.map((category) => {
    const max = scoreCategoryMax(category.id, weeks);
    if (category.id === "money") {
      return { ...category, max, how: `1 ponto a cada $${defs.money.per} que você tem (em mão + no banco − dívida), até ${max} pontos ($${scoreMoneyCap(weeks).toLocaleString("pt-BR")}).` };
    }
    if (category.id === "missions") return { ...category, max, how: `${defs.missions.objective} pontos por objetivo secreto cumprido, um por capítulo.` };
    return category;
  });
}

/** Uma categoria como o placar e a tela "Como se ganha" a mostram. */
export interface ScoreCategory {
  readonly id: ScoreCategoryId;
  readonly label: string;
  /** Texto de "Como se ganha". */
  readonly how: string;
  /** Teto que vale hoje (0 se a categoria ainda não existe no jogo). Na penalidade, o desconto máximo. */
  readonly max: number;
  /** Pontos da categoria que ainda não existem no jogo (aparecem como "em breve" e ficam fora do total possível). */
  readonly soon: number;
  readonly active: boolean;
  /** Desconta do total em vez de somar. */
  readonly penalty: boolean;
}

export const scoreCategoryIds = scoring.order as readonly ScoreCategoryId[];

type CategoryDef = (typeof defs)[ScoreCategoryId];

/**
 * A categoria como o placar a mostra. Inativa, vale 0 e todo o teto fica "em breve". Em Missões, enquanto as missões
 * globais não existem, só o objetivo secreto conta no teto.
 */
export function categoryOf(id: ScoreCategoryId, def: CategoryDef = defs[id], globalsActive: boolean = defs.missions.globalsActive): ScoreCategory {
  const active = def.active;
  const penalty = "penalty" in def && def.penalty === true;
  const { objective, perGlobal, globals } = defs.missions;
  const max = !active ? 0 : id === "missions" ? Math.min(def.max, objective + (globalsActive ? perGlobal * globals : 0)) : def.max;
  return { id, label: def.label, how: def.how, max, soon: def.max - max, active, penalty };
}

export const scoreCategories: readonly ScoreCategory[] = scoreCategoryIds.map((id) => categoryOf(id));

/** Soma dos tetos das categorias ativas que somam pontos (a penalidade fica de fora). */
export function possibleScoreOf(categories: readonly ScoreCategory[]): number {
  return categories.reduce((sum, category) => sum + (category.penalty ? 0 : category.max), 0);
}

/** Total possível que a tela mostra. */
export const possibleScore = possibleScoreOf(scoreCategories);

const maxOf = Object.fromEntries(scoreCategories.map((category) => [category.id, category.max])) as Record<ScoreCategoryId, number>;

const cap = (points: number, max: number) => Math.min(max, Math.max(0, points));

/** `points` a cada `per` inteiros de `value`, até `max`. */
const steps = (value: number, per: number, points: number, max: number) => cap(Math.floor(Math.max(0, value) / per) * points, max);

/** Itens de casa que o jogador tem (os bens da Loja de móveis). */
export function homeItemCount(player: Pick<PlayerState, "equipment">): number {
  return (Object.keys(player.equipment) as EquipmentId[]).filter((id) => player.equipment[id]).length;
}

/** Nível do cargo atual (0 sem emprego). */
export function careerLevel(player: Pick<PlayerState, "job">): number {
  return player.job ? jobById(player.job.jobId)?.level ?? 0 : 0;
}

/** Aluguéis pagos em dia na partida (pagos em casa ou cobrados na virada sem multa). */
export function rentOnTimeCount(player: Pick<PlayerState, "rentOnTime">): number {
  return Number.isInteger(player.rentOnTime) && player.rentOnTime > 0 ? player.rentOnTime : 0;
}

/**
 * Pontos de Casa: a moradia de agora mais os itens de casa que valem hoje (bloqueados pelo despejo não contam). Sem-teto
 * conta 0.
 */
function homePoints(player: PlayerState): number {
  const { housing: byTier, perItem, itemsMax } = defs.home;
  if (player.housing.homeless) return 0;
  const items = (Object.values(usableEquipment(player)) as boolean[]).filter(Boolean).length;
  return (byTier[player.housing.tier as HousingTier] ?? 0) + Math.min(itemsMax, items * perItem);
}

/** Pontos de cada categoria. A penalidade de Estresse vem negativa (ou zero); o total é a soma de tudo. */
export function breakdownOf(player: PlayerState, weeks = defaultWeeks): ScoreBreakdown {
  const { money, health, education, happiness, career, punctuality, missions, role, pet, stress } = defs;
  const promoted = player.job?.promoted === true && careerLevel(player) > 0;
  return {
    money: steps(moneyOf(player), money.per, money.points, scoreCategoryMax("money", weeks)),
    health: steps(player.health, health.per, health.points, maxOf.health),
    education: steps(player.education, education.per, education.points, maxOf.education),
    happiness: steps(player.happiness, happiness.per, happiness.points, maxOf.happiness),
    career: cap(careerLevel(player) * career.perLevel + (promoted ? career.promotion : 0), maxOf.career),
    home: cap(homePoints(player), maxOf.home),
    punctuality: punctuality.active ? cap(rentOnTimeCount(player) * punctuality.perRent, maxOf.punctuality) : 0,
    missions: cap(objectivesCompleted(player.objective) * missions.objective, scoreCategoryMax("missions", weeks)),
    role: role.active ? cap(rolePoints(player), maxOf.role) : 0,
    pet: pet.active ? cap(petPoints(player), maxOf.pet) : 0,
    stress: -steps(player.stress - stress.threshold, stress.per, stress.points, maxOf.stress) || 0,
  };
}

export function totalOf(breakdown: ScoreBreakdown): number {
  return scoreCategoryIds.reduce((sum, id) => sum + breakdown[id], 0);
}

/** Pontuação do jogador agora: total e detalhamento por categoria. */
export function scoreOf(player: PlayerState, weeks = defaultWeeks): { readonly score: number; readonly breakdown: ScoreBreakdown } {
  const breakdown = breakdownOf(player, weeks);
  return { score: totalOf(breakdown), breakdown };
}

/**
 * Ranking com desempate: maior pontuação, mais objetivos cumpridos, mais dinheiro, mais saúde e
 * menor índice de turno.
 */
export function rankPlayers(players: readonly PlayerState[], weeks = defaultWeeks): GameResult {
  const rows = players.map((player, index) => {
    const { score, breakdown } = scoreOf(player, weeks);
    return { index, player, score, breakdown };
  });
  rows.sort(
    (a, b) =>
      b.score - a.score ||
      objectivesCompleted(b.player.objective) - objectivesCompleted(a.player.objective) ||
      moneyOf(b.player) - moneyOf(a.player) ||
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
    ...(weeks === defaultWeeks ? {} : { objectivesDone: objectivesCompleted(row.player.objective) }),
    rank: position + 1,
  }));
  return { ranking, winner: ranking[0].player };
}
