// Harness da sabotagem: métricas da Banca do Zoeiro sobre as partidas do relatório normal. Só para medir; não faz parte
// do jogo. Determinístico: as mesmas partidas geram o mesmo texto.
import balance from "../content/balance.json";
import sabotageData from "../content/sabotage.json";
import { lossPoints, prankIds } from "../rules";
import type { PrankId } from "../rules";
import type { GameRecord } from "./dominance-report";

/** Metas da decisão. */
export const SABOTAGE_TARGETS = {
  /** Perda por sabotagem ÷ pontuação final: teto em todas as partidas e teto do p95. */
  lossMax: 0.25,
  lossP95: 0.1,
  /** Pontos perdidos pelo alvo por $20 gastos: abaixo disto. */
  efficiency: 1,
  /** Semanas com pegadinha por jogador (média). */
  weeks: { min: 0.1, max: 0.3 },
  /** Diferença máxima na vitória do líder da semana 6, com e sem sabotagem. */
  leaderGap: 0.1,
  /** Nenhum efeito acima desta fração das compras. */
  effectShare: 0.4,
} as const;

const ratio = (part: number, whole: number) => (whole === 0 ? 0 : part / whole);
const mean = (values: readonly number[]) => (values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length);
const quantile = (values: readonly number[], q: number) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
};

export interface SabotageAnalysis {
  readonly games: number;
  readonly players: number;
  readonly purchases: number;
  readonly blocked: number;
  /** Perda por sabotagem ÷ pontuação final, por jogador. */
  readonly lossMax: number;
  readonly lossP95: number;
  readonly lossMean: number;
  /** Jogadores com perda acima do teto. */
  readonly lossOver: number;
  /** Pontos perdidos pelos alvos por $20 gastos (todas as compras). */
  readonly efficiency: number;
  readonly spent: number;
  readonly lostPoints: number;
  /** Semanas com pegadinha que pegou (não barrada), por jogador: média, mínimo e máximo. */
  readonly weeksMean: number;
  readonly weeksMin: number;
  readonly weeksMax: number;
  /** Fração dos jogadores entre 10% e 30% de semanas com pegadinha. */
  readonly weeksInRange: number;
  readonly byEffect: ReadonlyArray<{ readonly id: PrankId; readonly count: number; readonly share: number; readonly meanPrice: number }>;
  /** Vitória do líder do placar da semana 6. */
  readonly leaderWin: number;
  /** Jogadores que mandaram ao menos uma pegadinha. */
  readonly senders: number;
  /** Pontuação final média por jogador. */
  readonly meanScore: number;
}

export function analyzeSabotage(records: readonly GameRecord[]): SabotageAnalysis {
  const all = records.flatMap((game) => game.players);
  const purchases = all.flatMap((player) => player.prank.sent);
  const shares = all.map((player) => ratio(lossPoints(player.prank.lost), Math.max(1, player.score)));
  const weeks = all.map((player) => player.prank.received.filter((hit) => !hit.blocked).length / balance.weeks);
  const spent = all.reduce((sum, player) => sum + player.prank.spent, 0);
  const lostPoints = all.reduce((sum, player) => sum + lossPoints(player.prank.lost), 0);
  const withLeader = records.filter((game) => game.leaderWeek6 !== null);
  return {
    games: records.length,
    players: all.length,
    purchases: purchases.length,
    blocked: purchases.filter((hit) => hit.blocked).length,
    lossMax: Math.max(0, ...shares),
    lossP95: quantile(shares, 0.95),
    lossMean: mean(shares),
    lossOver: shares.filter((share) => share > SABOTAGE_TARGETS.lossMax).length,
    efficiency: ratio(lostPoints, spent / 20),
    spent,
    lostPoints,
    weeksMean: mean(weeks),
    weeksMin: Math.min(...weeks),
    weeksMax: Math.max(...weeks),
    weeksInRange: ratio(weeks.filter((value) => value >= SABOTAGE_TARGETS.weeks.min && value <= SABOTAGE_TARGETS.weeks.max).length, weeks.length),
    byEffect: prankIds.map((id) => {
      const rows = purchases.filter((hit) => hit.effect === id);
      return { id, count: rows.length, share: ratio(rows.length, purchases.length), meanPrice: mean(rows.map((hit) => hit.price)) };
    }),
    leaderWin: ratio(withLeader.filter((game) => game.leaderWeek6 === game.winnerSeat).length, withLeader.length),
    senders: all.filter((player) => player.prank.sent.length > 0).length,
    meanScore: mean(all.map((player) => player.score)),
  };
}

export const pct = (value: number) => `${(value * 100).toFixed(1).replace(".", ",")}%`;
const num = (value: number, digits = 2) => value.toFixed(digits).replace(".", ",");

export interface SabotageCheck {
  readonly label: string;
  readonly value: string;
  readonly target: string;
  readonly ok: boolean;
}

