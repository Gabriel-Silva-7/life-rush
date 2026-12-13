// Simulação em lote da partida solo (só para medir; não faz parte do jogo). Os jogadores são todos automáticos.
import balance from "../content/balance.json";
import { botChoose, moneyOf, newGame, step } from "../rules";
import type { BotChoice, GameEvent, GameState, Seat, StepResult } from "../rules";
import { nextRandom } from "../rules/rng";

export const PROFILES = ["bot_grana", "bot_estudo", "bot_zen"] as const;

/**
 * Elenco de uma partida só de bots com os 4 participantes de verdade: os três perfis (a ordem gira com `rotate`, para
 * não favorecer o lugar 0) e o 4º lugar repete o perfil do 1º, como o solo real repete o perfil do jogador-modelo.
 */
export function quartet(rotate: number): readonly string[] {
  const order = PROFILES.map((_, k) => PROFILES[(k + rotate) % PROFILES.length]);
  return [...order, order[0]];
}

/** Transporte de um jogador numa partida (só medição). */
export interface TravelStats {
  /** Viagens por semana (todas as formas). */
  readonly tripsByWeek: readonly number[];
  readonly foot: number;
  /** Ônibus pago na hora, com bilhete e com passe. */
  readonly busCash: number;
  readonly busTicket: number;
  readonly busPass: number;
  readonly car: number;
  /** Semana em que comprou o carro; `null` se não comprou. */
  readonly carWeek: number | null;
  /** Passes comprados (inclui renovações) e renovações (compra com 1 semana restante). */
  readonly passBought: number;
  readonly passRenewed: number;
  /** Menor saldo durante a semana 1. */
  readonly minMoneyWeek1: number;
  readonly fridgeBought: boolean;
  readonly bedBought: boolean;
}

export interface GameStats {
  readonly seed: number;
  readonly final: GameState;
  /** Perfil de cada jogador na ordem do turno. */
  readonly profiles: readonly string[];
  readonly winner: number;
  /** Decisões (DoAction + Walk + ChooseEvent) e ações (DoAction) do jogador 0, por semana. */
  readonly decisions: readonly number[];
  readonly actions: readonly number[];
  readonly hospital: boolean;
  readonly burnout: boolean;
  readonly events: number;
  readonly travel: readonly TravelStats[];
}

/** Pontos de extensão opcionais da simulação (sem eles, cada jogador joga com o perfil dado). */
export interface SimHooks {
  readonly weeks?: number;
  /** Elenco inicial opcional para controlar o sorteio dos papéis. */
  readonly seats?: readonly Seat[];
  /** Decide o turno atual no lugar de `botChoose(state)`. */
  readonly choose?: (state: GameState) => BotChoice;
  /** Chamado depois de cada passo, com o estado de antes e o resultado. */
  readonly onStep?: (before: GameState, result: StepResult) => void;
  /** Ajusta a partida antes do primeiro passo (já com os perfis do elenco), por exemplo para dar os papéis. */
  readonly setup?: (state: GameState) => GameState;
}

/**
 * Os lugares do solo, todos automáticos e com os perfis dados. A partida começa como uma partida só de bots: cada lugar,
 * o 0 inclusive, já sai com o papel que o seu perfil escolhe entre os oferecidos.
 */
export function botSeats(profiles: readonly string[]): readonly Seat[] {
  return (balance.solo.players as readonly Seat[]).map((seat, i) => ({ ...seat, kind: "bot", profile: profiles[i] }));
}

