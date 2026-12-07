// Medidas do banco para o relatório dos bots (só para medir; não fazem parte do jogo). Determinístico: a mesma semente e o
// mesmo número de partidas geram o mesmo texto. Usa as mesmas partidas do relatório de dominância (4 estratégias, 4
// lugares) e um segundo lote, pareado, para comparar quem deposita com quem nunca deposita.
import { bankPlaceId, botChoose, moneyOf } from "../rules";
import type { BankOp, GameEvent, GameState, StepResult } from "../rules";
import { chooseFor } from "./bot-strategies";
import { gameSeed, lineupFor } from "./dominance-report";
import type { ReportOptions } from "./dominance-report";
import { quartet, simulate } from "./sim";

/** Metas do banco (cada uma vira um alerta quando estoura). */
export const BANK_TARGETS = {
  /** Horas por semana no banco (operações), em média por jogador. */
  hoursPerWeek: 1.5,
  /** Horas por semana no banco somando as viagens até ele. */
  hoursPerWeekWithTrips: 3.5,
  /** Fração das disputas diretas em que quem nunca deposita fica à frente (faixa). */
  neverShare: { min: 0.35, max: 0.55 },
  /** Perda média com assaltos por partida, como fração da renda média (faixa). */
  robberyShareOfIncome: { min: 0.01, max: 0.05 },
  /** Maior perda num único assalto. */
  maxRobbery: 200,
  /** Fração de jogadores que terminam a partida com dívida, por estratégia (as ausentes são só informativas). */
  endWithDebt: { grana: 0.15, zen: 0.15, equilibrado: 0.15, estudo: 0.35 } as Readonly<Record<string, number>>,
  /** Dívida média ao fim da partida. */
  meanFinalDebt: 25,
  /** Fração de jogadores despejados ao menos uma vez. */
  evicted: 0.05,
  /** Fração de jogadores que terminam com dívida (todas as estratégias). */
  endWithDebtAll: 0.15,
  /** Fração das sementes em que o bot que gasta tudo na semana 1 começa a semana 8 sem dívida e empregado (mínimo). */
  spenderRecovered: 0.95,
  /** Fração de jogadores sem saída. */
  stuck: 0,
} as const;

const WEEKS = 12;

interface PlayerLog {
  readonly strategy: string;
  /** Horas gastas em operações no banco. */
  bankHours: number;
  /** Horas gastas caminhando até o banco (viagens cujo destino é o banco). */
  tripHours: number;
  readonly ops: Record<BankOp, number>;
  /** Renda: salário dos turnos e prêmios de evento (empréstimo e saque não contam). */
  income: number;
  /** Dinheiro perdido em assaltos e quantos assaltos. */
  robbed: number;
  robberies: number;
  /** Maior perda num único assalto. */
  maxRobbery: number;
  interest: number;
  finalDebt: number;
  finalBank: number;
  /** Maior dívida da partida. */
  peakDebt: number;
  /** Aluguéis vencidos, pagos em casa, cobrados na virada sem atraso e atrasados (com multa). */
  rentDue: number;
  rentAtHome: number;
  rentAuto: number;
  rentLate: number;
  rentFines: number;
  /** Avisos de despejo, despejos, semanas sem-teto, renegociações, bicos e descansos no parque. */
  notices: number;
  evictions: number;
  homelessWeeks: number;
  renegotiations: number;
  gigs: number;
  parkRests: number;
}

const emptyLog = (strategy: string): PlayerLog => ({
  strategy, bankHours: 0, tripHours: 0, ops: { deposit: 0, withdraw: 0, borrow: 0, repay: 0 }, income: 0, robbed: 0, robberies: 0, maxRobbery: 0, interest: 0, finalDebt: 0, finalBank: 0, peakDebt: 0,
  rentDue: 0, rentAtHome: 0, rentAuto: 0, rentLate: 0, rentFines: 0,
  notices: 0, evictions: 0, homelessWeeks: 0, renegotiations: 0, gigs: 0, parkRests: 0,
});

