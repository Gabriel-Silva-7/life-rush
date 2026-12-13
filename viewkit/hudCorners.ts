// Dados dos cantos do HUD da cidade: os rivais (só o que é público na projeção) e as pendências da semana do jogador
// projetado. TS puro; as regras continuam sendo a única fonte dos números.
import balance from "../content/balance.json";
import { weekChecklist } from "../rules";
import type { GameView } from "../rules";
import { playerColor } from "./town";

/** Ordem de quem está na frente: a mesma do placar da projeção (resultado final, ou pontos, dinheiro e Saúde). */
export function rankOrder(view: Pick<GameView, "players" | "result">): readonly number[] {
  if (view.result) return view.result.ranking.map((row) => row.player);
  return [...view.players].sort((a, b) => b.score - a.score || b.money - a.money || b.health - a.health || a.index - b.index).map((p) => p.index);
}

export interface Rival {
  readonly index: number;
  readonly name: string;
  readonly portraitId: string;
  readonly bot: boolean;
  readonly rank: number;
  readonly score: number;
  readonly color: string;
  /** Atributos e dinheiro públicos do rival (o placar já os mostra a todos). */
  readonly health: number;
  readonly education: number;
  readonly happiness: number;
  readonly stress: number;
  readonly money: number;
}

/** Os outros jogadores, na ordem do turno, com posição e cor. Na tela dividida (fim do hot-seat), todos. */
export function rivalsOf(view: Pick<GameView, "players" | "result" | "order" | "viewer" | "shared">): readonly Rival[] {
  const ranking = rankOrder(view);
  const order = view.order.length > 0 ? view.order : view.players.map((p) => p.index);
  return order
    .filter((index) => view.shared || index !== view.viewer)
    .map((index) => {
      const p = view.players[index];
      return {
        index,
        name: p.name,
        portraitId: p.portraitId,
        bot: p.kind === "bot",
        rank: ranking.indexOf(index) + 1,
        score: p.score,
        color: playerColor(index),
        health: p.health,
        education: p.education,
        happiness: p.happiness,
        stress: p.stress,
        money: p.money,
      };
    });
}

export type PendingId = "meals" | "leisure" | "rent" | "fridge";

export interface PendingItem {
  readonly id: PendingId;
  /** Texto da pílula (curto). */
  readonly pill: string;
  /** Frase do aviso “Antes de encerrar a semana”. */
  readonly line: string;
  /** O que a virada cobra por isso (vazio quando não cobra nada). */
  readonly cost: string;
}

/**
 * Pendências da semana que viram pílula: refeições em falta, nenhum lazer, aluguel vencendo e sem geladeira. Só
 * aparece o que está pendente; resolvido, some. As horas sobrando ficam no relógio.
 */
export function pendingItems(view: Pick<GameView, "player"> & Partial<Pick<GameView, "week">>): readonly PendingItem[] {
  const { player } = view;
  const items: PendingItem[] = [];
  for (const check of weekChecklist(player, view.week)) {
    if (check.id === "meals") {
      items.push({
        id: "meals",
        pill: `Refeições ${check.required - check.missing}/${check.required}`,
        line: check.missing === 1 ? "Falta 1 refeição" : `Faltam ${check.missing} refeições`,
        cost: "−Saúde, +Estresse",
      });
    } else if (check.id === "leisure") {
      items.push({ id: "leisure", pill: "Lazer 0", line: "Sem lazer esta semana", cost: "−Felicidade" });
    } else if (check.id === "rent") {
      items.push({ id: "rent", pill: "Aluguel", line: `Aluguel de $${check.amount} vence no fim da semana`, cost: "" });
    }
  }
  if (!player.equipment.fridge) items.push({ id: "fridge", pill: "Sem geladeira", line: "Sem geladeira: comida só por refeição", cost: "" });
  return items;
}

/** Frase da regra de cada atributo, para o detalhe ao passar o mouse. */
export const statRule: Readonly<Record<"health" | "education" | "happiness" | "stress", string>> = {
  health: `Cada refeição em falta na semana cobra ${balance.weekEnd.hungerHealthPerMissingMeal} de Saúde na virada.`,
  education: "Estudar na Universidade sobe a Educação, que rende pontos no fim.",
  happiness: `Semana sem lazer cobra ${balance.weekEnd.noLeisureHappiness} de Felicidade na virada.`,
  stress: `Quanto mais estresse, mais pontos você perde no fim. Acima de ${balance.weekEnd.stressHigh}, a virada cobra Saúde e Felicidade.`,
};
