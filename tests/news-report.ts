// Seção do relatório de bots sobre o jornal: fatia de semanas sem manchete e de cada manchete. Só para medir; não faz
// parte do jogo. Determinístico: as mesmas partidas geram o mesmo texto.
import { headlineById, headlines } from "../rules";
import type { GameRecord } from "./dominance-report";

export interface NewsAnalysis {
  readonly weeks: number;
  /** Fração das semanas sem manchete. */
  readonly noNews: number;
  /** Fração das semanas com cada manchete, na ordem do conteúdo. */
  readonly byHeadline: ReadonlyArray<{ readonly id: string; readonly label: string; readonly weight: number; readonly share: number }>;
}

export function analyzeNews(records: readonly GameRecord[]): NewsAnalysis {
  const all = records.flatMap((game) => game.news);
  const weeks = all.length;
  const count = (id: string | null) => all.filter((news) => news === id).length;
  return {
    weeks,
    noNews: weeks === 0 ? 0 : count(null) / weeks,
    byHeadline: headlines.map((headline) => ({ id: headline.id, label: headlineById(headline.id)!.headline, weight: headline.weight, share: weeks === 0 ? 0 : count(headline.id) / weeks })),
  };
}

const pct = (value: number) => `${(value * 100).toFixed(1).replace(".", ",")}%`;

export function renderNews(analysis: NewsAnalysis): string {
  const lines = ["## Jornal", "", `${analysis.weeks} semanas jogadas. Semanas sem manchete: ${pct(analysis.noNews)}.`, ""];
  lines.push("| Manchete | Peso | Semanas |", "|---|---:|---:|");
  for (const row of analysis.byHeadline) lines.push(`| ${row.label} | ${row.weight} | ${pct(row.share)} |`);
  lines.push("");
  return lines.join("\n");
}
