import { scoreCategories } from "../rules";
import type { ScoreBreakdown } from "../rules";
import type { GameStats } from "./sim";

const categories = scoreCategories.filter((category) => category.active && !category.penalty).map((category) => category.id);

type Sample = ScoreBreakdown & {
  readonly won: boolean;
};

function mean(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function describeScores(samples: readonly Sample[]) {
  const positiveTotal = mean(samples.map((sample) => categories.reduce((total, key) => total + sample[key], 0)));
  const winRate = mean(samples.map((sample) => Number(sample.won)));
  const metrics = categories.map((key) => {
    const average = mean(samples.map((sample) => sample[key]));
    const sd = Math.sqrt(mean(samples.map((sample) => (sample[key] - average) ** 2)));
    const covariance = mean(samples.map((sample) => (sample[key] - average) * (Number(sample.won) - winRate)));
    const denominator = sd * Math.sqrt(winRate * (1 - winRate));
    return [key, {
      mean: average,
      sd,
      share: positiveTotal === 0 ? null : average / positiveTotal,
      correlation: denominator === 0 ? null : covariance / denominator,
    }] as const;
  });
  return {
    categories: Object.fromEntries(metrics),
    stressPenalty: mean(samples.map((sample) => -sample.stress)),
  };
}

export function scoreSummary(runs: readonly GameStats[], label: (run: GameStats, player: number) => string) {
  const byProfile: Record<string, Sample[]> = {};
  const all: Sample[] = [];
  for (const run of runs) {
    for (const row of run.final.result!.ranking) {
      const sample = { ...row.breakdown, won: row.player === run.winner };
      all.push(sample);
      (byProfile[label(run, row.player)] ??= []).push(sample);
    }
  }

  return {
    overall: describeScores(all),
    byProfile: Object.fromEntries(Object.entries(byProfile).map(([profile, samples]) => [profile, describeScores(samples)])),
  };
}

export function economySummary(runs: readonly GameStats[]) {
  const players = runs.flatMap((run) => run.final.players);
  const stress = players.map((player) => player.stress).sort((a, b) => a - b);
  const objectives = new Map<string, { done: number; total: number }>();
  for (const { objective } of players) {
    const count = objectives.get(objective.id) ?? { done: 0, total: 0 };
    count.total++;
    count.done += Number(objective.done);
    objectives.set(objective.id, count);
  }
  return {
    objectiveByType: Object.fromEntries([...objectives].map(([id, count]) => [id, count.done / count.total])),
    stressMean: mean(stress),
    stressP90: stress[Math.ceil(stress.length * 0.9) - 1],
    stressPenaltyRate: runs.flatMap((run) => run.final.result!.ranking).filter((row) => row.breakdown.stress < 0).length / players.length,
  };
}