/** As metas da decisão, com o valor medido (a do líder só com a linha de base sem sabotagem). */
export function sabotageChecks(analysis: SabotageAnalysis, baseline?: SabotageAnalysis): readonly SabotageCheck[] {
  const t = SABOTAGE_TARGETS;
  const top = [...analysis.byEffect].sort((a, b) => b.share - a.share)[0];
  const checks: SabotageCheck[] = [
    { label: "Perda por sabotagem ÷ pontuação (máximo)", value: pct(analysis.lossMax), target: `≤ ${pct(t.lossMax)} em todas as partidas`, ok: analysis.lossMax <= t.lossMax },
    { label: "Perda por sabotagem ÷ pontuação (p95)", value: pct(analysis.lossP95), target: `≤ ${pct(t.lossP95)}`, ok: analysis.lossP95 <= t.lossP95 },
    { label: "Eficiência do ataque (pontos do alvo por $20)", value: num(analysis.efficiency), target: `< ${t.efficiency}`, ok: analysis.efficiency < t.efficiency },
    { label: "Semanas com pegadinha por jogador (média)", value: pct(analysis.weeksMean), target: `${pct(t.weeks.min)} a ${pct(t.weeks.max)}`, ok: analysis.weeksMean >= t.weeks.min && analysis.weeksMean <= t.weeks.max },
    { label: "Efeito mais usado", value: top ? `${top.id} ${pct(top.share)}` : "—", target: `≤ ${pct(t.effectShare)} das compras`, ok: !top || top.share <= t.effectShare },
  ];
  if (baseline) {
    const gap = Math.abs(analysis.leaderWin - baseline.leaderWin);
    checks.push({
      label: "Vitória do líder da semana 6 (com × sem)",
      value: `${pct(analysis.leaderWin)} × ${pct(baseline.leaderWin)} (${num(gap * 100, 1)} p.p.)`,
      target: `diferença ≤ ${num(t.leaderGap * 100, 0)} p.p.`,
      ok: gap <= t.leaderGap,
    });
  }
  return checks;
}

/** Seção “Sabotagem” do relatório. */
export function renderSabotage(analysis: SabotageAnalysis, baseline?: SabotageAnalysis): string {
  const lines = [
    "## Sabotagem",
    "",
    `Regras de content/sabotage.json (versão ${sabotageData.version}); limite do líder isolado: imune depois de ${sabotageData.limits.leader.maxStreak} semana(s) seguidas como alvo. Perda por sabotagem de um jogador = ($ perdido ÷ 20 + horas perdidas ÷ 2 + Estresse extra ÷ 2) ÷ pontuação final. Eficiência = soma dessa perda (em pontos) ÷ ($ gasto em pegadinhas ÷ 20). O líder da semana 6 é o 1º do placar logo depois da virada da semana 6.`,
    "",
    `${analysis.games} partidas, ${analysis.purchases} pegadinhas compradas (${analysis.senders} de ${analysis.players} jogadores mandaram ao menos uma), ${analysis.blocked} bloqueadas pelo seguro. Gasto total $${analysis.spent}; perda total ${num(analysis.lostPoints, 1)} pontos.`,
    "",
    "| Métrica | Valor | Meta | |",
    "|---|---:|---|---|",
    ...sabotageChecks(analysis, baseline).map((check) => `| ${check.label} | ${check.value} | ${check.target} | ${check.ok ? "ok" : "⚠️ fora"} |`),
    `| Bloqueios pelo seguro | ${analysis.blocked} (${pct(ratio(analysis.blocked, analysis.purchases))} das compras) | registrar | |`,
    "",
    `Perda média ${pct(analysis.lossMean)}; jogadores acima de 25%: ${analysis.lossOver}. Semanas com pegadinha por jogador: mínimo ${pct(analysis.weeksMin)}, máximo ${pct(analysis.weeksMax)}; ${pct(analysis.weeksInRange)} dos jogadores ficam entre 10% e 30%.`,
    "",
    ...(baseline
      ? [
          `Pontuação final média por jogador: ${num(analysis.meanScore, 1)} com sabotagem × ${num(baseline.meanScore, 1)} sem (mesmas partidas e sementes; diferença ${num(analysis.meanScore - baseline.meanScore, 1)}). Pontos de verdade que somem da mesa por $20 gastos (alvos e atacantes juntos, contando o Estresse e a hora de quem compra): ${num(ratio((baseline.meanScore - analysis.meanScore) * analysis.players, analysis.spent / 20))}.`,
          "",
        ]
      : []),
    "| Efeito | Compras | Fração | Preço médio |",
    "|---|---:|---:|---:|",
    ...analysis.byEffect.map((row) => `| ${row.id} | ${row.count} | ${pct(row.share)} | $${num(row.meanPrice, 1)} |`),
    "",
  ];
  return lines.join("\n");
}

/**
 * Roda `run` com o limite do líder trocado (só o harness faz isso; as regras leem o número a cada chamada) e devolve o
 * conteúdo como estava.
 */
export function withLeaderStreak<T>(streak: number, run: () => T): T {
  const before = sabotageData.limits.leader.maxStreak;
  sabotageData.limits.leader.maxStreak = streak;
  try {
    return run();
  } finally {
    sabotageData.limits.leader.maxStreak = before;
  }
}
