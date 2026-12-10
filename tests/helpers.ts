import balance from "../content/balance.json";
import { newGame, newHousing, step } from "../rules";
import type { GameState, Housing, HousingTier, PlayerState, Session } from "../rules";

/** Moradia completa para teste: o patamar e as semanas até o aluguel, sem nada pago nem carta aberta. */
export const housing = (tier: HousingTier, rentDueIn = 4, extra: Partial<Housing> = {}): Housing => ({ ...newHousing(tier), rentDueIn, ...extra });

/**
 * newGame com o clima normal, sem manchete, sem evento pendente e com o papel já escolhido (o humano fica com o 1º
 * oferecido): base previsível para testar uma regra de cada vez.
 */
export function fresh(seed = 1): GameState {
  const state = newGame(seed);
  return {
    ...state,
    weather: "normal",
    news: null,
    players: state.players.map((player) => ({ ...player, pendingEvent: null, hours: balance.hoursPerWeek, role: { ...player.role, id: player.role.id ?? player.role.offer[0] } })),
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
 * seguinte já com clima normal, sem manchete, sem evento pendente e 60 h para todos (a mesma base previsível de `fresh`), mantendo o
 * resto do que a manutenção do fim de semana fez (passe, sono, aluguel, hospital…). Com `keepTurn` (padrão), quem
 * estava na vez continua na vez na semana nova (primeiro da ordem, os demais na ordem da semana), para os testes de
 * uma regra seguirem com o mesmo jogador; com `keepTurn` falso, a ordem da semana é a das regras.
 */
export function endWeek(state: GameState, keepTurn = true): GameState {
  let current = state;
  const week = state.week;
  for (let guard = 0; guard < 10 && current.week === week && current.phase === "playing"; guard++) {
    current = step(current, { type: "EndWeek" }).state;
  }
  const kept = keepTurn && current.phase === "playing" && current.week !== week
    ? { turn: state.turn, order: [state.turn, ...current.order.filter((player) => player !== state.turn)] }
    : {};
  return {
    ...current,
    ...kept,
    weather: "normal",
    news: null,
    players: current.players.map((player) => ({ ...player, pendingEvent: null, hours: player.hours > 30 ? 60 : player.hours })),
  };
}

/**
 * Reescreve uma sessão atual no formato de dinheiro anterior (um número só, `money`, e `debt` verdadeiro/falso; sem
 * `interest` no resumo da semana), como um save gravado antes do banco a teria.
 */
export function withLegacyMoney(session: Session): unknown {
  const game = session.game!;
  const players = game.players.map(({ cash, bank, debt, ...rest }) => {
    const money = cash + bank - debt;
    return { ...rest, money, debt: money < 0 };
  });
  const summary = game.lastSummary;
  const lastSummary = summary
    ? { ...summary, players: summary.players.map((row) => ({ ...row, maintenance: Object.fromEntries(Object.entries(row.maintenance).filter(([key]) => key !== "interest")) })) }
    : null;
  return { ...session, game: { ...game, players, lastSummary } };
}

/** Todos os jogadores sem papel ficam com o 1º oferecido (estados montados à mão, sem passar pela tela de escolha). */
export function withChosenRoles(state: GameState): GameState {
  return { ...state, players: state.players.map((player) => ({ ...player, role: { ...player.role, id: player.role.id ?? player.role.offer[0] } })) };
}