function observe(logs: readonly PlayerLog[], before: GameState, result: StepResult): void {
  for (const event of result.events as readonly GameEvent[]) {
    if (event.type === "BankDone") {
      logs[event.player].bankHours += event.hours;
      logs[event.player].ops[event.op]++;
    } else if (event.type === "Walked" && event.to === bankPlaceId) {
      logs[event.player].tripHours += event.hours;
    } else if (event.type === "ActionDone") {
      if (event.deltas.money > 0) logs[event.player].income += event.deltas.money;
      if (event.actionId === "renegotiate") logs[event.player].renegotiations++;
      if (event.actionId === "odd_job") logs[event.player].gigs++;
      if (event.actionId === "rest_park") logs[event.player].parkRests++;
      if (event.actionId === "pay_rent") {
        logs[event.player].rentDue++;
        logs[event.player].rentAtHome++;
      }
    } else if (event.type === "EventChosen") {
      if (event.deltas.money > 0) logs[event.player].income += event.deltas.money;
      if (event.eventId === "assalto") {
        logs[event.player].robbed += -event.deltas.money;
        logs[event.player].robberies++;
        logs[event.player].maxRobbery = Math.max(logs[event.player].maxRobbery, -event.deltas.money);
      }
    } else if (event.type === "WeekEnded") {
      for (const row of event.summary.players) {
        const log = logs[row.player];
        const m = row.maintenance;
        log.interest += m.interest;
        if (m.evictionNotice) log.notices++;
        if (m.evicted) log.evictions++;
        if (m.homelessHealth < 0) log.homelessWeeks++;
        if (m.rentLate) {
          log.rentDue++;
          log.rentLate++;
          log.rentFines += m.rentFine;
        } else if (m.rentPaid > 0) {
          log.rentDue++;
          log.rentAuto++;
        }
      }
    }
  }
  result.state.players.forEach((player, seat) => (logs[seat].peakDebt = Math.max(logs[seat].peakDebt, player.debt)));
  void before;
}

export interface GameBank {
  readonly logs: readonly PlayerLog[];
  readonly final: GameState;
}

/** Joga as partidas do relatório (as mesmas sementes e estratégias) e guarda o que o banco fez em cada uma. */
export function runBankBatch(options: ReportOptions): readonly GameBank[] {
  const games: GameBank[] = [];
  for (let i = 0; i < options.games; i++) {
    const seed = gameSeed(options.seed, i);
    const lineup = lineupFor(seed);
    const logs = lineup.map((strategy) => emptyLog(strategy.id));
    const stats = simulate(seed, lineup.map((strategy) => strategy.id), {
      choose: (state) => chooseFor(lineup[state.turn], state),
      onStep: (before, result) => observe(logs, before, result),
    });
    stats.final.players.forEach((player, seat) => {
      logs[seat].finalDebt = player.debt;
      logs[seat].finalBank = player.bank;
    });
    games.push({ logs, final: stats.final });
  }
  return games;
}

const mean = (values: readonly number[]) => (values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length);
const comma = (text: string) => text.replace(".", ",");
const num = (value: number, digits = 1) => comma(value.toFixed(digits));
const pct = (value: number, digits = 1) => `${comma((value * 100).toFixed(digits))}%`;
const ratio = (part: number, whole: number) => (whole === 0 ? 0 : part / whole);

export interface BankSummary {
  readonly games: number;
  readonly players: number;
  /** Horas por semana no banco: operações, e operações mais viagens ao banco. */
  readonly hoursPerWeek: number;
  readonly hoursPerWeekWithTrips: number;
  readonly opsPerGame: Readonly<Record<BankOp, number>>;
  readonly incomePerGame: number;
  readonly robbedPerGame: number;
  readonly robberiesPerGame: number;
  readonly robberyShare: number;
  readonly maxRobbery: number;
  readonly endWithDebt: number;
  readonly meanFinalDebt: number;
  readonly interestPerGame: number;
  readonly playersWhoBanked: number;
  /** Aluguel: jogadores que atrasaram ao menos um, fração dos vencimentos atrasados, pagos em casa e multas por jogador. */
  readonly rent: RentSummary;
  readonly byStrategy: readonly {
    readonly id: string;
    readonly n: number;
    readonly hoursPerWeek: number;
    readonly robbedPerGame: number;
    readonly incomePerGame: number;
    readonly endWithDebt: number;
    readonly rent: RentSummary;
  }[];
}

