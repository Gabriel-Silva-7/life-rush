// Harness de dominância: partidas só de bots (4 lugares) e relatório em Markdown. Só para medir; não faz parte do jogo.
// Tudo aqui é determinístico: a mesma semente, o mesmo número de partidas e o mesmo limite geram o mesmo texto.
import balance from "../content/balance.json";
import { moneyOf, objectiveDefs, rankPlayers, scoreCategories } from "../rules";
import type { BotOptions, GameState, ObjectiveId, PlayerState, PrankHit, PrankLoss, RoleId, ScoreBreakdown, ScoreCategoryId, StepResult } from "../rules";
import { drawBelow, nextRandom } from "../rules/rng";
import { AVAILABLE, UNAVAILABLE, chooseFor } from "./bot-strategies";
import type { AvailableStrategy } from "./bot-strategies";
import { freeRoles } from "./role-assign";
import { PlaytestTracker } from "./playtest-report";
import type { PlaytestSeat } from "./playtest-report";
import { simulate } from "./sim";
import type { TravelStats } from "./sim";

/** Limiares dos alertas automáticos. */
export const THRESHOLDS = {
  /** Fração dos pontos (brutos) do vencedor que uma categoria pode ocupar. */
  categoryShare: 0.35,
  /** Taxa de vitória por partida jogada que uma estratégia pode ter. */
  strategyWinRate: 0.4,
  /** Semanas seguidas sem saída (dinheiro negativo e sem emprego, medido no fim de cada semana). */
  stuckWeeks: 3,
} as const;

export const SEATS = 4;

export interface ReportOptions {
  readonly games: number;
  readonly seed: number;
  /** Uma partida é apertada quando o vencedor vence por menos de tantos pontos. */
  readonly closeMargin: number;
  /** Falso: nenhum bot compra pet (a linha de base sem pets). Padrão: verdadeiro. */
  readonly pets?: boolean;
  /** Falso: nenhum bot compra pegadinha nem seguro (a linha de base sem sabotagem). Padrão: verdadeiro. */
  readonly pranks?: boolean;
}

/** Sequência de semanas seguidas sem saída que durou pelo menos o limiar. */
export interface StuckEpisode {
  readonly weeks: number;
  /** `false` quando a partida acabou com o jogador ainda sem saída. */
  readonly returned: boolean;
}

export interface PlayerRecord {
  readonly seat: number;
  readonly strategy: string;
  readonly score: number;
  readonly rank: number;
  readonly breakdown: ScoreBreakdown;
  readonly objectiveDone: boolean;
  /** O objetivo secreto e o valor final do atributo dele (Dinheiro em $: mão + banco − dívida). */
  readonly objective: { readonly id: ObjectiveId; readonly value: number };
  readonly finalDebt: number;
  readonly role: RoleId | null;
  readonly hospital: boolean;
  readonly burnout: boolean;
  readonly stuck: readonly StuckEpisode[];
  /** Pets na partida: comprados, que foram morar com a vizinha, e os pontos de Pet no fim. */
  readonly pet: { readonly bought: number; readonly gone: number; readonly points: number };
  /** Pegadinhas na partida: mandadas e recebidas (com as barradas pelo seguro), o que tiraram e o que custaram. */
  readonly prank: { readonly sent: readonly PrankHit[]; readonly received: readonly PrankHit[]; readonly lost: PrankLoss; readonly spent: number };
  /** Medidas do playtest (pontos por hora por ação, horas por tipo, horas sobrando, fome e despejo). */
  readonly playtest: PlaytestSeat;
  /** Respostas aos eventos da semana, na ordem: o evento, a opção e, numa opção com sorteio, se deu certo. */
  readonly choices: readonly EventPick[];
  /** Viagens e compras de transporte e moradia na partida. */
  readonly travel: TravelStats;
}

export interface EventPick {
  readonly eventId: string;
  readonly optionIndex: number;
  readonly lucky?: boolean;
}

export interface GameRecord {
  readonly seed: number;
  readonly players: readonly PlayerRecord[];
  readonly winnerSeat: number;
  /** Pontos do vencedor menos os do segundo colocado. */
  readonly margin: number;
  /** Ordem do turno na última semana (lugares, do primeiro a jogar ao último). */
  readonly finalOrder: readonly number[];
  /** Lugares pelo placar provisório no começo da última semana, do líder ao último colocado. */
  readonly finalStandings: readonly number[];
  /** Lugar do 1º do placar logo depois da virada da semana 6 (`null` em partidas que não chegaram lá). */
  readonly leaderWeek6: number | null;
  /** Manchete do jornal de cada semana (índice 0 = semana 1; `null` = semana sem manchete). */
  readonly news: readonly (string | null)[];
}

