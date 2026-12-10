import { describe, expect, it } from "vitest";
import { moneyOf } from "../rules";
import { fresh, me, patch } from "./helpers";
import { PLAYTEST_THRESHOLDS, PlaytestTracker, analyzePlaytest, leisureNeed, leisureWorks } from "./playtest-report";
import type { PlaytestPlayer } from "./playtest-report";

const empty = () => new PlaytestTracker(1).finish()[0];

describe("medidas do playtest", () => {
  it("o Só lazer trabalha só quando o dinheiro não cobre o próximo aluguel e a comida até lá", () => {
    const player = me(fresh(1));
    expect(leisureNeed(player)).toBeGreaterThan(0);
    expect(leisureWorks({ ...player, cash: 0 })).toBe(true);
    expect(leisureWorks({ ...player, cash: leisureNeed(player) + 1 })).toBe(false);
    expect(moneyOf({ ...player, cash: 5000 })).toBeGreaterThan(leisureNeed(player));
  });

  it("repertório de fora, horas livres por perfil e hora que sobra saem dos registros", () => {
    const base = empty();
    const seat = (strategy: string, free: Record<string, number>, missed: (number | null)[]): PlaytestPlayer => ({
      strategy,
      moneyPoints: 0,
      playtest: { ...base, free, repertoireMissed: missed, leftover: base.leftover.map(() => 2), restStress: base.restStress.map(() => -2), restPoints: 6 },
    });
    const analysis = analyzePlaytest([
      seat("grana", { "work_shift:atendente": 60, walk_park: 40 }, [null, null, null, 2, 3, 1, 2, 2, 2, 2, 2, 2]),
      seat("so_estudar", { study: 90, walk_park: 10 }, [null, null, null, 4, 4, 4, 4, 4, 4, 4, 4, 4]),
    ]);
    expect(analysis.repertoireMissed).toBeCloseTo((2 + 3 + 1 + 2 * 6 + 4 * 9) / 18);
    expect(analysis.soloOverlap).toMatchObject({ a: "Grana", b: "Só estudar" });
    expect(analysis.soloOverlap!.overlap).toBeCloseTo(0.1);
    expect(analysis.leftoverPerWeek).toBe(2);
    expect(analysis.restStressPerWeek).toBe(-2);
    expect(analysis.restPointsPerHour).toBeCloseTo(12 / 48);
  });

  it("dinheiro alcançável, horas sobrando e ponto por hora saem dos registros", () => {
    const seat = (money: number, leftover: number, walk: number): PlaytestPlayer => {
      const base = empty();
      return {
        strategy: "grana",
        moneyPoints: money,
        playtest: { ...base, leftover: base.leftover.map(() => leftover), actions: { walk_park: { uses: 100, hours: 100, points: walk }, study: { uses: 100, hours: 100, points: 10 } } },
      };
    };
    const analysis = analyzePlaytest([seat(50, 3, 300), seat(10, 3, 300)]);
    expect(analysis.moneyReach).toBe(0.5);
    expect(analysis.leftoverLate).toBe(3);
    expect(analysis.workStudyMedian).toBeCloseTo(0.1);
    expect(analysis.alerts.some((alert) => alert.startsWith("Passear na praça"))).toBe(true);
    expect(analysis.alerts.some((alert) => alert.includes(`limite ${PLAYTEST_THRESHOLDS.leftoverHours} h`))).toBe(true);
    expect(patch(fresh(1), {}).players).toHaveLength(4);
  });
});
