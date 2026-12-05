import { newGame, step } from "../rules";
import type { GameState, PlayerState } from "../rules";

/** newGame com o clima normal e sem evento pendente: base previsível para testar uma regra de cada vez. */
export function fresh(seed = 1): GameState {
  const state = newGame(seed);
  return {
    ...state,
    weather: "normal",
    players: state.players.map((player) => ({ ...player, pendingEvent: null, hours: 60 })),
  };
}

export const me = (state: GameState, index = state.turn): PlayerState => state.players[index];

/** Troca campos de um jogador (padrão: o ativo). */
export function patch(state: GameState, fields: Partial<PlayerState>, index = state.turn): GameState {
  return { ...state, players: state.players.map((player, i) => (i === index ? { ...player, ...fields } : player)) };
}

/** Coloca o jogador ativo num lugar, com campos e horas opcionais. */
export function at(state: GameState, placeId: string, fields: Partial<PlayerState> = {}, hours = me(state).hours): GameState {
  return patch(state, { placeId, hours, ...fields });
}

/**
 * Fecha a semana: cada jogador, na ordem, encerra o turno (o último dispara o fim de semana de todos). Devolve a semana
 * seguinte já com clima normal, sem evento pendente e 60 h para todos (a mesma base previsível de `fresh`), mantendo o
 * resto do que a manutenção do fim de semana fez (passe, sono, aluguel, hospital…).
 */
export function endWeek(state: GameState): GameState {
  let current = state;
  const week = state.week;
  for (let guard = 0; guard < 10 && current.week === week && current.phase === "playing"; guard++) {
    current = step(current, { type: "EndWeek" }).state;
  }
  return {
    ...current,
    weather: "normal",
    players: current.players.map((player) => ({ ...player, pendingEvent: null, hours: player.hours > 30 ? 60 : player.hours })),
  };
}