/** Semente da i-ésima partida a partir da semente-base (espalha para não correlacionar partidas vizinhas). */
export function gameSeed(base: number, index: number): number {
  let s = (base + Math.imul(index + 1, 0x9e3779b9)) >>> 0;
  for (let k = 0; k < 3; k++) s = nextRandom(s);
  return s;
}

/** Os 4 lugares da partida: estratégias disponíveis sorteadas, sem repetição, a partir da semente da partida. */
export function lineupFor(seed: number): readonly AvailableStrategy[] {
  const pool = [...AVAILABLE];
  let rng = nextRandom((seed ^ 0x5bd1e995) >>> 0);
  for (let k = pool.length - 1; k > 0; k--) {
    const draw = drawBelow(rng, k + 1);
    rng = draw.rngState;
    [pool[k], pool[draw.value]] = [pool[draw.value], pool[k]];
  }
  return pool.slice(0, SEATS);
}

/**
 * Acompanha as semanas seguidas sem saída de um jogador (uma observação por fim de semana). Só as sequências com pelo
 * menos `THRESHOLDS.stuckWeeks` semanas contam; `returned` diz se a sequência terminou antes de `finish`.
 */
export class StuckTracker {
  private run = 0;
  private readonly found: StuckEpisode[] = [];

  observe(stuck: boolean): void {
    if (stuck) this.run++;
    else this.close(true);
  }

  /** Encerra a partida: uma sequência ainda aberta fica como não voltou. */
  finish(): readonly StuckEpisode[] {
    this.close(false);
    return this.found;
  }

  private close(returned: boolean): void {
    if (this.run >= THRESHOLDS.stuckWeeks) this.found.push({ weeks: this.run, returned });
    this.run = 0;
  }
}

/** O objetivo secreto do jogador e o valor final do atributo que ele mede. */
function objectiveOf(player: PlayerState): PlayerRecord["objective"] {
  const { id } = player.objective;
  const attribute = objectiveDefs[id].attribute;
  return { id, value: attribute === "money" ? moneyOf(player) : player[attribute] };
}

/** Ordem do turno da semana do estado (sem o campo, a ordem dos lugares). */
function orderOf(state: GameState): readonly number[] {
  const order = (state as { readonly order?: readonly number[] }).order;
  return order ?? state.players.map((_, seat) => seat);
}

/**
 * Joga uma partida só de bots com as estratégias dadas (uma por lugar). Sem `setup`, cada lugar escolhe o papel como
 * no jogo (preferência do perfil, ou sorteio entre os 2 oferecidos).
 */
