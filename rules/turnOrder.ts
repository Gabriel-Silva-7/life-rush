import { defaultWeeks } from "./duration";
import turns from "../content/turns.json";
import { standingsOf } from "./standings";
import type { PlayerState } from "./types";

// Ordem do turno de cada semana e regras da última semana. TS puro e determinístico: a ordem é calculada na abertura
// da semana (`beginWeek`) e guardada no estado, porque na última semana ela depende do placar daquele momento.

/** A última semana da partida. */
export const finalWeek = defaultWeeks;

export const isFinalWeek = (week: number, weeks = finalWeek): boolean => week >= weeks;

/**
 * Rotação simples: na semana `week` começa o lugar `(week - 1) mod count` e os demais seguem na ordem dos lugares.
 * Cada lugar abre a semana o mesmo número de vezes a cada `count` semanas.
 */
export function rotationOrder(week: number, count: number): readonly number[] {
  if (count <= 0) return [];
  const start = turns.rotation ? (((week - 1) % count) + count) % count : 0;
  return Array.from({ length: count }, (_, k) => (start + k) % count);
}

/**
 * Ordem do turno da semana. Antes da última semana, a rotação. Na última, o placar provisório dos jogadores no começo
 * da semana: o líder joga primeiro e o último colocado joga por último. Empate no placar: mais dinheiro, depois mais
 * Saúde, depois a posição de cada um na rotação daquela semana (ver `standingsOf`).
 */
export function turnOrderFor(week: number, players: readonly PlayerState[], weeks = finalWeek): readonly number[] {
  const rotation = rotationOrder(week, players.length);
  if (!isFinalWeek(week, weeks) || turns.finalWeek.order !== "standings") return rotation;
  return standingsOf(players, rotation, weeks).map((row) => row.player);
}

/** Quem joga depois de `turn` na ordem da semana; `null` se `turn` é o último (a semana fecha). */
export function nextInOrder(order: readonly number[], turn: number): number | null {
  const at = order.indexOf(turn);
  if (at < 0) return null;
  return at + 1 < order.length ? order[at + 1] : null;
}

/** Uma ordem válida para `count` lugares: cada lugar exatamente uma vez. */
export function isTurnOrder(order: unknown, count: number): order is readonly number[] {
  if (!Array.isArray(order) || order.length !== count) return false;
  const seen = new Set<number>();
  for (const seat of order) {
    if (!Number.isInteger(seat) || seat < 0 || seat >= count || seen.has(seat)) return false;
    seen.add(seat);
  }
  return true;
}
