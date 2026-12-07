// Harness dos pets: métricas no relatório normal e a disputa pareada (com pet × sem pet, mesmo perfil). Só para medir;
// não faz parte do jogo. Determinístico: a mesma semente e o mesmo número de partidas geram o mesmo texto.
import petsData from "../content/pets.json";
import type { RoleId } from "../rules";
import { drawBelow, nextRandom } from "../rules/rng";
import { AVAILABLE, strategyById } from "./bot-strategies";
import type { AvailableStrategy } from "./bot-strategies";
import { CATEGORIES, gameSeed, playGame, SEATS } from "./dominance-report";
import type { GameRecord } from "./dominance-report";
import { freeRoles, withRoles } from "./role-assign";

/** Metas do relatório normal. */
export const PET_TARGETS = {
  owners: { min: 0.3, max: 0.7 },
  winGap: 0.1,
  points: { min: 15, max: 27 },
  gone: { min: 0.05, max: 0.2 },
  winnerShare: 0.08,
  strategyWinRate: 0.4,
  duel: { min: 0.5, max: 0.6 },
} as const;

/** Estratégias que compram pet (as da tabela de content/pets.json › bots.preference): as que entram na disputa. */
export const PET_STRATEGIES: readonly AvailableStrategy[] = AVAILABLE.filter(
  (strategy) => (petsData.bots.preference as Readonly<Record<string, string>>)[strategy.profile ?? strategy.id] !== undefined,
);

// ---------- variantes (só no harness) ----------

/** Variante de números do pet para o teste A × B: pontos por humor (índice = humor) e ração a mais em cada pet. */
export interface PetVariant {
  readonly id: string;
  readonly label: string;
  readonly byMood: readonly number[];
  readonly foodExtra: number;
  /** Última semana de compra (padrão: a do conteúdo). */
  readonly lastWeek?: number;
}

/**
 * Roda `run` com os números da variante no lugar dos do conteúdo e devolve tudo como estava. As regras leem esses
 * números a cada chamada, então a troca vale para a partida inteira. Só o harness faz isso.
 */
export function withPetVariant<T>(variant: PetVariant, run: () => T): T {
  const byMood = [...petsData.points.byMood];
  const foods = petsData.pets.map((pet) => pet.food);
  const lastWeek = petsData.buy.lastWeek;
  petsData.points.byMood.splice(0, petsData.points.byMood.length, ...variant.byMood);
  petsData.pets.forEach((pet, index) => (pet.food = foods[index] + variant.foodExtra));
  if (variant.lastWeek !== undefined) petsData.buy.lastWeek = variant.lastWeek;
  try {
    return run();
  } finally {
    petsData.points.byMood.splice(0, petsData.points.byMood.length, ...byMood);
    petsData.pets.forEach((pet, index) => (pet.food = foods[index]));
    petsData.buy.lastWeek = lastWeek;
  }
}

// ---------- relatório normal ----------

const ratio = (part: number, whole: number) => (whole === 0 ? 0 : part / whole);
const mean = (values: readonly number[]) => (values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length);

export interface PetAnalysis {
  readonly players: number;
  readonly owners: number;
  readonly ownerRate: number;
  readonly winRateOwners: number;
  readonly winRateOthers: number;
  readonly meanPointsOwners: number;
  readonly bought: number;
  readonly gone: number;
  readonly goneRate: number;
  /** Fração de Pet nos pontos brutos somados dos vencedores. */
  readonly winnerShare: number;
  readonly byStrategy: ReadonlyArray<{ readonly id: string; readonly label: string; readonly n: number; readonly ownerRate: number; readonly winRate: number; readonly meanPoints: number }>;
}

export function analyzePets(records: readonly GameRecord[]): PetAnalysis {
  const all = records.flatMap((game) => game.players.map((player) => ({ ...player, won: player.seat === game.winnerSeat })));
  const owners = all.filter((player) => player.pet.bought > 0);
  const others = all.filter((player) => player.pet.bought === 0);
  const winners = all.filter((player) => player.won);
  const gross = winners.reduce((sum, player) => sum + CATEGORIES.reduce((acc, key) => acc + player.breakdown[key], 0), 0);
  const bought = all.reduce((sum, player) => sum + player.pet.bought, 0);
  const gone = all.reduce((sum, player) => sum + player.pet.gone, 0);
  return {
    players: all.length,
    owners: owners.length,
    ownerRate: ratio(owners.length, all.length),
    winRateOwners: ratio(owners.filter((player) => player.won).length, owners.length),
    winRateOthers: ratio(others.filter((player) => player.won).length, others.length),
    meanPointsOwners: mean(owners.map((player) => player.pet.points)),
    bought,
    gone,
    goneRate: ratio(gone, bought),
    winnerShare: ratio(winners.reduce((sum, player) => sum + player.breakdown.pet, 0), gross),
    byStrategy: AVAILABLE.map((strategy) => {
      const rows = all.filter((player) => player.strategy === strategy.id);
      const own = rows.filter((player) => player.pet.bought > 0);
      return {
        id: strategy.id,
        label: strategy.label,
        n: rows.length,
        ownerRate: ratio(own.length, rows.length),
        winRate: ratio(rows.filter((player) => player.won).length, rows.length),
        meanPoints: mean(own.map((player) => player.pet.points)),
      };
    }),
  };
}