/** Joga uma partida inteira com os perfis dados (um por jogador). */
export function simulate(seed: number, profiles: readonly string[], hooks: SimHooks = {}): GameStats {
  let state = newGame(seed, hooks.seats ?? botSeats(profiles), hooks.weeks);
  const weeks = state.weeks ?? balance.weeks;
  if (hooks.seats) {
    state = { ...state, players: state.players.map((player, i) => ({ ...player, kind: "bot", profile: profiles[i] })) };
  }
  if (hooks.setup) state = hooks.setup(state);
  const decisions: number[] = Array.from({ length: weeks }, () => 0);
  const actions: number[] = Array.from({ length: weeks }, () => 0);
  let burnout = false;
  let guard = 0;
  const log = state.players.map(() => ({
    tripsByWeek: Array.from({ length: weeks }, () => 0),
    foot: 0, busCash: 0, busTicket: 0, busPass: 0, car: 0,
    carWeek: null as number | null, passBought: 0, passRenewed: 0,
    minMoneyWeek1: moneyOf(state.players[0]), fridgeBought: false, bedBought: false,
  }));
  while (state.phase === "playing") {
    if (++guard > 20_000) throw new Error("simulação não terminou");
    const week = state.week;
    const turn = state.turn;
    const choice = hooks.choose ? hooks.choose(state) : botChoose(state);
    const result = step({ ...state, rngState: choice.rngState }, { ...choice.action, by: turn });
    const passBefore = state.players[turn].transport.pass;
    hooks.onStep?.(state, result);
    state = result.state;
    for (const e of result.events) {
      if (e.type === "Walked") {
        const t = log[e.player];
        t.tripsByWeek[week - 1]++;
        if (!e.mode) t.foot++;
        else if (e.mode === "car") t.car++;
        else if (e.pass) t.busPass++;
        else if (e.ticket) t.busTicket++;
        else t.busCash++;
      } else if (e.type === "ActionDone") {
        const t = log[e.player];
        if (e.vehicle) t.carWeek = week;
        if (e.pass) {
          t.passBought++;
          if (passBefore === 1) t.passRenewed++;
        }
        if (e.unlocked === "fridge") t.fridgeBought = true;
        if (e.unlocked === "bed") t.bedBought = true;
      }
    }
    if (week === 1) state.players.forEach((p, i) => (log[i].minMoneyWeek1 = Math.min(log[i].minMoneyWeek1, moneyOf(p))));
    if (turn === 0) {
      const a = choice.action;
      if (a.type === "DoAction" || a.type === "Walk" || a.type === "ChooseEvent") decisions[week - 1]++;
      if (a.type === "DoAction") actions[week - 1]++;
    }
    if (result.events.some((e: GameEvent) => e.type === "WeekEnded" && e.summary.players.some((p) => p.maintenance.burnout))) burnout = true;
  }
  const winner = state.result!.winner;
  return {
    seed,
    final: state,
    profiles,
    winner,
    decisions,
    actions,
    hospital: state.players.some((p) => p.hospitalCount > 0),
    burnout,
    events: 0,
    travel: log,
  };
}

/** Semente da i-ésima partida (espalha a sequência do LCG para não correlacionar sementes vizinhas). */
export function seedAt(i: number): number {
  let s = 0x9e3779b9;
  for (let k = 0; k <= i; k++) s = nextRandom(s);
  return s;
}

export interface Report {
  readonly games: number;
  readonly winShare: Readonly<Record<string, number>>;
  readonly hospitalRate: number;
  readonly burnoutRate: number;
  readonly objectiveRate: Readonly<Record<string, number>>;
  readonly objectiveOverall: number;
  readonly avgScore: Readonly<Record<string, number>>;
  readonly avgMoney: Readonly<Record<string, number>>;
  readonly avgActionsPerWeek: number;
  readonly avgDecisionsPerWeek: number;
}

/** Resume um lote. `label(i)` dá o rótulo do jogador i (perfil, ou `humano:perfil`). */
export function summarize(runs: readonly GameStats[], label: (stats: GameStats, player: number) => string): Report {
  const wins: Record<string, number> = {};
  const objective: Record<string, [number, number]> = {};
  const score: Record<string, [number, number]> = {};
  const money: Record<string, [number, number]> = {};
  let hospital = 0;
  let burnout = 0;
  let objectiveDone = 0;
  let actions = 0;
  let decisions = 0;
  for (const run of runs) {
    wins[label(run, run.winner)] = (wins[label(run, run.winner)] ?? 0) + 1;
    if (run.hospital) hospital++;
    if (run.burnout) burnout++;
    run.final.players.forEach((player, i) => {
      const key = label(run, i);
      const result = run.final.result!.ranking.find((r) => r.player === i)!;
      (objective[key] ??= [0, 0])[0] += player.objective.done ? 1 : 0;
      objective[key][1]++;
      (score[key] ??= [0, 0])[0] += result.score;
      score[key][1]++;
      (money[key] ??= [0, 0])[0] += moneyOf(player);
      money[key][1]++;
      if (player.objective.done) objectiveDone++;
    });
    actions += run.actions.reduce((a, b) => a + b, 0) / run.actions.length;
    decisions += run.decisions.reduce((a, b) => a + b, 0) / run.decisions.length;
  }
  const ratio = (m: Record<string, [number, number]>) => Object.fromEntries(Object.entries(m).map(([k, [a, b]]) => [k, a / b]));
  return {
    games: runs.length,
    winShare: Object.fromEntries(Object.entries(wins).map(([k, v]) => [k, v / runs.length])),
    hospitalRate: hospital / runs.length,
    burnoutRate: burnout / runs.length,
    objectiveRate: ratio(objective),
    objectiveOverall: objectiveDone / runs.reduce((total, run) => total + run.final.players.length, 0),
    avgScore: ratio(score),
    avgMoney: ratio(money),
    avgActionsPerWeek: actions / runs.length,
    avgDecisionsPerWeek: decisions / runs.length,
  };
}

