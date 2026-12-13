// O tempo escondido do jogador (decisão de produto, 09/12): as regras continuam contando horas, mas a interface nunca mostra
// um número de horas. Aqui ficam as frases neutras e as contas que a interface precisa para falar do tempo sem números.
// TS puro e testado.
import balance from "../content/balance.json";
import { weekHasRoom } from "../rules";
import type { GameView, PlayerState } from "../rules";

/** Recusa por falta de tempo: o que o jogador lê ao tentar algo que não cabe na semana (nada é gasto). */
export const TIME_UP = "Não dá mais tempo esta semana.";
/** Complemento quando nenhuma ação cabe mais: a sugestão de encerrar a semana. */
export const TIME_UP_END = "Não cabe mais nada: encerre a semana.";

/** Fração da semana a partir da qual a barra muda de cor (os últimos 20%). */
export const WEEK_LOW_SHARE = 0.2;

/** Horas da semana deste jogador pelas regras (hospital, esgotamento ou a normal). Só para desenhar a barra. */
export function weekLength(player: Pick<PlayerState, "hospitalNext" | "burnoutNext">): number {
  if (player.hospitalNext) return balance.hours.hospitalNext;
  if (player.burnoutNext) return balance.hours.burnoutNext;
  return balance.hoursPerWeek;
}

/** A semana está nos últimos 20% (pela semana normal). */
export function weekLow(left: number, total: number = balance.hoursPerWeek): boolean {
  return left <= total * WEEK_LOW_SHARE;
}

/** Em que ponto da semana o jogador está, em palavras (nunca com número). */
export function weekPhase(left: number, total: number = balance.hoursPerWeek, length: number = total): string {
  if (left <= 0) return "Não há mais tempo nesta semana.";
  if (weekLow(left, total)) return "A semana está acabando.";
  if (left <= total / 2) return "Já passou mais da metade da semana.";
  if (left >= length) return "A semana está começando.";
  return "Ainda há bastante tempo nesta semana.";
}

/** Frase da semana mais curta (esgotamento ou internação), ou `null` na semana normal. */
export function shortWeekText(player: Pick<PlayerState, "hospitalNext" | "burnoutNext">): string | null {
  if (player.hospitalNext) return "Semana mais curta: internação.";
  if (player.burnoutNext) return "Semana mais curta: esgotamento.";
  return null;
}

/** Aviso de quando a semana encerra sozinha (0 h, ou nenhuma ação cabe nas horas que restam). */
export const SEMANA_CHEIA = "Semana cheia: não cabe mais nada, e a semana encerrou sozinha. O tempo que sobrou vira descanso.";

/**
 * Alguma ação ainda cabe nesta semana: a mesma regra que encerra a semana sozinha (`weekHasRoom`): uma ação do catálogo
 * que as regras aceitariam e cuja ida a pé mais a ação cabem nas horas que restam.
 */
export function somethingFits(state: Pick<GameView, "player" | "weather" | "news" | "week">): boolean {
  return weekHasRoom(state.player, state.weather, state.news as never, state.week);
}

/** O texto da recusa por falta de tempo, com a sugestão de encerrar quando nada mais cabe. */
export function timeUpText(state: Pick<GameView, "player" | "weather" | "news" | "week">): string {
  return somethingFits(state) ? TIME_UP : `${TIME_UP} ${TIME_UP_END}`;
}

/** Duração exibida na interface, sem mostrar as horas. */
export function takesTime(hours: number): string {
  if (hours <= 0) return "sem gastar tempo";
  if (hours <= 1) return "rápido";
  if (hours <= 3) return "médio";
  return "longo";
}
