import { newGame, stepBot } from "../rules";
import type { GameState } from "../rules";

/** Perfis de conteúdo que fazem o papel do bot que gasta tudo na semana 1. */
export const spenderProfiles = ["bot_grana", "bot_zen", "bot_estudo"] as const;

/** Semana em cujo começo o gastador já deve estar sem dívida e empregado. */
export const spenderDeadlineWeek = 8;

export interface SpenderRun {
  readonly seed: number;
  /** Começou a semana 8 sem dívida e com emprego. */
  readonly recovered: boolean;
  /** Maior dívida até lá. */
  readonly worstDebt: number;
  readonly evicted: boolean;
}

/**
 * Bot que gasta tudo na semana 1: o lugar 1 começa com a mão zerada (o dinheiro inicial virou a cama) e joga com o
 * perfil dado; os outros três lugares são os bots de sempre. Joga até o começo da semana 8.
 */
export function runSpender(seed: number, profile: string): SpenderRun {
  const start = newGame(seed);
  let state: GameState = {
    ...start,
    players: start.players.map((player, index) =>
      index === 0 ? { ...player, kind: "bot", profile, cash: 0, equipment: { ...player.equipment, bed: true } } : { ...player, kind: "bot" },
    ),
  };
  let worstDebt = 0;
  let evicted = false;
  for (let guard = 0; guard < 20_000 && state.phase === "playing" && state.week < spenderDeadlineWeek; guard++) {
    state = stepBot(state, state.turn === 0 ? profile : undefined).state;
    const me = state.players[0];
    worstDebt = Math.max(worstDebt, me.debt);
    evicted ||= me.housing.evicted;
  }
  const me = state.players[0];
  return { seed, recovered: state.week >= spenderDeadlineWeek && me.debt === 0 && me.job !== null, worstDebt, evicted };
}

/** Fração das sementes `from..from+count-1` em que o gastador se recupera a tempo. */
export function spenderShare(profile: string, count: number, from = 1): { readonly share: number; readonly runs: readonly SpenderRun[] } {
  const runs = Array.from({ length: count }, (_, i) => runSpender(from + i, profile));
  return { share: runs.filter((run) => run.recovered).length / count, runs };
}

/**
 * Seção do relatório: para cada perfil, em `games` sementes a partir de uma base derivada da semente do relatório, quantas
 * vezes o gastador começa a semana 8 sem dívida e empregado, a maior dívida média e quantos foram despejados.
 */
export function buildSpenderSection(games: number, seed: number): {
  readonly markdown: string;
  readonly rows: readonly { readonly profile: string; readonly share: number; readonly evicted: number; readonly peak: number }[];
} {
  const from = (seed - 1) * 10_000 + 1;
  const rows = spenderProfiles.map((profile) => {
    const { share, runs } = spenderShare(profile, games, from);
    const evicted = runs.filter((run) => run.evicted).length / games;
    const peak = runs.reduce((sum, run) => sum + run.worstDebt, 0) / games;
    return { profile, share, evicted, peak };
  });
  const pct = (value: number) => `${(value * 100).toFixed(1).replace(".", ",")}%`;
  const lines = [
    "## Bot que gasta tudo na semana 1",
    "",
    `Sementes ${from} a ${from + games - 1}. O lugar 1 começa com a mão zerada (o dinheiro inicial virou a cama) e joga com o perfil indicado; os outros lugares são os bots de sempre. Recuperado = começa a semana ${spenderDeadlineWeek} sem dívida e com emprego. Meta: ao menos 95%.`,
    "",
    "| Perfil | Recuperados | Maior dívida média | Despejados | Meta |",
    "|---|---:|---:|---:|---|",
    ...rows.map((row) => `| ${row.profile} | ${pct(row.share)} | $${row.peak.toFixed(1).replace(".", ",")} | ${pct(row.evicted)} | ${row.share >= 0.95 ? "dentro da meta" : "⚠️ fora da meta"} |`),
    "",
  ];
  return { markdown: lines.join("\n"), rows };
}