export function playGame(
  seed: number,
  lineup: readonly AvailableStrategy[],
  setup: (state: GameState) => GameState = freeRoles(lineup, seed),
  botOptions: (seat: number) => BotOptions = () => ({}),
): GameRecord {
  const burnout = lineup.map(() => false);
  const trackers = lineup.map(() => new StuckTracker());
  let leaderWeek6: number | null = null;
  let finalOrder: readonly number[] = lineup.map((_, seat) => seat);
  let finalStandings: readonly number[] = finalOrder;
  const news: (string | null)[] = [];
  const playtest = new PlaytestTracker(lineup.length);
  const choices: EventPick[][] = lineup.map(() => []);
  const onStep = (before: GameState, result: StepResult) => {
    playtest.observe(before, result);
    for (const event of result.events) {
      if (event.type === "EventChosen") choices[event.player].push({ eventId: event.eventId, optionIndex: event.optionIndex, ...(event.lucky === undefined ? {} : { lucky: event.lucky }) });
    }
    // O fim da partida limpa a manchete: a da semana 12 é a que valia durante a semana.
    news[before.week - 1] = before.news;
    if (result.state.phase === "playing") news[result.state.week - 1] = result.state.news;
    if (result.state.week === balance.weeks && before.week !== balance.weeks) {
      finalOrder = orderOf(result.state);
      finalStandings = rankPlayers(result.state.players).ranking.map((row) => row.player);
    }
    const ended = result.events.find((event) => event.type === "WeekEnded");
    if (ended?.type !== "WeekEnded") return;
    if (ended.summary.week === 6) leaderWeek6 = rankPlayers(result.state.players).winner;
    for (const row of ended.summary.players) if (row.maintenance.burnout) burnout[row.player] = true;
    result.state.players.forEach((player, seat) => trackers[seat].observe(moneyOf(player) < 0 && player.job === null));
  };
  const stats = simulate(seed, lineup.map((strategy) => strategy.id), {
    choose: (state) => chooseFor(lineup[state.turn], state, botOptions(state.turn)),
    onStep,
    setup,
  });
  const episodes = trackers.map((tracker) => tracker.finish());
  const measured = playtest.finish();
  const ranking = stats.final.result!.ranking;
  const players = ranking
    .map((row): PlayerRecord => ({
      seat: row.player,
      strategy: lineup[row.player].id,
      score: row.score,
      rank: row.rank,
      breakdown: row.breakdown,
      objectiveDone: row.objectiveDone,
      objective: objectiveOf(stats.final.players[row.player]),
      finalDebt: stats.final.players[row.player].debt,
      role: stats.final.players[row.player].role.id,
      hospital: stats.final.players[row.player].hospitalCount > 0,
      burnout: burnout[row.player],
      stuck: episodes[row.player],
      pet: (() => {
        const pet = stats.final.players[row.player].pet;
        return { bought: pet.gone.length + (pet.id ? 1 : 0), gone: pet.gone.length, points: row.breakdown.pet };
      })(),
      prank: (() => {
        const prank = stats.final.players[row.player].prank;
        return { sent: prank.sent, received: prank.received, lost: prank.lost, spent: prank.spent };
      })(),
      playtest: measured[row.player],
      choices: choices[row.player],
      travel: stats.travel[row.player],
    }))
    .sort((a, b) => a.seat - b.seat);
  return { seed, players, winnerSeat: stats.winner, margin: ranking[0].score - ranking[1].score, leaderWeek6, finalOrder, finalStandings, news };
}

export function runBatch(options: ReportOptions): readonly GameRecord[] {
  const records: GameRecord[] = [];
  for (let i = 0; i < options.games; i++) {
    const seed = gameSeed(options.seed, i);
    const lineup = lineupFor(seed);
    const botOptions: BotOptions = { ...(options.pets === false ? { pets: false } : {}), ...(options.pranks === false ? { pranks: false } : {}) };
    records.push(playGame(seed, lineup, freeRoles(lineup, seed), () => botOptions));
  }
  return records;
}

// ---------- análise ----------

const mean = (values: readonly number[]) => (values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length);
const deviation = (values: readonly number[]) => {
  const m = mean(values);
  return Math.sqrt(mean(values.map((v) => (v - m) ** 2)));
};
const ratio = (part: number, whole: number) => (whole === 0 ? 0 : part / whole);

export interface Spread {
  readonly n: number;
  readonly mean: number;
  /** Desvio-padrão populacional. */
  readonly sd: number;
}

const spread = (values: readonly number[]): Spread => ({ n: values.length, mean: mean(values), sd: deviation(values) });

export interface StrategyRow extends Spread {
  readonly id: string;
  readonly label: string;
  readonly wins: number;
  readonly winRate: number;
  readonly hospitalRate: number;
  readonly burnoutRate: number;
  readonly objectiveRate: number;
  readonly stuckPlayers: number;
}

export interface SeatRow extends Spread {
  readonly seat: number;
  readonly wins: number;
  readonly winRate: number;
}

/** Categorias que somam pontos e existem no jogo; a penalidade de Estresse fica à parte. */
export const CATEGORIES: readonly ScoreCategoryId[] = scoreCategories.filter((category) => category.active && !category.penalty).map((category) => category.id);
export type Category = ScoreCategoryId;
export const CATEGORY_LABEL: Readonly<Record<ScoreCategoryId, string>> = Object.fromEntries(
  scoreCategories.map((category) => [category.id, category.penalty ? `Penalidade de ${category.label}` : category.label]),
) as Record<ScoreCategoryId, string>;

export interface WinnerShares {
  readonly wins: number;
  /** Pontos brutos médios do vencedor (antes da penalidade de Estresse). */
  readonly grossMean: number;
  /** Fração de cada categoria nos pontos brutos; em `stress`, a fração que a penalidade desconta. */
  readonly share: Readonly<Record<ScoreCategoryId, number>>;
}

export interface Alert {
  readonly kind: "category" | "strategy" | "stuck";
  readonly text: string;
}

