// Harness dos papéis: rodada forçada (um papel fixo num lugar sorteado) e rodada livre (escolha normal). Só para medir;
// não faz parte do jogo. Determinístico: a mesma semente e o mesmo número de partidas geram o mesmo texto.
import { roleById, roleIds } from "../rules";
import type { RoleId } from "../rules";
import { drawBelow, nextRandom } from "../rules/rng";
import { strategyById } from "./bot-strategies";
import type { AvailableStrategy } from "./bot-strategies";
import { gameSeed, lineupFor, playGame, SEATS } from "./dominance-report";
import { freeRoles, withRoles } from "./role-assign";
import type { GameRecord } from "./dominance-report";

/** Metas dos papéis no harness. */
export const ROLE_TARGETS = {
  winRate: { min: 0.15, max: 0.35 },
  points: { min: 20, max: 35 },
  capRate: 0.4,
  pickShare: 0.4,
  studyWithConcurseiro: 0.5,
} as const;

export interface RoleReportOptions {
  /** Partidas por papel na rodada forçada e partidas da rodada livre. */
  readonly games: number;
  readonly seed: number;
}

export interface Sample {
  readonly role: RoleId;
  readonly strategy: string;
  readonly points: number;
  readonly money: number;
  readonly won: boolean;
}

function samplesOf(game: GameRecord, roles: readonly RoleId[], only?: number): Sample[] {
  return game.players
    .filter((player) => only === undefined || player.seat === only)
    .map((player) => ({
      role: roles[player.seat],
      strategy: player.strategy,
      points: player.breakdown.role,
      money: player.breakdown.money,
      won: player.seat === game.winnerSeat,
    }));
}

export interface ForcedRow {
  readonly role: RoleId;
  readonly games: number;
  readonly winRate: number;
  readonly meanPoints: number;
  readonly capRate: number;
}

/** Estratégia casada com cada papel na rodada forçada com perfil casado. */
export const MARRIED: Readonly<Record<RoleId, string>> = {
  concurseiro: "estudo",
  sossegado: "zen",
  agitador: "zen",
  pe_de_meia: "grana",
  faz_tudo: "grana",
};

/** A escalação da partida com a estratégia pedida no lugar dado (troca de lugar se ela já estava em outro). */
export function withStrategyAt(lineup: readonly AvailableStrategy[], seat: number, id: string): readonly AvailableStrategy[] {
  const next = [...lineup];
  const at = next.findIndex((strategy) => strategy.id === id);
  if (at >= 0) [next[at], next[seat]] = [next[seat], next[at]];
  else next[seat] = strategyById(id);
  return next;
}

export interface RoleAnalysis {
  readonly forced: readonly ForcedRow[];
  /** Rodada forçada com o papel no perfil casado (`MARRIED`). */
  readonly married: readonly ForcedRow[];
  readonly free: { readonly games: number; readonly picks: Readonly<Record<RoleId, number>>; readonly share: Readonly<Record<RoleId, number>>; readonly winRate: Readonly<Record<RoleId, number>> };
  /** Correlação (Pearson) entre os pontos de Dinheiro e os de Papel de quem tem o Pé-de-meia (todas as partidas). */
  readonly moneyRoleCorrelation: number | null;
  readonly studyWithConcurseiro: { readonly n: number; readonly wins: number; readonly rate: number };
  readonly granaWithPeDeMeia: { readonly n: number; readonly wins: number; readonly rate: number };
  readonly alerts: readonly string[];
}

const mean = (values: readonly number[]) => (values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length);

