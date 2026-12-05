import { describe, it } from "vitest";
import { economySummary, scoreSummary } from "./score-report";
import type { Report } from "./sim";
import { PROFILES, summarize, travelSummary, triangleRuns, versusRuns } from "./sim";

// Só variáveis de ambiente do vitest; sem depender dos tipos de Node no tsconfig.
declare const process: { readonly env: Readonly<Record<string, string | undefined>> };

// Relatório descritivo de balanceamento; execute com `npm run sim`. As metas ficam na documentação.
const GAMES = Number(process.env.SIM_GAMES ?? 300);
const ONLY = process.env.SIM_ONLY;
const fmt = (o: Readonly<Record<string, number>>, digits = 2) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Number(v.toFixed(digits))]));

const between = (value: number, min: number, max: number) => value >= min && value <= max;

function goalsFor(
  scenario: string,
  report: Report,
  scores: ReturnType<typeof scoreSummary>["overall"],
  economy: ReturnType<typeof economySummary>,
) {
  const quartet = scenario === "quarteto";
  const wins = (profile: string) => report.winShare[profile] ?? 0;
  const [grana, estudo, zen] = PROFILES.map(wins);
  const average = Object.values(report.avgScore);
  const categories = Object.values(scores.categories);
  const deviations = categories.map(({ sd }) => sd);
  const objectives = economy.objectiveByType;
  return {
    wins: quartet
      ? between(estudo, 0.35, 0.5) && grana >= 0.2 && zen >= 0.2
      : wins(scenario) >= 0.2 && (scenario !== "bot_estudo" || estudo <= 0.65),
    scoreGap: Math.max(...average) - Math.min(...average) <= 35,
    categoryShares: categories.every(({ share }) => share !== null && between(share, 0.12, 0.4)),
    dispersion: Math.max(...deviations) / Math.min(...deviations) <= 4,
    correlations: categories.every(({ correlation }) => correlation !== null && Math.abs(correlation) <= 0.6),
    health: report.hospitalRate <= 0.05 && report.burnoutRate <= 0.02,
    objectives: between(report.objectiveOverall, 0.35, 0.6) && objectives.sage >= (quartet ? 0.25 : 0.2)
      && between(objectives.bonvivant, 0.25, 0.7) && between(objectives.saver, 0.25, 0.7),
  };
}

function scoreLines(scenario: string, runs: ReturnType<typeof triangleRuns>): string[] {
  const label = (run: (typeof runs)[number], player: number) => run.profiles[player];
  const report = summarize(runs, label);
  const winShare = Object.fromEntries(PROFILES.map((profile) => [profile, report.winShare[profile] ?? 0]));
  const scores = scoreSummary(runs, label);
  const economy = economySummary(runs);
  return [
    `METAS ${scenario} ${JSON.stringify({
      winShare,
      avgScore: report.avgScore,
      hospital: report.hospitalRate,
      burnout: report.burnoutRate,
      objectiveOverall: report.objectiveOverall,
      ...economy,
      ...scores.overall,
      goals: goalsFor(scenario, report, scores.overall, economy),
    })}`,
    ...Object.entries(scores.byProfile).map(([profile, metrics]) => `PERFIL ${scenario} ${profile} ${JSON.stringify(metrics)}`),
  ];
}

describe.skipIf(!process.env.SIM_REPORT)("relatório de simulação", () => {
  it("imprime o relatório", () => {
    const lines: string[] = [`partidas por cenário: ${GAMES}`];
    if (!ONLY || ONLY === "triangle") {
      const triRuns = triangleRuns(GAMES);
      const t = summarize(triRuns, (run, player) => run.profiles[player]);
      lines.push(`QUARTETO (4 bots: grana, estudo, zen + o 1º perfil repetido no 4º lugar): vitórias ${JSON.stringify(fmt(t.winShare))}; hospital ${t.hospitalRate.toFixed(3)}; esgotamento ${t.burnoutRate.toFixed(3)}; objetivo ${t.objectiveOverall.toFixed(2)} ${JSON.stringify(fmt(t.objectiveRate))}; pontos ${JSON.stringify(fmt(t.avgScore, 0))}; dinheiro ${JSON.stringify(fmt(t.avgMoney, 0))}; ações/sem ${t.avgActionsPerWeek.toFixed(1)}; decisões/sem ${t.avgDecisionsPerWeek.toFixed(1)}`);
      lines.push(...scoreLines("quarteto", triRuns));
      const travel = travelSummary(triRuns, (run, player) => run.profiles[player]);
      for (const [profile, r] of Object.entries(travel)) {
        lines.push(`TRANSPORTE ${profile}: viagens/sem ${r.tripsPerWeek.toFixed(2)}; uso ${JSON.stringify(fmt(r.share))}; carro comprado ${(r.carBoughtRate * 100).toFixed(0)}% (semana média ${r.carAvgWeek?.toFixed(1) ?? "-"}); passe comprado ${(r.passBoughtRate * 100).toFixed(0)}% e renovado ${(r.passRenewedRate * 100).toFixed(0)}%; geladeira ${(r.fridgeRate * 100).toFixed(0)}%; cama ${(r.bedRate * 100).toFixed(0)}%; saldo mínimo na semana 1: ${r.minMoneyWeek1} (média ${r.avgMinMoneyWeek1.toFixed(0)})`);
      }
    }
    for (const model of PROFILES.filter((profile) => !ONLY || ONLY === profile)) {
      const runs = versusRuns(GAMES, model);
      const label = (run: { readonly profiles: readonly string[] }, player: number) => (player === 0 ? `modelo:${model}` : run.profiles[player]);
      const v = summarize(runs, label);
      lines.push(...scoreLines(model, runs));
      const tv = travelSummary(runs, label);
      lines.push(`SOLO transporte modelo ${model}: ${Object.entries(tv).map(([k, r]) => `${k} viagens/sem ${r.tripsPerWeek.toFixed(2)}, carro ${(r.carBoughtRate * 100).toFixed(0)}%, passe ${(r.passBoughtRate * 100).toFixed(0)}%`).join(" | ")}`);
      lines.push(`SOLO modelo ${model} vs Grana+Zen+Estudo: vitórias ${JSON.stringify(fmt(v.winShare))}; hospital ${v.hospitalRate.toFixed(3)}; objetivo ${v.objectiveOverall.toFixed(2)}; pontos ${JSON.stringify(fmt(v.avgScore, 0))}; dinheiro ${JSON.stringify(fmt(v.avgMoney, 0))}; ações/sem ${v.avgActionsPerWeek.toFixed(1)}`);
    }
    console.log(lines.join("\n"));
  }, 600_000);
});
