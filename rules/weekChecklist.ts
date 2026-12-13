import balance from "../content/balance.json";
import { rentOf, rentPayable } from "./rent";
import type { Housing, PlayerState } from "./types";

// O que falta na semana de UM jogador (TS puro, sem efeito): cada item vem de uma checagem pequena e isolada, que só
// lê o estado. Serve ao botão de encerrar a semana (resumo curto) e à pergunta antes de encerrar. Nada aqui cobra,
// paga ou muda o jogo; as consequências continuam sendo as da virada (`maintain`).

/** O que a lista precisa ler do jogador (vale para o estado completo e para a projeção da interface). */
export type ChecklistPlayer = Pick<PlayerState, "hours" | "mealsThisWeek" | "leisureThisWeek"> & {
  readonly housing: Pick<Housing, "tier" | "rentDueIn" | "rentPaid" | "homeless">;
};

/** Um item pendente da semana, já com o número que a frase precisa. */
export type WeekCheck =
  | { readonly id: "meals"; readonly missing: number; readonly required: number }
  | { readonly id: "leisure" }
  | { readonly id: "rent"; readonly amount: number }
  | { readonly id: "hours"; readonly hours: number };

export type WeekCheckId = WeekCheck["id"];

/** Refeições que faltam para a semana (a virada cobra Saúde e Estresse por refeição em falta). */
export function mealsCheck(player: Pick<ChecklistPlayer, "mealsThisWeek">): WeekCheck | null {
  const required = balance.weekEnd.mealsRequired;
  const missing = Math.max(0, required - player.mealsThisWeek);
  return missing > 0 ? { id: "meals", missing, required } : null;
}

/** Nenhum lazer na semana (a virada cobra Felicidade). */
export function leisureCheck(player: Pick<ChecklistPlayer, "leisureThisWeek">): WeekCheck | null {
  return player.leisureThisWeek === 0 ? { id: "leisure" } : null;
}

/**
 * O aluguel vence no fim desta semana e ainda não foi pago em casa (a mesma regra da ação “Pagar aluguel”: sem-teto não
 * tem aluguel). Moradia sem aluguel ($0) não conta.
 */
export function rentPending(player: { readonly housing: ChecklistPlayer["housing"] }): boolean {
  return rentPayable(player.housing) && rentOf(player.housing.tier) > 0;
}

export function rentCheck(player: Pick<ChecklistPlayer, "housing">, week = 1): WeekCheck | null {
  return rentPending(player) ? { id: "rent", amount: rentOf(player.housing.tier, week) } : null;
}

/** Horas da semana ainda não usadas (somem na virada). */
export function hoursCheck(player: Pick<ChecklistPlayer, "hours">): WeekCheck | null {
  return player.hours > 0 ? { id: "hours", hours: player.hours } : null;
}

/** Checagens na ordem em que aparecem no resumo. Para incluir um item novo, basta uma função a mais aqui. */
export const weekChecks: readonly ((player: ChecklistPlayer, week?: number) => WeekCheck | null)[] = [mealsCheck, leisureCheck, rentCheck, hoursCheck];

/** Tudo o que ainda está pendente na semana deste jogador (lista vazia = semana em dia). */
export function weekChecklist(player: ChecklistPlayer, week = 1): readonly WeekCheck[] {
  const list: WeekCheck[] = [];
  for (const check of weekChecks) {
    const item = check(player, week);
    if (item) list.push(item);
  }
  return list;
}
