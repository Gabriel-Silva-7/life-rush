import { describe, it } from "vitest";
import { roleById, roleIds } from "../rules";
import { AVAILABLE } from "./bot-strategies";
import { runBatch } from "./dominance-report";
import { analyzeEvents } from "./events-report";
import { writeText } from "./write-text";

declare const process: { readonly env: Readonly<Record<string, string | undefined>> };

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

function measure(seed: number, games: number) {
  const records = runBatch({ seed, games, closeMargin: 5 });
  const players = records.flatMap((game) => game.players);
  const bought = sum(players.map((player) => player.pet.bought));
  const walks = players.flatMap((player) => player.playtest.actions.walk_park ?? []);
  return {
    seed, games,
    strategies: AVAILABLE.map(({ id, label }) => {
      const own = players.filter((player) => player.strategy === id);
      return {
        id, label, played: own.length, wins: own.filter((player) => player.rank === 1).length,
        debt: own.filter((player) => player.finalDebt > 0).length,
      };
    }),
    economy: {
      debt: players.filter((player) => player.finalDebt > 0).length / players.length,
      debtMean: sum(players.map((player) => player.finalDebt)) / players.length,
      evicted: players.filter((player) => player.playtest.evicted).length / players.length,
      money45: players.filter((player) => player.breakdown.money >= 45).length / players.length,
    },
    pets: {
      bought: players.filter((player) => player.pet.bought > 0).length / players.length,
      endedWith: players.filter((player) => player.pet.bought > player.pet.gone).length / players.length,
      left: sum(players.map((player) => player.pet.gone)) / bought,
      points: sum(players.map((player) => player.pet.points)) / players.length,
    },
    roles: roleIds.map((id) => {
      const own = players.filter((player) => player.role === id);
      const role = roleById(id)!;
      return {
        id, label: role.label, played: own.length, wins: own.filter((player) => player.rank === 1).length,
        points: sum(own.map((player) => player.breakdown.role)) / own.length,
        atCap: own.filter((player) => player.breakdown.role >= role.max).length / own.length,
      };
    }),
    park: {
      uses: sum(walks.map((walk) => walk.uses)) / players.length,
      pointsPerHour: sum(walks.map((walk) => walk.points)) / sum(walks.map((walk) => walk.hours)),
    },
    events: analyzeEvents(records).events,
    // Uma linha por jogador, para os cortes que dependem da distribuição (limiares de objetivo, correlações).
    players: players.map((player) => ({
      strategy: player.strategy, rank: player.rank, score: player.score, breakdown: player.breakdown,
      objective: player.objective.id, objectiveValue: player.objective.value, objectiveDone: player.objectiveDone,
      bed: player.travel.bedBought, carWeek: player.travel.carWeek,
      foot: player.travel.foot, trips: player.travel.foot + player.travel.busCash + player.travel.busTicket + player.travel.busPass + player.travel.car,
    })),
  };
}

const output = process.env.BALANCE_STUDY_OUTPUT;
describe.skipIf(!output)("estudo de balanceamento", () => {
  it("mede as sementes", () => {
    const games = Number(process.env.BALANCE_STUDY_GAMES ?? 200);
    const results = [1, 2, 3].map((seed) => {
      const result = measure(seed, games);
      console.log(`Semente ${seed}: ${games} partidas`);
      return result;
    });
    writeText(output!, JSON.stringify(results, null, 2));
  }, 1_800_000);
});