/** Quarteto: os 4 participantes, todos bots (os três perfis, um deles em dois lugares; a ordem gira com a semente). */
export function triangle(games: number): Report {
  return summarize(triangleRuns(games), (run, player) => run.profiles[player]);
}

/** Jogo de verdade: um jogador-modelo (perfil dado, no lugar do humano) contra Bot Grana, Bot Zen e Bot Estudo. */
export function versus(games: number, model: string): Report {
  const roster = [model, ...balance.solo.players.slice(1).map((p) => p.profile as string)];
  const runs: GameStats[] = [];
  for (let i = 0; i < games; i++) runs.push(simulate(seedAt(i), roster));
  return summarize(runs, (_run, player) => (player === 0 ? `modelo:${model}` : roster[player]));
}

/** Medidas de transporte por rótulo (perfil), a partir de um lote. Só relata; não é meta. */
export interface TravelReport {
  readonly tripsPerWeek: number;
  readonly share: { readonly foot: number; readonly busCash: number; readonly busTicket: number; readonly busPass: number; readonly car: number };
  readonly carBoughtRate: number;
  readonly carAvgWeek: number | null;
  readonly passBoughtRate: number;
  readonly passRenewedRate: number;
  readonly fridgeRate: number;
  readonly bedRate: number;
  readonly minMoneyWeek1: number;
  readonly avgMinMoneyWeek1: number;
}

export function travelSummary(runs: readonly GameStats[], label: (stats: GameStats, player: number) => string): Readonly<Record<string, TravelReport>> {
  const acc: Record<string, TravelStats[]> = {};
  for (const run of runs) run.travel.forEach((t, i) => (acc[label(run, i)] ??= []).push(t));
  const out: Record<string, TravelReport> = {};
  for (const [key, list] of Object.entries(acc)) {
    const n = list.length;
    const sum = (f: (t: TravelStats) => number) => list.reduce((a, t) => a + f(t), 0);
    const trips = sum((t) => t.foot + t.busCash + t.busTicket + t.busPass + t.car) || 1;
    const carWeeks = list.filter((t) => t.carWeek !== null).map((t) => t.carWeek as number);
    out[key] = {
      tripsPerWeek: trips / n / balance.weeks,
      share: { foot: sum((t) => t.foot) / trips, busCash: sum((t) => t.busCash) / trips, busTicket: sum((t) => t.busTicket) / trips, busPass: sum((t) => t.busPass) / trips, car: sum((t) => t.car) / trips },
      carBoughtRate: carWeeks.length / n,
      carAvgWeek: carWeeks.length ? carWeeks.reduce((a, b) => a + b, 0) / carWeeks.length : null,
      passBoughtRate: list.filter((t) => t.passBought > 0).length / n,
      passRenewedRate: list.filter((t) => t.passRenewed > 0).length / n,
      fridgeRate: list.filter((t) => t.fridgeBought).length / n,
      bedRate: list.filter((t) => t.bedBought).length / n,
      minMoneyWeek1: Math.min(...list.map((t) => t.minMoneyWeek1)),
      avgMinMoneyWeek1: sum((t) => t.minMoneyWeek1) / n,
    };
  }
  return out;
}

/** O lote do quarteto, devolvendo as partidas (para medir o transporte). Nome histórico: era o triângulo de 3 bots. */
export function triangleRuns(games: number): readonly GameStats[] {
  const runs: GameStats[] = [];
  for (let i = 0; i < games; i++) runs.push(simulate(seedAt(i), quartet(i % PROFILES.length)));
  return runs;
}

/** O mesmo lote do solo (modelo no lugar do humano), devolvendo as partidas. */
export function versusRuns(games: number, model: string): readonly GameStats[] {
  const roster = [model, ...balance.solo.players.slice(1).map((p) => p.profile as string)];
  const runs: GameStats[] = [];
  for (let i = 0; i < games; i++) runs.push(simulate(seedAt(i), roster));
  return runs;
}