export interface Analysis {
  readonly games: number;
  readonly bySeat: readonly SeatRow[];
  readonly byStrategy: readonly StrategyRow[];
  readonly overall: Spread;
  readonly winners: WinnerShares;
  readonly winnersByStrategy: ReadonlyArray<{ readonly id: string; readonly label: string; readonly shares: WinnerShares }>;
  readonly hospital: { readonly games: number; readonly players: number };
  readonly burnout: { readonly games: number; readonly players: number };
  readonly close: { readonly under: number; readonly tied: number; readonly meanMargin: number; readonly medianMargin: number };
  readonly stuck: {
    readonly players: number;
    readonly episodes: number;
    readonly returned: number;
    readonly notReturned: number;
    readonly longest: number;
    readonly byStrategy: ReadonlyArray<{ readonly id: string; readonly label: string; readonly players: number; readonly returned: number; readonly notReturned: number }>;
  };
  readonly alerts: readonly Alert[];
}

function sharesOf(winners: readonly PlayerRecord[]): WinnerShares {
  const total = (key: keyof ScoreBreakdown) => winners.reduce((sum, player) => sum + player.breakdown[key], 0);
  const gross = CATEGORIES.reduce((sum, key) => sum + total(key), 0);
  const share = Object.fromEntries(scoreCategories.map((category) => [category.id, ratio(Math.abs(total(category.id)), gross)])) as Record<ScoreCategoryId, number>;
  return { wins: winners.length, grossMean: ratio(gross, winners.length), share };
}

export function analyze(records: readonly GameRecord[], options: ReportOptions): Analysis {
  const all = records.flatMap((game) => game.players);
  const winnersOf = records.map((game) => game.players[game.winnerSeat]);

  const bySeat = Array.from({ length: SEATS }, (_, seat): SeatRow => {
    const rows = all.filter((player) => player.seat === seat);
    const wins = winnersOf.filter((player) => player.seat === seat).length;
    return { seat, ...spread(rows.map((player) => player.score)), wins, winRate: ratio(wins, rows.length) };
  });

  const byStrategy = AVAILABLE.map((strategy): StrategyRow => {
    const rows = all.filter((player) => player.strategy === strategy.id);
    const wins = winnersOf.filter((player) => player.strategy === strategy.id).length;
    return {
      id: strategy.id,
      label: strategy.label,
      ...spread(rows.map((player) => player.score)),
      wins,
      winRate: ratio(wins, rows.length),
      hospitalRate: ratio(rows.filter((player) => player.hospital).length, rows.length),
      burnoutRate: ratio(rows.filter((player) => player.burnout).length, rows.length),
      objectiveRate: ratio(rows.filter((player) => player.objectiveDone).length, rows.length),
      stuckPlayers: rows.filter((player) => player.stuck.length > 0).length,
    };
  });

  const winners = sharesOf(winnersOf);
  const winnersByStrategy = AVAILABLE.map((strategy) => ({ id: strategy.id, label: strategy.label, shares: sharesOf(winnersOf.filter((player) => player.strategy === strategy.id)) }))
    .filter((row) => row.shares.wins > 0);

  const margins = records.map((game) => game.margin).sort((a, b) => a - b);
  const middle = Math.floor(margins.length / 2);
  const median = margins.length === 0 ? 0 : margins.length % 2 === 1 ? margins[middle] : (margins[middle - 1] + margins[middle]) / 2;

  const episodes = all.flatMap((player) => player.stuck);
  const stuck = {
    players: all.filter((player) => player.stuck.length > 0).length,
    episodes: episodes.length,
    returned: episodes.filter((episode) => episode.returned).length,
    notReturned: episodes.filter((episode) => !episode.returned).length,
    longest: episodes.reduce((max, episode) => Math.max(max, episode.weeks), 0),
    byStrategy: AVAILABLE.map((strategy) => {
      const own = all.filter((player) => player.strategy === strategy.id).flatMap((player) => player.stuck);
      return {
        id: strategy.id,
        label: strategy.label,
        players: all.filter((player) => player.strategy === strategy.id && player.stuck.length > 0).length,
        returned: own.filter((episode) => episode.returned).length,
        notReturned: own.filter((episode) => !episode.returned).length,
      };
    }),
  };

  const alerts: Alert[] = [];
  for (const key of CATEGORIES) {
    if (winners.share[key] > THRESHOLDS.categoryShare) {
      alerts.push({ kind: "category", text: `${CATEGORY_LABEL[key]} ocupa ${pct(winners.share[key])} dos pontos do vencedor (limite ${pct(THRESHOLDS.categoryShare, 0)}).` });
    }
  }
  for (const row of byStrategy) {
    if (row.winRate > THRESHOLDS.strategyWinRate) {
      alerts.push({ kind: "strategy", text: `${row.label} vence ${pct(row.winRate)} das partidas que joga (${row.wins} de ${row.n}; limite ${pct(THRESHOLDS.strategyWinRate, 0)}).` });
    }
  }
  if (stuck.players > 0) {
    alerts.push({
      kind: "stuck",
      text: `${stuck.players} ${stuck.players === 1 ? "jogador ficou" : "jogadores ficaram"} sem saída por ${THRESHOLDS.stuckWeeks} semanas seguidas ou mais (${stuck.returned} de ${stuck.episodes} ${stuck.episodes === 1 ? "sequência acabou" : "sequências acabaram"} com a volta; ${stuck.notReturned} ficaram sem saída até o fim).`,
    });
  }

  return {
    games: records.length,
    bySeat,
    byStrategy,
    overall: spread(all.map((player) => player.score)),
    winners,
    winnersByStrategy,
    hospital: { games: records.filter((game) => game.players.some((player) => player.hospital)).length, players: all.filter((player) => player.hospital).length },
    burnout: { games: records.filter((game) => game.players.some((player) => player.burnout)).length, players: all.filter((player) => player.burnout).length },
    close: { under: margins.filter((margin) => margin < options.closeMargin).length, tied: margins.filter((margin) => margin === 0).length, meanMargin: mean(margins), medianMargin: median },
    stuck,
    alerts,
  };
}

