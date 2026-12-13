import { describe, it } from "vitest";
import balance from "../content/balance.json";
import { chapterOf, defaultWeeks, durationOptions, moneyOf, scoreMoneyCap } from "../rules";
import { quartet, seedAt, simulate, summarize } from "./sim";

declare const process: { readonly env: Readonly<Record<string, string | undefined>> };

const games = Number(process.env.SIM_GAMES ?? 30);
const durations = process.env.SIM_WEEKS?.split(",").map(Number) ?? durationOptions;

describe.skipIf(!process.env.SIM_REPORT)("simulação por duração", () => {
  for (const weeks of durations) {
    it(`mede ${weeks} semanas`, () => {
      const completed = Array.from({ length: chapterOf(weeks) }, () => 0);
      let events = 0;
      let repeats = 0;
      let aboveCap = 0;
      let education100 = 0;
      let happiness100 = 0;
      let rentLate = 0;
      let rentDue = 0;
      let walletAtLimit = 0;
      const runs = Array.from({ length: games }, (_, i) => {
        const profiles = quartet(i);
        const histories = profiles.map(() => new Set<string>());
        const above = profiles.map(() => false);
        const maxEducation = profiles.map(() => false);
        const maxHappiness = profiles.map(() => false);
        const limit = profiles.map(() => false);
        const run = simulate(seedAt(i), profiles, {
          weeks,
          onStep(before, { state, events: emitted }) {
            const event = before.players[before.turn].pendingEvent;
            if (event && emitted.some((item) => item.type === "EventChosen")) {
              const seen = histories[before.turn];
              events++;
              if (seen.has(event)) repeats++;
              seen.add(event);
            }
            state.players.forEach((player, index) => {
              above[index] ||= moneyOf(player) > scoreMoneyCap(weeks);
              maxEducation[index] ||= player.education === 100;
              maxHappiness[index] ||= player.happiness === 100;
              limit[index] ||= player.cash === balance.limits.cash.max || player.bank === balance.limits.bank.max;
            });
            for (const item of emitted) {
              if (item.type !== "WeekEnded") continue;
              for (const row of item.summary.players) {
                if (row.maintenance.rentLate) rentLate++;
                if (row.maintenance.rentPaid > 0 || row.maintenance.rentLate || before.players[row.player].housing.rentPaid) rentDue++;
              }
              if (before.week % defaultWeeks !== 0) continue;
              const chapter = chapterOf(before.week);
              completed[chapter - 1] += state.players.filter((player, index) =>
                state.phase === "ended" ? player.objective.done :
                  player.objective.chapter!.completed > before.players[index].objective.chapter!.completed,
              ).length;
            }
          },
        });
        aboveCap += above.filter(Boolean).length;
        education100 += maxEducation.filter(Boolean).length;
        happiness100 += maxHappiness.filter(Boolean).length;
        walletAtLimit += limit.filter(Boolean).length;
        return run;
      });
      const report = summarize(runs, (run, player) => run.profiles[player]);
      const players = runs.reduce((total, run) => total + run.profiles.length, 0);
      console.log(`DURAÇÃO ${weeks} ${JSON.stringify({
        players, ...report, completed, events, repeats, aboveCap, education100, happiness100, rentLate, rentDue, walletAtLimit,
      })}`);
    }, 600_000);
  }
});