export interface RentSummary {
  readonly playersLate: number;
  readonly lateShare: number;
  readonly atHomeShare: number;
  readonly finesPerGame: number;
  /** Jogadores que receberam aviso de despejo, que foram despejados e que ficaram sem-teto ao menos uma semana. */
  readonly playersNotice: number;
  readonly playersEvicted: number;
  readonly playersHomeless: number;
  /** Jogadores que renegociaram a dívida. */
  readonly playersRenegotiated: number;
  /** Bicos e descansos no parque por partida e por jogador. */
  readonly gigsPerGame: number;
  readonly parkRestsPerGame: number;
}

function rentOfLogs(logs: readonly PlayerLog[]): RentSummary {
  const due = logs.reduce((sum, log) => sum + log.rentDue, 0);
  return {
    playersLate: ratio(logs.filter((log) => log.rentLate > 0).length, logs.length),
    lateShare: ratio(logs.reduce((sum, log) => sum + log.rentLate, 0), due),
    atHomeShare: ratio(logs.reduce((sum, log) => sum + log.rentAtHome, 0), due),
    finesPerGame: mean(logs.map((log) => log.rentFines)),
    playersNotice: ratio(logs.filter((log) => log.notices > 0).length, logs.length),
    playersEvicted: ratio(logs.filter((log) => log.evictions > 0).length, logs.length),
    playersHomeless: ratio(logs.filter((log) => log.homelessWeeks > 0).length, logs.length),
    playersRenegotiated: ratio(logs.filter((log) => log.renegotiations > 0).length, logs.length),
    gigsPerGame: mean(logs.map((log) => log.gigs)),
    parkRestsPerGame: mean(logs.map((log) => log.parkRests)),
  };
}

export function summarizeBank(batch: readonly GameBank[]): BankSummary {
  const all = batch.flatMap((game) => game.logs);
  const n = all.length;
  const hours = mean(all.map((log) => log.bankHours)) / WEEKS;
  const trips = mean(all.map((log) => log.tripHours)) / WEEKS;
  const income = mean(all.map((log) => log.income));
  const robbed = mean(all.map((log) => log.robbed));
  const ids = [...new Set(all.map((log) => log.strategy))].sort();
  const sumOps = (op: BankOp) => mean(all.map((log) => log.ops[op]));
  return {
    games: batch.length,
    players: n,
    hoursPerWeek: hours,
    hoursPerWeekWithTrips: hours + trips,
    opsPerGame: { deposit: sumOps("deposit"), withdraw: sumOps("withdraw"), borrow: sumOps("borrow"), repay: sumOps("repay") },
    incomePerGame: income,
    robbedPerGame: robbed,
    robberiesPerGame: mean(all.map((log) => log.robberies)),
    robberyShare: ratio(robbed, income),
    maxRobbery: Math.max(0, ...all.map((log) => log.maxRobbery)),
    endWithDebt: ratio(all.filter((log) => log.finalDebt > 0).length, n),
    meanFinalDebt: mean(all.map((log) => log.finalDebt)),
    interestPerGame: mean(all.map((log) => log.interest)),
    playersWhoBanked: ratio(all.filter((log) => log.bankHours > 0).length, n),
    rent: rentOfLogs(all),
    byStrategy: ids.map((id) => {
      const own = all.filter((log) => log.strategy === id);
      const ownIncome = mean(own.map((log) => log.income));
      return {
        id,
        n: own.length,
        hoursPerWeek: mean(own.map((log) => log.bankHours)) / WEEKS,
        robbedPerGame: mean(own.map((log) => log.robbed)),
        incomePerGame: ownIncome,
        endWithDebt: ratio(own.filter((log) => log.finalDebt > 0).length, own.length),
        rent: rentOfLogs(own),
      };
    }),
  };
}