function pearson(xs: readonly number[], ys: readonly number[]): number | null {
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  xs.forEach((x, i) => {
    sxy += (x - mx) * (ys[i] - my);
    sxx += (x - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  });
  return sxx === 0 || syy === 0 ? null : sxy / Math.sqrt(sxx * syy);
}

/** Joga as rodadas forçada e livre e devolve as medidas. */
export function runRoles(options: RoleReportOptions): RoleAnalysis {
  const all: Sample[] = [];
  const forcedRound = (married: boolean): ForcedRow[] =>
    roleIds.map((role, r) => {
      const own: Sample[] = [];
      for (let i = 0; i < options.games; i++) {
        const seed = gameSeed(options.seed + 1000 * (r + 1), i);
        const seat = drawBelow(nextRandom((seed ^ 0x68e31da4) >>> 0), SEATS).value;
        const lineup = married ? withStrategyAt(lineupFor(seed), seat, MARRIED[role]) : lineupFor(seed);
        // Lugar fixo com o papel; os outros recebem um papel aleatório entre os cinco.
        let rng = nextRandom((seed ^ 0x1b873593) >>> 0);
        const fixed = new Map<number, RoleId>();
        for (let k = 0; k < SEATS; k++) {
          if (k === seat) {
            fixed.set(k, role);
          } else {
            const draw = drawBelow(rng, roleIds.length);
            rng = draw.rngState;
            fixed.set(k, roleIds[draw.value]);
          }
        }
        const roles = Array.from({ length: SEATS }, (_, k) => fixed.get(k)!);
        const game = playGame(seed, lineup, (state) => withRoles(state, lineup, seed, fixed));
        own.push(...samplesOf(game, roles, seat));
        if (!married) all.push(...samplesOf(game, roles));
      }
      const max = roleById(role)!.max;
      return {
        role,
        games: own.length,
        winRate: mean(own.map((s) => Number(s.won))),
        meanPoints: mean(own.map((s) => s.points)),
        capRate: mean(own.map((s) => Number(s.points >= max))),
      };
    });
  const forced = forcedRound(false);
  const married = forcedRound(true);

  const picks = Object.fromEntries(roleIds.map((id) => [id, 0])) as Record<RoleId, number>;
  const wins = Object.fromEntries(roleIds.map((id) => [id, 0])) as Record<RoleId, number>;
  for (let i = 0; i < options.games; i++) {
    const seed = gameSeed(options.seed, i);
    const lineup = lineupFor(seed);
    let roles: RoleId[] = [];
    const game = playGame(seed, lineup, (state) => {
      const next = freeRoles(lineup, seed)(state);
      roles = next.players.map((player) => player.role.id!);
      return next;
    });
    for (const id of roles) picks[id]++;
    wins[roles[game.winnerSeat]]++;
    all.push(...samplesOf(game, roles));
  }
  const totalPicks = options.games * SEATS;
  const share = Object.fromEntries(roleIds.map((id) => [id, picks[id] / totalPicks])) as Record<RoleId, number>;
  const winRate = Object.fromEntries(roleIds.map((id) => [id, picks[id] === 0 ? 0 : wins[id] / picks[id]])) as Record<RoleId, number>;

  const pe = all.filter((s) => s.role === "pe_de_meia");
  const pair = (strategy: string, role: RoleId) => {
    const rows = all.filter((s) => s.strategy === strategy && s.role === role);
    const won = rows.filter((s) => s.won).length;
    return { n: rows.length, wins: won, rate: rows.length === 0 ? 0 : won / rows.length };
  };
  const studyWithConcurseiro = pair("estudo", "concurseiro");
  const granaWithPeDeMeia = pair("grana", "pe_de_meia");

  const alerts: string[] = [];
  const pct = (v: number) => `${(v * 100).toFixed(1).replace(".", ",")}%`;
  const num = (v: number) => v.toFixed(1).replace(".", ",");
  const check = (rows: readonly ForcedRow[], prefix: string) => {
    for (const row of rows) {
      const label = `${prefix}${roleById(row.role)!.label}`;
      if (row.winRate < ROLE_TARGETS.winRate.min || row.winRate > ROLE_TARGETS.winRate.max) alerts.push(`${label}: taxa de vitória ${pct(row.winRate)} (meta 15% a 35%).`);
      if (row.meanPoints < ROLE_TARGETS.points.min || row.meanPoints > ROLE_TARGETS.points.max) alerts.push(`${label}: média de ${num(row.meanPoints)} pontos de Papel (meta 20 a 35).`);
      if (row.capRate > ROLE_TARGETS.capRate) alerts.push(`${label}: ${pct(row.capRate)} chegam ao teto (limite 40%).`);
    }
  };
  check(forced, "");
  check(married, "Perfil casado, ");
  for (const id of roleIds) if (share[id] > ROLE_TARGETS.pickShare) alerts.push(`${roleById(id)!.label} é escolhido em ${pct(share[id])} das vezes na rodada livre (limite 40%).`);
  if (studyWithConcurseiro.rate > ROLE_TARGETS.studyWithConcurseiro) alerts.push(`Estudo com Concurseiro vence ${pct(studyWithConcurseiro.rate)} (${studyWithConcurseiro.wins} de ${studyWithConcurseiro.n}; meta até 50%).`);

  return {
    forced,
    married,
    free: { games: options.games, picks, share, winRate },
    moneyRoleCorrelation: pearson(pe.map((s) => s.money), pe.map((s) => s.points)),
    studyWithConcurseiro,
    granaWithPeDeMeia,
    alerts,
  };
}

const pct = (v: number) => `${(v * 100).toFixed(1).replace(".", ",")}%`;
const num = (v: number, d = 1) => v.toFixed(d).replace(".", ",");
const table = (header: readonly string[], rows: readonly (readonly string[])[]) =>
  [`| ${header.join(" | ")} |`, `|${header.map((_, i) => (i === 0 ? "---" : "---:")).join("|")}|`, ...rows.map((row) => `| ${row.join(" | ")} |`)].join("\n");

export function renderRoles(analysis: RoleAnalysis, options: RoleReportOptions): string {
  const lines: string[] = [];
  lines.push("## Papéis", "");
  lines.push(`Rodada forçada: ${options.games} partidas por papel, com o papel fixo num lugar sorteado e papéis aleatórios nos outros (uma vez com a estratégia sorteada no lugar e outra com o perfil casado). Rodada livre: ${options.games} partidas com a escolha normal (cada bot escolhe entre os 2 oferecidos pela preferência do perfil; estratégias fora da tabela sorteiam). Semente ${options.seed}.`, "");
  lines.push("### Alertas dos papéis", "");
  if (analysis.alerts.length === 0) lines.push("Nenhum alerta.");
  else for (const alert of analysis.alerts) lines.push(`- ⚠️ ${alert}`);
  lines.push("", "Metas: vitória de quem tem o papel entre 15% e 35% (neutro 25%); média de pontos de Papel entre 20 e 35; no máximo 40% no teto; nenhum papel escolhido em mais de 40% das vezes na rodada livre; Estudo com Concurseiro vence até 50%.", "");
  lines.push("### Rodada forçada", "");
  lines.push(table(["Papel", "Partidas", "Taxa de vitória", "Pontos de Papel (média)", "No teto"], analysis.forced.map((row) => [roleById(row.role)!.label, `${row.games}`, pct(row.winRate), num(row.meanPoints), pct(row.capRate)])));
  lines.push("", "### Rodada forçada com perfil casado", "");
  lines.push(`Como a rodada forçada, mas o lugar com o papel joga com o perfil casado: ${roleIds.map((id) => `${roleById(id)!.label} com ${strategyById(MARRIED[id]).label}`).join("; ")}.`, "");
  lines.push(table(["Papel", "Perfil", "Partidas", "Taxa de vitória", "Pontos de Papel (média)", "No teto"], analysis.married.map((row) => [roleById(row.role)!.label, strategyById(MARRIED[row.role]).label, `${row.games}`, pct(row.winRate), num(row.meanPoints), pct(row.capRate)])));
  lines.push("", "### Rodada livre", "");
  lines.push(table(["Papel", "Escolhas", "Fração das escolhas", "Taxa de vitória de quem escolheu"], roleIds.map((id) => [roleById(id)!.label, `${analysis.free.picks[id]}`, pct(analysis.free.share[id]), pct(analysis.free.winRate[id])])));
  lines.push("", "### Risco de dominância", "");
  const corr = analysis.moneyRoleCorrelation;
  lines.push(`- Pé-de-meia: correlação entre os pontos de Dinheiro e os de Papel de quem tem o papel (todas as partidas): ${corr === null ? "sem variação" : num(corr, 2)}.`);
  const g = analysis.granaWithPeDeMeia;
  lines.push(`- Grana com Pé-de-meia: vence ${pct(g.rate)} (${g.wins} de ${g.n}).`);
  const s = analysis.studyWithConcurseiro;
  lines.push(`- Estudo com Concurseiro: vence ${pct(s.rate)} (${s.wins} de ${s.n}; meta até 50%).`, "");
  return lines.join("\n");
}
