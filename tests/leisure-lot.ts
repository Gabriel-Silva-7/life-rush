// Lote do "Só lazer" (só para medir): fica à parte do lote principal para não mudar o sorteio dele.
import { AVAILABLE } from "./bot-strategies";
import type { AvailableStrategy } from "./bot-strategies";
import { gameSeed, lineupFor, playGame, SEATS } from "./dominance-report";
import type { GameRecord } from "./dominance-report";
import { LEISURE_STRATEGY } from "./playtest-report";
import type { LeisureLot } from "./playtest-report";

/** Sal da semente do lote do "Só lazer" (outra sequência de partidas que a do lote principal). */
const SALT = 0x1e15;

/**
 * Joga `games` partidas com o "Só lazer" num lugar (girando de partida em partida) contra 3 estratégias sorteadas do lote
 * principal, sem repetição.
 */
export function runLeisureLot(games: number, seed: number): { readonly lot: LeisureLot; readonly records: readonly GameRecord[] } {
  let decisions = 0;
  let working = 0;
  const counted: AvailableStrategy = {
    ...LEISURE_STRATEGY,
    worksWhen: (player) => {
      const works = LEISURE_STRATEGY.worksWhen!(player);
      decisions++;
      if (works) working++;
      return works;
    },
  };
  const records: GameRecord[] = [];
  let wins = 0;
  let score = 0;
  for (let i = 0; i < games; i++) {
    const gameSeedValue = gameSeed((seed ^ SALT) >>> 0, i);
    const others = lineupFor(gameSeedValue).filter((strategy) => AVAILABLE.includes(strategy)).slice(0, SEATS - 1);
    const seat = i % SEATS;
    const lineup = [...others.slice(0, seat), counted, ...others.slice(seat)];
    const record = playGame(gameSeedValue, lineup);
    records.push(record);
    if (record.winnerSeat === seat) wins++;
    score += record.players[seat].score;
  }
  return { lot: { games, wins, winRate: games === 0 ? 0 : wins / games, meanScore: games === 0 ? 0 : score / games, workShare: decisions === 0 ? 0 : working / decisions }, records };
}