// ---------- disputa pareada ----------

export interface DuelAnalysis {
  readonly games: number;
  /** Partidas em que o lugar com pet terminou com mais pontos que o par sem pet. */
  readonly ahead: number;
  readonly aheadRate: number;
  readonly ties: number;
  /** Partidas em que o lugar com pet chegou a comprar. */
  readonly boughtRate: number;
  readonly meanGap: number;
  /** Com pet à frente, só nas partidas em que o lugar com pet comprou. */
  readonly aheadWhenBought: number;
  readonly byStrategy: ReadonlyArray<{ readonly id: string; readonly label: string; readonly games: number; readonly aheadRate: number; readonly boughtRate: number }>;
}

const SALT_DUEL = 0x68e31da4;

/**
 * Elenco da i-ésima partida da disputa: o perfil pareado gira entre os que compram pet e ocupa o 1º e o 4º lugares; os
 * 2 lugares do meio sorteiam outras estratégias, sem repetir. O lugar com pet alterna entre o 1º (partidas pares) e o 4º.
 */
export function duelLineup(seed: number, index: number): { readonly lineup: readonly AvailableStrategy[]; readonly petSeat: number; readonly plainSeat: number } {
  const paired = PET_STRATEGIES[index % PET_STRATEGIES.length];
  const pool = AVAILABLE.filter((strategy) => strategy.id !== paired.id);
  let rng = nextRandom((seed ^ SALT_DUEL) >>> 0);
  for (let k = pool.length - 1; k > 0; k--) {
    const draw = drawBelow(rng, k + 1);
    rng = draw.rngState;
    [pool[k], pool[draw.value]] = [pool[draw.value], pool[k]];
  }
  const petSeat = index % 2 === 0 ? 0 : SEATS - 1;
  return { lineup: [paired, pool[0], pool[1], paired], petSeat, plainSeat: SEATS - 1 - petSeat };
}

/** Os dois lugares pareados recebem o mesmo papel (o da escolha normal do 1º lugar); os do meio, a escolha normal. */
function pairedRoles(lineup: readonly AvailableStrategy[], seed: number) {
  return (state: Parameters<ReturnType<typeof freeRoles>>[0]) => {
    const role = freeRoles(lineup, seed)(state).players[0].role.id as RoleId;
    return withRoles(state, lineup, seed, new Map([[0, role], [SEATS - 1, role]]));
  };
}

export function runDuel(options: { readonly games: number; readonly seed: number }): DuelAnalysis {
  const rows: { strategy: string; ahead: boolean; tie: boolean; bought: boolean; gap: number }[] = [];
  for (let i = 0; i < options.games; i++) {
    const seed = gameSeed(options.seed, i);
    const { lineup, petSeat, plainSeat } = duelLineup(seed, i);
    const game = playGame(seed, lineup, pairedRoles(lineup, seed), (seat) => (seat === plainSeat ? { pets: false } : {}));
    const withPet = game.players[petSeat];
    const without = game.players[plainSeat];
    rows.push({ strategy: lineup[0].id, ahead: withPet.score > without.score, tie: withPet.score === without.score, bought: withPet.pet.bought > 0, gap: withPet.score - without.score });
  }
  return {
    games: rows.length,
    ahead: rows.filter((row) => row.ahead).length,
    aheadRate: ratio(rows.filter((row) => row.ahead).length, rows.length),
    ties: rows.filter((row) => row.tie).length,
    boughtRate: ratio(rows.filter((row) => row.bought).length, rows.length),
    meanGap: mean(rows.map((row) => row.gap)),
    aheadWhenBought: ratio(rows.filter((row) => row.bought && row.ahead).length, rows.filter((row) => row.bought).length),
    byStrategy: PET_STRATEGIES.map((strategy) => {
      const own = rows.filter((row) => row.strategy === strategy.id);
      return { id: strategy.id, label: strategy.label, games: own.length, aheadRate: ratio(own.filter((row) => row.ahead).length, own.length), boughtRate: ratio(own.filter((row) => row.bought).length, own.length) };
    }),
  };
}

// ---------- texto ----------

const comma = (text: string) => text.replace(".", ",");
export const num = (value: number, digits = 1) => comma(value.toFixed(digits));
export const pct = (value: number, digits = 1) => `${comma((value * 100).toFixed(digits))}%`;
const mark = (ok: boolean) => (ok ? "ok" : "⚠️ fora");
const table = (header: readonly string[], rows: readonly (readonly string[])[]) =>
  [`| ${header.join(" | ")} |`, `|${header.map((_, i) => (i === 0 ? "---" : "---:")).join("|")}|`, ...rows.map((row) => `| ${row.join(" | ")} |`)].join("\n");

export interface PetCheck {
  readonly label: string;
  readonly value: string;
  readonly target: string;
  readonly ok: boolean;
}