// ---------- texto ----------

const comma = (text: string) => text.replace(".", ",");
const num = (value: number, digits = 1) => comma(value.toFixed(digits));
function pct(value: number, digits = 1): string {
  return `${comma((value * 100).toFixed(digits))}%`;
}

const table = (header: readonly string[], rows: readonly (readonly string[])[]) =>
  [`| ${header.join(" | ")} |`, `|${header.map((_, i) => (i === 0 ? "---" : "---:")).join("|")}|`, ...rows.map((row) => `| ${row.join(" | ")} |`)].join("\n");

export function renderReport(analysis: Analysis, options: ReportOptions): string {
  const { games } = analysis;
  const lines: string[] = [];
  lines.push("# Relatório de dominância dos bots", "");
  lines.push(`Partidas: ${games} · semente: ${options.seed} · lugares por partida: ${SEATS} · limite de partida apertada: ${options.closeMargin} pontos.`, "");

  lines.push("## Alertas", "");
  if (analysis.alerts.length === 0) {
    lines.push("Nenhum alerta.");
  } else {
    for (const alert of analysis.alerts) lines.push(`- ⚠️ ${alert.text}`);
  }
  lines.push("", `Limiares: categoria acima de ${pct(THRESHOLDS.categoryShare, 0)} dos pontos do vencedor; estratégia acima de ${pct(THRESHOLDS.strategyWinRate, 0)} de vitórias; jogador sem saída por ${THRESHOLDS.stuckWeeks} semanas seguidas.`, "");

  lines.push("## Como ler", "");
  lines.push("- Cada partida sorteia 4 das estratégias disponíveis, sem repetição, e as distribui pelos 4 lugares (o lugar 1 joga primeiro). Tudo vem da semente.");
  lines.push("- Taxa de vitória = vitórias ÷ partidas em que a estratégia jogou (4 lugares: 25% é o equilíbrio).");
  lines.push("- Desvio = desvio-padrão populacional do placar final.");
  lines.push("- Pontos do vencedor: cada categoria somada sobre todos os vencedores ÷ pontos brutos somados (antes da penalidade de Estresse). A penalidade é a fração que se desconta desse total.");
  lines.push("- Sem saída = dinheiro negativo e sem emprego, medido no fim de cada semana. Voltou = a sequência terminou antes do fim da partida.", "");

  lines.push("## Placar por lugar", "");
  lines.push(table(["Lugar", "Placar médio", "Desvio", "Vitórias", "Taxa de vitória"], analysis.bySeat.map((row) => [`${row.seat + 1}`, num(row.mean), num(row.sd), `${row.wins}`, pct(row.winRate)])));
  lines.push("", `Placar médio geral: ${num(analysis.overall.mean)} (desvio ${num(analysis.overall.sd)}; ${analysis.overall.n} jogadores).`, "");

  lines.push("## Placar e vitórias por estratégia", "");
  lines.push(table(
    ["Estratégia", "Partidas", "Placar médio", "Desvio", "Vitórias", "Taxa de vitória", "Objetivo cumprido", "Hospital", "Esgotamento"],
    analysis.byStrategy.map((row) => [row.label, `${row.n}`, num(row.mean), num(row.sd), `${row.wins}`, pct(row.winRate), pct(row.objectiveRate), pct(row.hospitalRate), pct(row.burnoutRate)]),
  ));
  lines.push("", "### Estratégias indisponíveis nesta versão", "");
  for (const strategy of UNAVAILABLE) lines.push(`- ${strategy.label}: ${strategy.reason}.`);
  lines.push("");

  lines.push("## Pontos do vencedor por categoria", "");
  const shareRow = (name: string, shares: WinnerShares) => [name, `${shares.wins}`, num(shares.grossMean), ...CATEGORIES.map((key) => pct(shares.share[key])), pct(shares.share.stress)];
  lines.push(table(
    ["Vencedores", "Vitórias", "Pontos brutos médios", ...CATEGORIES.map((key) => CATEGORY_LABEL[key]), CATEGORY_LABEL.stress],
    [shareRow("Todos", analysis.winners), ...analysis.winnersByStrategy.map((row) => shareRow(row.label, row.shares))],
  ));
  lines.push("");

  lines.push("## Hospital e esgotamento", "");
  const players = games * SEATS;
  lines.push(table(
    ["Evento", "Partidas com ao menos um caso", "Jogadores afetados"],
    [
      ["Hospital", `${analysis.hospital.games} de ${games} (${pct(ratio(analysis.hospital.games, games))})`, `${analysis.hospital.players} de ${players} (${pct(ratio(analysis.hospital.players, players))})`],
      ["Esgotamento", `${analysis.burnout.games} de ${games} (${pct(ratio(analysis.burnout.games, games))})`, `${analysis.burnout.players} de ${players} (${pct(ratio(analysis.burnout.players, players))})`],
    ],
  ));
  lines.push("");

  lines.push("## Partidas apertadas", "");
  lines.push(`- Decididas por menos de ${options.closeMargin} pontos: ${analysis.close.under} de ${games} (${pct(ratio(analysis.close.under, games))}).`);
  lines.push(`- Decididas só pelo desempate (0 ponto de diferença): ${analysis.close.tied}.`);
  lines.push(`- Margem do vencedor sobre o segundo: média ${num(analysis.close.meanMargin)}, mediana ${num(analysis.close.medianMargin)}.`, "");

  lines.push("## Jogadores sem saída", "");
  lines.push(`Dinheiro negativo e sem emprego por ${THRESHOLDS.stuckWeeks} semanas seguidas ou mais (medido no fim de cada semana).`, "");
  lines.push(`- Jogadores: ${analysis.stuck.players} de ${players} (${pct(ratio(analysis.stuck.players, players))}).`);
  lines.push(`- Sequências: ${analysis.stuck.episodes}; voltaram: ${analysis.stuck.returned}; sem saída até o fim: ${analysis.stuck.notReturned}.`);
  lines.push(`- Maior sequência: ${analysis.stuck.longest} semanas.`, "");
  lines.push(table(["Estratégia", "Jogadores sem saída", "Voltaram", "Não voltaram"], analysis.stuck.byStrategy.map((row) => [row.label, `${row.players}`, `${row.returned}`, `${row.notReturned}`])));
  lines.push("");

  lines.push("## Estratégias e pesos", "");
  const available = AVAILABLE.map((strategy) => {
    if (strategy.profile) return `- ${strategy.label}: ${strategy.note} \`${strategy.profile}\`.`;
    const w = strategy.weights;
    return `- ${strategy.label}: ${strategy.note}; pesos ×10 (dinheiro/saúde/educação/felicidade/estresse): ${w?.money}/${w?.health}/${w?.education}/${w?.happiness}/${w?.stress}.`;
  });
  lines.push(...available, "");
  return lines.join("\n");
}

/** Joga o lote e devolve o relatório em Markdown (sem gravar nada). */
export function buildReport(options: ReportOptions): { readonly markdown: string; readonly analysis: Analysis; readonly records: readonly GameRecord[] } {
  const records = runBatch(options);
  const analysis = analyze(records, options);
  return { markdown: renderReport(analysis, options), analysis, records };
}
