// Textos da última semana: o aviso de abertura e a tela "Última chance". TS puro, testado. As regras dão os números
// (placar provisório, o que cada categoria ainda rende); aqui eles viram frases.
import type { ChanceMove, LastChance, ObjectiveProgress, ScoreRoom, Standing } from "../rules";
import { findOffer, objectiveDefs, scoreCategories } from "../rules";
import { placeLabel } from "./describe";
import type { LabelResolver } from "./describe";
import { objectiveText } from "./flow";

export const finalWeekBanner = "ÚLTIMA SEMANA!";
export const finalWeekTitle = "Última chance";

/** Nome de cada categoria da pontuação: o rótulo de content/scoring.json (Missões aparece como o objetivo secreto). */
const categoryNames: Readonly<Record<string, string>> = {
  ...Object.fromEntries(scoreCategories.map((category) => [category.id, category.label])),
  missions: "Objetivo secreto",
};

export const categoryName = (id: string): string => categoryNames[id] ?? id;

/** Número com o sinal de menos tipográfico: −16 (não -16). */
export const scoreText = (n: number): string => (n < 0 ? `−${Math.abs(n)}` : `${n}`);
const points = (n: number) => `${scoreText(n)} ${n === 1 || n === -1 ? "ponto" : "pontos"}`;

/** Valor do objetivo na unidade dele: dinheiro com $, atributos como número. */
function objectiveValue(objective: ObjectiveProgress, value: number): string {
  if (objectiveDefs[objective.id].attribute !== "money") return `${value}`;
  return value < 0 ? `−$${Math.abs(value)}` : `$${value}`;
}

/** O que o passo típico de cada categoria quer dizer em palavras. */
function stepText(id: string, amount: number): string {
  switch (id) {
    case "money":
      return `+$${amount}`;
    case "stress":
      return `−${amount} de Estresse`;
    case "missions":
      return "cumprir o objetivo";
    default:
      return `+${amount} de ${categoryName(id)}`;
  }
}

/** Uma linha do que ainda rende pontos: a categoria, quanto vale hoje e quanto ainda cabe. */
export interface ChanceLine {
  readonly id: string;
  readonly name: string;
  readonly now: string;
  readonly hint: string;
}

/** Frases do que ainda vale ponto para quem vê, na ordem da pontuação. */
export function chanceLines(room: readonly ScoreRoom[], objective: ObjectiveProgress | null): readonly ChanceLine[] {
  return room.map((row) => {
    const name = categoryName(row.id);
    if (row.id === "stress") {
      return {
        id: row.id,
        name,
        now: row.points < 0 ? `${points(row.points)} hoje` : "sem desconto hoje",
        hint: row.room > 0 && row.step ? `${stepText(row.id, row.step.amount)} devolve ${points(row.step.points)} (até ${points(row.room)}).` : "Mantenha o Estresse baixo até o fim.",
      };
    }
    if (row.id === "missions") {
      const bonus = row.step?.points ?? row.ceiling;
      const goal = objective ? objectiveText(objective.id).label : null;
      const progress = objective
        ? objective.met
          ? `Já cumprido (${objectiveValue(objective, objective.current)} de ${objectiveValue(objective, objective.threshold)}): mantenha até o fim da semana para ganhar +${bonus}.`
          : `${goal}: ${objectiveValue(objective, objective.current)} de ${objectiveValue(objective, objective.threshold)}. Cumprido no fim da semana vale +${bonus}.`
        : `Cumprido no fim da semana vale +${bonus}.`;
      return { id: row.id, name, now: row.points > 0 ? `${points(row.points)} hoje` : "conta no fim da semana", hint: progress };
    }
    if (!row.step) return { id: row.id, name, now: `${points(row.points)} hoje`, hint: row.room > 0 ? `Teto de ${points(row.ceiling)}.` : "Já no máximo." };
    return {
      id: row.id,
      name,
      now: `${points(row.points)} hoje`,
      hint: row.room > 0 ? `${stepText(row.id, row.step.amount)} ≈ +${points(row.step.points)}; ainda cabem ${points(row.room)}.` : "Já no máximo.",
    };
  });
}

/** Uma ação sugerida: “Estudar (Universidade): +8 pontos” (sem horas: o tempo fica escondido). */
export function moveText(move: ChanceMove, labelOf?: LabelResolver): string {
  const offer = findOffer(move.placeId, move.actionId, move.jobId);
  const name = offer?.label ?? move.actionId;
  return `${name} (${placeLabel(move.placeId, labelOf)}): +${points(move.points)}`;
}

export const movesNote = "Pela prévia de cada ação agora (viagem a pé, dinheiro e efeitos), no pior caso quando o resultado é sorteado.";

/** Quem joga em que posição na semana: "1º Ana, 2º Bot Zen…". */
export function orderText(order: readonly number[], nameOf: (player: number) => string): string {
  return order.map((player, position) => `${position + 1}º ${nameOf(player)}`).join(", ");
}

/** Frase do placar: "1º · Ana · 212 pontos". */
export function standingText(row: Standing): string {
  return `${row.rank}º · ${row.name} · ${points(row.score)}`;
}

export const lastChanceNote = "Placar provisório: a pontuação de cada um se o jogo acabasse agora. O objetivo secreto só conta na checagem do fim da semana.";
export const orderNote = "Nesta semana joga primeiro quem lidera; quem está em último joga por último.";

export type { LastChance };