export interface NeverDepositSummary {
  readonly games: number;
  /** Placar médio de quem deposita e de quem nunca deposita (mesmo perfil, mesma partida). */
  readonly depositScore: number;
  readonly neverScore: number;
  /** Disputa direta entre os dois lugares do mesmo perfil. */
  readonly neverAhead: number;
  readonly depositAhead: number;
  readonly ties: number;
  /** Vitórias na partida inteira (entre os quatro lugares). */
  readonly neverWins: number;
  readonly depositWins: number;
  readonly neverMoney: number;
  readonly depositMoney: number;
  /** Fração das disputas diretas em que nunca depositar fica à frente, contando empate como meia vitória. */
  readonly neverShare: number;
}

/**
 * Lote pareado: em cada partida os lugares 1 e 4 jogam o mesmo perfil de bot; um deles nunca deposita (alterna a cada
 * partida para o lugar de jogada não favorecer ninguém) e o outro segue a regra de depósito.
 */
export function runNeverDeposit(options: ReportOptions): NeverDepositSummary {
  let depositScore = 0;
  let neverScore = 0;
  let neverAhead = 0;
  let depositAhead = 0;
  let ties = 0;
  let neverWins = 0;
  let depositWins = 0;
  let neverMoney = 0;
  let depositMoney = 0;
  for (let i = 0; i < options.games; i++) {
    const seed = gameSeed(options.seed + 1, i);
    const never = i % 2 === 0 ? 3 : 0;
    const twin = never === 3 ? 0 : 3;
    const stats = simulate(seed, quartet(i % 3), { choose: (state) => botChoose(state, undefined, { deposit: state.turn !== never }) });
    const result = stats.final.result!;
    const score = (seat: number) => result.ranking.find((row) => row.player === seat)!.score;
    depositScore += score(twin);
    neverScore += score(never);
    if (score(never) > score(twin)) neverAhead++;
    else if (score(never) < score(twin)) depositAhead++;
    else ties++;
    if (stats.winner === never) neverWins++;
    if (stats.winner === twin) depositWins++;
    neverMoney += moneyOf(stats.final.players[never]);
    depositMoney += moneyOf(stats.final.players[twin]);
  }
  const g = options.games;
  return {
    games: g,
    depositScore: depositScore / g,
    neverScore: neverScore / g,
    neverAhead,
    depositAhead,
    ties,
    neverWins,
    depositWins,
    neverMoney: neverMoney / g,
    depositMoney: depositMoney / g,
    neverShare: ratio(neverAhead + ties / 2, g),
  };
}

/** Jogadores sem saída (vem do relatório de dominância, sobre as mesmas partidas). */
export interface StuckCount {
  readonly players: number;
  readonly total: number;
}

/** Uma linha da tabela de metas: a medida, o resultado, a meta e se passou. */
export interface BankCheck {
  readonly label: string;
  readonly value: string;
  readonly target: string;
  readonly ok: boolean;
}

const within = (value: number, range: { readonly min: number; readonly max: number }) => value >= range.min && value <= range.max;

