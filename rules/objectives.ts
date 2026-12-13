import balance from "../content/balance.json";
import { moneyOf } from "./core";
import { drawBelow, nextRandom } from "./rng";
import type { ObjectiveId, PlayerState } from "./types";

export const objectiveIds: readonly ObjectiveId[] = ["sage", "bonvivant", "saver"];

export type ObjectiveTarget = "education" | "happiness" | "money";

export interface ObjectiveDef {
  readonly label: string;
  readonly attribute: ObjectiveTarget;
  readonly threshold: number;
  readonly text: string;
}

export const objectiveDefs: Readonly<Record<ObjectiveId, ObjectiveDef>> = balance.objectives.types as Record<
  ObjectiveId,
  ObjectiveDef
>;

/** Participantes que a partida aceita: um por tipo de objetivo e UM a mais, que repete (ver `assignObjectives`). */
export const maxObjectiveHolders = objectiveIds.length + 1;

/**
 * Sal da escolha do tipo repetido: um fluxo próprio, derivado só da semente, para a repetição não depender nem da
 * sequência principal do RNG nem de um lugar fixo. É constante de implementação (como o multiplicador do PRNG), não
 * conteúdo de jogo.
 */
const REPEAT_SALT = 0x6f1d5b2d;

/**
 * Qual dos três primeiros jogadores o 4º repete (0, 1 ou 2): derivado da SEMENTE por um fluxo independente (semente
 * xor sal, dois passos de aquecimento e uma amostra em [0, 3)). Não usa nem avança o `rngState` principal, então o
 * clima, os eventos e o sorteio dos três primeiros objetivos não mudam por causa dele; e, como o embaralhamento já
 * decidiu quem tem qual tipo, escolher o jogador equivale a escolher o tipo, por semente e sem lugar fixo.
 */
function repeatedHolder(seed: number): number {
  const warm = nextRandom(nextRandom((seed ^ REPEAT_SALT) >>> 0));
  return drawBelow(warm, objectiveIds.length).value;
}

/**
 * Sorteio dos objetivos (2 amostras do PRNG, antes da semana 1): embaralhamento de Fisher–Yates dos três tipos. Os três
 * primeiros jogadores recebem os três tipos, distintos (spec de design). A partida tem 4 participantes, então o 4º
 * repete exatamente UM dos três tipos, escolhido pela semente (`repeatedHolder`),
 * sem gastar amostra do RNG principal. Com 3 jogadores ou menos o resultado é o de sempre.
 */
export function assignObjectives(rngState: number, count: number): { readonly ids: readonly ObjectiveId[]; readonly rngState: number } {
  if (count > maxObjectiveHolders) throw new Error("Há jogadores demais: só um objetivo pode se repetir.");
  const pool = [...objectiveIds];
  let state = rngState;
  for (let i = pool.length - 1; i >= 1; i--) {
    const draw = drawBelow(state, i + 1);
    state = draw.rngState;
    [pool[i], pool[draw.value]] = [pool[draw.value], pool[i]];
  }
  const repeated = pool[repeatedHolder(rngState)];
  return { ids: Array.from({ length: count }, (_, player) => (player < pool.length ? pool[player] : repeated)), rngState: state };
}

/** Atributo-alvo (o bot ganha +5 de peso nele a partir da semana 4). */
export function objectiveTarget(id: ObjectiveId): ObjectiveTarget {
  return objectiveDefs[id].attribute;
}

export function objectiveValue(player: PlayerState): number {
  const { attribute } = objectiveDefs[player.objective.id];
  return attribute === "money" ? moneyOf(player) - (player.objective.chapter?.startMoney ?? 0) : player[attribute];
}

export function objectiveMet(player: PlayerState): boolean {
  return objectiveValue(player) >= objectiveDefs[player.objective.id].threshold;
}

export function objectivesCompleted(objective: PlayerState["objective"]): number {
  return (objective.chapter?.completed ?? 0) + Number(objective.done);
}
