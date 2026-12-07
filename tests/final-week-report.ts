// Seção do relatório de bots sobre a última semana. Só para medir; não faz parte do jogo. Determinístico como o resto
// do harness. Duas tabelas: vitórias por posição na ordem do turno da semana 12 e vitórias por colocação no placar do
// começo da semana 12. Quando a ordem da última semana segue o placar, as duas coincidem; comparar a segunda antes e
// depois da mudança mostra se jogar por último passou a ajudar quem estava atrás.
import type { GameRecord } from "./dominance-report";

export interface PositionRow {
  /** Posição (0 = primeira). */
  readonly position: number;
  readonly games: number;
  readonly wins: number;
  readonly winRate: number;
  readonly meanScore: number;
  /** Diferença da taxa para a média de todas as posições, em pontos percentuais. */
  readonly gapPp: number;
}

export interface FinalWeekAnalysis {
  readonly games: number;
  /** Por posição na ordem do turno da semana 12. */
  readonly byOrder: readonly PositionRow[];
  /** Por colocação no placar do começo da semana 12. */
  readonly byStanding: readonly PositionRow[];
  /** Maior |diferença| para a média na ordem do turno, em pontos percentuais. */
  readonly worstGapPp: number;
}

/** Meta: nenhuma posição a mais de tantos pontos percentuais da média. */
export const POSITION_GAP_PP = 5;

function rows(records: readonly GameRecord[], seatAt: (game: GameRecord, position: number) => number): readonly PositionRow[] {
  const seats = records[0]?.finalOrder.length ?? 0;
  const raw = Array.from({ length: seats }, (_, position) => {
    const scores = records.map((game) => game.players[seatAt(game, position)].score);
    const wins = records.filter((game) => seatAt(game, position) === game.winnerSeat).length;
    return { position, games: records.length, wins, winRate: records.length === 0 ? 0 : wins / records.length, meanScore: scores.reduce((a, b) => a + b, 0) / Math.max(1, scores.length) };
  });
  const average = raw.reduce((sum, row) => sum + row.winRate, 0) / Math.max(1, raw.length);
  return raw.map((row) => ({ ...row, gapPp: (row.winRate - average) * 100 }));
}

export function analyzeFinalWeek(records: readonly GameRecord[]): FinalWeekAnalysis {
  const byOrder = rows(records, (game, position) => game.finalOrder[position]);
  const byStanding = rows(records, (game, position) => game.finalStandings[position]);
  return { games: records.length, byOrder, byStanding, worstGapPp: byOrder.reduce((max, row) => Math.max(max, Math.abs(row.gapPp)), 0) };
}

const comma = (text: string) => text.replace(".", ",");
const pct = (value: number) => `${comma((value * 100).toFixed(1))}%`;
const pp = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${comma(Math.abs(value).toFixed(1))} p.p.`;

function table(label: string, data: readonly PositionRow[]): string[] {
  return [
    `| ${label} | Partidas | Vitórias | Taxa de vitória | Diferença para a média | Placar médio |`,
    "|---|---:|---:|---:|---:|---:|",
    ...data.map((row) => `| ${row.position + 1} | ${row.games} | ${row.wins} | ${pct(row.winRate)} | ${pp(row.gapPp)} | ${comma(row.meanScore.toFixed(1))} |`),
  ];
}

export function renderFinalWeek(analysis: FinalWeekAnalysis): string {
  const lines: string[] = [];
  lines.push("## Última semana: vitórias por posição na ordem do turno", "");
  lines.push("Posição 1 = primeiro a jogar na semana 12; a última posição joga por último. Média com 4 lugares: 25%.", "");
  lines.push(...table("Posição", analysis.byOrder));
  const ok = analysis.worstGapPp <= POSITION_GAP_PP;
  lines.push("", `- Maior diferença para a média: ${pp(analysis.worstGapPp).replace("+", "")} (meta: no máximo ${POSITION_GAP_PP} p.p.) — ${ok ? "dentro da meta" : "fora da meta"}.`, "");
  lines.push("## Última semana: vitórias por colocação no começo da semana 12", "");
  lines.push("Colocação pelo placar provisório depois da virada da semana 11 (1 = líder).", "");
  lines.push(...table("Colocação", analysis.byStanding));
  lines.push("");
  return lines.join("\n");
}