/** As metas do relatório normal, com o valor medido. `pointsRange` muda com a variante (A: 15–27; B: 10–20). */
export function petChecks(analysis: PetAnalysis, pointsRange: { readonly min: number; readonly max: number } = PET_TARGETS.points): readonly PetCheck[] {
  const gap = Math.abs(analysis.winRateOwners - analysis.winRateOthers);
  const t = PET_TARGETS;
  return [
    { label: "Jogadores com pet", value: pct(analysis.ownerRate), target: `${pct(t.owners.min, 0)} a ${pct(t.owners.max, 0)}`, ok: analysis.ownerRate >= t.owners.min && analysis.ownerRate <= t.owners.max },
    {
      label: "Vitória com pet × sem pet",
      value: `${pct(analysis.winRateOwners)} × ${pct(analysis.winRateOthers)} (${num(gap * 100)} p.p.)`,
      target: `diferença ≤ ${num(t.winGap * 100, 0)} p.p.`,
      ok: gap <= t.winGap,
    },
    { label: "Pontos médios de Pet entre os donos", value: num(analysis.meanPointsOwners), target: `${pointsRange.min} a ${pointsRange.max}`, ok: analysis.meanPointsOwners >= pointsRange.min && analysis.meanPointsOwners <= pointsRange.max },
    { label: "Pets que fogem", value: `${pct(analysis.goneRate)} (${analysis.gone} de ${analysis.bought})`, target: `${pct(t.gone.min, 0)} a ${pct(t.gone.max, 0)}`, ok: analysis.goneRate >= t.gone.min && analysis.goneRate <= t.gone.max },
    { label: "Pet nos pontos do vencedor", value: pct(analysis.winnerShare), target: `≤ ${pct(t.winnerShare, 0)}`, ok: analysis.winnerShare <= t.winnerShare },
  ];
}

/** Seção de Pets do relatório normal (vai no fim do relatório de dominância). */
export function renderPets(analysis: PetAnalysis, before?: PetAnalysis): string {
  const lines: string[] = ["## Pets", ""];
  lines.push(
    `Bots compram o pet do perfil (Zen: Gato, Estudo: Calopsita, Grana: Tartaruga, Equilibrado: Cachorro) entre as semanas ${petsData.bots.buyFromWeek} e ${petsData.bots.buyToWeek}, com $${petsData.bots.minCash} ou mais (mão + banco) e sem dívida, e cuidam toda semana com $${petsData.bots.careMinCash} ou mais em mão. Só estudar e Só trabalhar ficam fora da tabela e não compram.`,
    "",
  );
  lines.push(table(["Métrica", "Valor", "Meta", "Situação"], petChecks(analysis).map((check) => [check.label, check.value, check.target, mark(check.ok)])));
  lines.push("");
  lines.push(
    table(
      ["Estratégia", "Jogadores", "Com pet", "Pontos de Pet (donos)", "Vitórias", ...(before ? ["Vitórias sem pets", "Variação"] : [])],
      analysis.byStrategy.map((row) => {
        const base = before?.byStrategy.find((item) => item.id === row.id);
        return [
          row.label,
          `${row.n}`,
          pct(row.ownerRate),
          row.ownerRate > 0 ? num(row.meanPoints) : "—",
          `${pct(row.winRate)}${row.winRate > PET_TARGETS.strategyWinRate ? " ⚠️" : ""}`,
          ...(base ? [pct(base.winRate), `${num((row.winRate - base.winRate) * 100)} p.p.`] : []),
        ];
      }),
    ),
  );
  lines.push("");
  return lines.join("\n");
}

/**
 * Uma estratégia que compra pet passa de 40% de vitórias com pets e não passava (ou subiu) sem pets. Quem nunca compra
 * não pode vencer por causa do próprio pet; a variação dela aparece na tabela por estratégia.
 */
export function petDominance(analysis: PetAnalysis, before: PetAnalysis): readonly string[] {
  return analysis.byStrategy
    .filter((row) => row.ownerRate > 0 && row.winRate > PET_TARGETS.strategyWinRate)
    .filter((row) => {
      const base = before.byStrategy.find((item) => item.id === row.id);
      return !base || base.winRate <= PET_TARGETS.strategyWinRate || row.winRate > base.winRate;
    })
    .map((row) => `${row.label} vence ${pct(row.winRate)} com pets (sem pets: ${pct(before.byStrategy.find((item) => item.id === row.id)?.winRate ?? 0)}).`);
}

export function renderDuel(duel: DuelAnalysis): string {
  return table(
    ["Perfil pareado", "Partidas", "Com pet à frente", "Comprou"],
    [
      ...duel.byStrategy.map((row) => [row.label, `${row.games}`, pct(row.aheadRate), pct(row.boughtRate)]),
      ["**Todos**", `${duel.games}`, `**${pct(duel.aheadRate)}**`, pct(duel.boughtRate)],
    ],
  ) + `\n\nSó nas partidas em que o lugar com pet comprou: com pet à frente em ${pct(duel.aheadWhenBought)}.`;
}

export { strategyById };