/** As metas do banco conferidas contra o lote. Estratégias sem meta de dívida entram só como informação (fora daqui). */
export function bankChecks(summary: BankSummary, never: NeverDepositSummary, stuck: StuckCount): readonly BankCheck[] {
  const t = BANK_TARGETS;
  const checks: BankCheck[] = [
    { label: "Horas no banco por semana (operações, por jogador)", value: `${num(summary.hoursPerWeek, 2)} h`, target: `≤ ${num(t.hoursPerWeek)} h`, ok: summary.hoursPerWeek <= t.hoursPerWeek },
    { label: "Horas no banco por semana, somando as viagens até ele", value: `${num(summary.hoursPerWeekWithTrips, 2)} h`, target: `≤ ${num(t.hoursPerWeekWithTrips)} h`, ok: summary.hoursPerWeekWithTrips <= t.hoursPerWeekWithTrips },
    { label: "Quem nunca deposita fica à frente nas disputas diretas", value: pct(never.neverShare), target: `${pct(t.neverShare.min, 0)} a ${pct(t.neverShare.max, 0)}`, ok: within(never.neverShare, t.neverShare) },
    { label: "Perda com assaltos por partida, sobre a renda", value: `$${num(summary.robbedPerGame)} de $${num(summary.incomePerGame)} (${pct(summary.robberyShare)})`, target: `${pct(t.robberyShareOfIncome.min, 0)} a ${pct(t.robberyShareOfIncome.max, 0)}`, ok: within(summary.robberyShare, t.robberyShareOfIncome) },
    { label: "Maior perda num único assalto", value: `$${summary.maxRobbery}`, target: `≤ $${t.maxRobbery}`, ok: summary.maxRobbery <= t.maxRobbery },
  ];
  for (const row of summary.byStrategy) {
    const cap = t.endWithDebt[row.id];
    if (cap === undefined) continue;
    checks.push({ label: `Terminam com dívida: ${row.id}`, value: pct(row.endWithDebt), target: `≤ ${pct(cap, 0)}`, ok: row.endWithDebt <= cap });
  }
  checks.push({ label: "Terminam com dívida: todas as estratégias", value: pct(summary.endWithDebt), target: `≤ ${pct(t.endWithDebtAll, 0)}`, ok: summary.endWithDebt <= t.endWithDebtAll });
  checks.push({ label: "Dívida média ao fim", value: `$${num(summary.meanFinalDebt)}`, target: `≤ $${t.meanFinalDebt}`, ok: summary.meanFinalDebt <= t.meanFinalDebt });
  checks.push({ label: "Despejados ao menos uma vez", value: pct(summary.rent.playersEvicted), target: `≤ ${pct(t.evicted, 0)}`, ok: summary.rent.playersEvicted <= t.evicted });
  const stuckShare = ratio(stuck.players, stuck.total);
  checks.push({ label: "Jogadores sem saída", value: `${pct(stuckShare)} (${stuck.players} de ${stuck.total})`, target: `${pct(t.stuck, 0)}`, ok: stuckShare <= t.stuck });
  return checks;
}

/** Seção de Markdown do banco (metas, números por estratégia e a comparação de nunca depositar). */
export function renderBank(summary: BankSummary, never: NeverDepositSummary, stuck: StuckCount): string {
  const lines: string[] = [];
  lines.push("## Banco", "");
  lines.push(`Partidas: ${summary.games} · jogadores: ${summary.players} · mesmas sementes e estratégias do restante do relatório.`, "");
  lines.push("| Medida | Resultado | Meta | Situação |", "|---|---:|---:|---|");
  for (const check of bankChecks(summary, never, stuck)) lines.push(`| ${check.label} | ${check.value} | ${check.target} | ${check.ok ? "dentro da meta" : "⚠️ fora da meta"} |`);
  lines.push("");
  lines.push("### Detalhes", "");
  lines.push(`- Jogadores que usaram o banco ao menos uma vez: ${pct(summary.playersWhoBanked)}.`);
  lines.push(`- Operações por partida e por jogador: depositar ${num(summary.opsPerGame.deposit)}, sacar ${num(summary.opsPerGame.withdraw)}, pegar empréstimo ${num(summary.opsPerGame.borrow)}, pagar dívida ${num(summary.opsPerGame.repay)}.`);
  lines.push(`- Assaltos por partida e por jogador: ${num(summary.robberiesPerGame, 2)}.`);
  lines.push(`- Juros pagos por partida e por jogador: $${num(summary.interestPerGame)}; dívida média ao fim: $${num(summary.meanFinalDebt)}.`, "");
  lines.push("| Estratégia | Jogadores | Horas no banco por semana | Perda com assaltos | Renda | Terminam com dívida | Meta de dívida |", "|---|---:|---:|---:|---:|---:|---:|");
  for (const row of summary.byStrategy) {
    const cap = BANK_TARGETS.endWithDebt[row.id];
    lines.push(`| ${row.id} | ${row.n} | ${num(row.hoursPerWeek, 2)} | $${num(row.robbedPerGame)} | $${num(row.incomePerGame)} | ${pct(row.endWithDebt)} | ${cap === undefined ? "só informativo" : `≤ ${pct(cap, 0)}`} |`);
  }
  lines.push("");
  lines.push("### Aluguel", "");
  lines.push("Vencimentos: fim das semanas 4, 8 e 12. Pago em casa = ação “Pagar aluguel”; atrasado = banco e mão não cobriram e a falta virou dívida com multa.", "");
  lines.push("| Estratégia | Atrasaram ao menos um | Vencimentos atrasados | Pagos em casa | Multas por partida |", "|---|---:|---:|---:|---:|");
  const rentRow = (id: string, rent: RentSummary) => `| ${id} | ${pct(rent.playersLate)} | ${pct(rent.lateShare)} | ${pct(rent.atHomeShare)} | $${num(rent.finesPerGame)} |`;
  for (const row of summary.byStrategy) lines.push(rentRow(row.id, row.rent));
  lines.push(rentRow("todos", summary.rent));
  lines.push("");
  lines.push("### Despejo e rede de segurança", "");
  lines.push("Aviso = o aluguel atrasou e abriu a semana de graça; despejado = o aluguel continuou em aberto no fim da graça. Bicos e descansos no parque são por partida e por jogador.", "");
  lines.push("| Estratégia | Receberam aviso | Despejados | Sem-teto | Renegociaram | Bicos | Descansos no parque |", "|---|---:|---:|---:|---:|---:|---:|");
  const evictionRow = (id: string, rent: RentSummary) =>
    `| ${id} | ${pct(rent.playersNotice)} | ${pct(rent.playersEvicted)} | ${pct(rent.playersHomeless)} | ${pct(rent.playersRenegotiated)} | ${num(rent.gigsPerGame)} | ${num(rent.parkRestsPerGame)} |`;
  for (const row of summary.byStrategy) lines.push(evictionRow(row.id, row.rent));
  lines.push(evictionRow("todos", summary.rent));
  lines.push("");
  lines.push("### Nunca depositar × depositar", "");
  lines.push(`Em cada uma das ${never.games} partidas, dois lugares jogam o mesmo perfil de bot; um deles nunca deposita (alterna entre o 1º e o 4º lugar) e o outro segue a regra de depósito. Os dois pagam dívida e pegam empréstimo para comida do mesmo jeito.`, "");
  lines.push("| | Deposita | Nunca deposita |", "|---|---:|---:|");
  lines.push(`| Placar médio | ${num(never.depositScore)} | ${num(never.neverScore)} |`);
  lines.push(`| Dinheiro total médio ao fim | $${num(never.depositMoney)} | $${num(never.neverMoney)} |`);
  lines.push(`| À frente na disputa direta | ${never.depositAhead} | ${never.neverAhead} (empates: ${never.ties}) |`);
  lines.push(`| Vitórias na partida (entre os 4 lugares) | ${never.depositWins} | ${never.neverWins} |`);
  lines.push("");
  return lines.join("\n");
}

/** Joga os dois lotes e devolve a seção do banco (sem gravar nada). */
export function buildBankSection(
  options: ReportOptions,
  stuck: StuckCount,
): { readonly markdown: string; readonly summary: BankSummary; readonly never: NeverDepositSummary; readonly checks: readonly BankCheck[] } {
  const summary = summarizeBank(runBankBatch(options));
  const never = runNeverDeposit(options);
  return { markdown: renderBank(summary, never, stuck), summary, never, checks: bankChecks(summary, never, stuck) };
}
