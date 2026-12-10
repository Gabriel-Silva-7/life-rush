// Medidas do playtest de 08/12 (só para medir; não fazem parte do jogo). O playtest humano viu o que os bots simétricos
// não viam: lazer grátis rendendo mais ponto por hora que trabalho e estudo, horas sobrando na semana, dinheiro que quase
// não pontua e Casa igual para todos. Cada medida aqui vem de um passo do lote principal (ou do lote do "Só lazer"),
// observado pelo `onStep` do harness, sem mudar decisão nenhuma.
import balance from "../content/balance.json";
import scoring from "../content/scoring.json";
import { findOffer, isFood, moneyOf, offerBlocker, offerHours, offers, places, scoreOf, stepRaw, walkCost } from "../rules";
import type { GameState, PlayerState, StepResult } from "../rules";
import { AVAILABLE } from "./bot-strategies";
import type { AvailableStrategy } from "./bot-strategies";

/** Limiares dos alertas do playtest. */
export const PLAYTEST_THRESHOLDS = {
  /** Uma ação passa do limite quando rende mais de tantas vezes a mediana de trabalho e estudo (em pontos por hora). */
  actionVsWork: 2,
  /** Dois perfis com mais que isto de sobreposição na mistura de horas. */
  mixOverlap: 0.8,
  /** Os perfis "Só" contra os outros, na mistura das horas livres (o que se verifica). */
  soloOverlap: 0.6,
  /** Ações do repertório que ficaram de fora, por semana (meta com 30 h). */
  repertoireMin: 2,
  repertoireMax: 3,
  /** Horas sobrando por semana, em média, depois da semana `leftoverFromWeek - 1`. */
  leftoverHours: 2,
  leftoverFromWeek: 5,
  /** Vitória do "Só lazer" (no lote próprio). */
  leisureWinRate: 0.25,
  /** Fração mínima de jogadores com `moneyPoints` ou mais em Dinheiro. */
  moneyReach: 0.1,
  moneyPoints: 45,
  /** Riscos do pacote. */
  workOnlyWinRate: 0.4,
  moneyShareOfWinner: 0.35,
  evicted: 0.05,
} as const;

/** Tipos de hora da mistura. Os seis primeiros são os da medida; descanso, outros e sobrando fecham 100%. */
export const HOUR_KINDS = ["work", "study", "leisure", "food", "travel", "shopping", "rest", "other", "left"] as const;
export type HourKind = (typeof HOUR_KINDS)[number];
/** Os tipos da mistura comparada entre perfis. */
export const MIX_KINDS: readonly HourKind[] = ["work", "study", "leisure", "food", "travel", "shopping"];
export const HOUR_LABEL: Readonly<Record<HourKind, string>> = {
  work: "Trabalho",
  study: "Estudo",
  leisure: "Lazer",
  food: "Comida",
  travel: "Deslocamento",
  shopping: "Compras",
  rest: "Descanso",
  other: "Outros",
  left: "Sobrando",
};

/** As ações de lazer do pacote (passeio, exposição, academia e descanso na praça). */
export const LEISURE_ACTIONS: readonly string[] = ["walk_park", "culture", "train", "rest_park"];

interface ActionTally {
  uses: number;
  hours: number;
  points: number;
}

/** O que o playtest guarda de um jogador numa partida. */
export interface PlaytestSeat {
  readonly actions: Readonly<Record<string, ActionTally>>;
  readonly hours: Readonly<Record<HourKind, number>>;
  /** Horas sobrando no fim de cada semana (índice 0 = semana 1). */
  readonly leftover: readonly number[];
  readonly hungryWeeks: number;
  readonly evicted: boolean;
  readonly homeless: boolean;
  /**
   * Por semana (índice 0 = semana 1; `null` antes da semana 4): quantas ações do repertório não foram feitas, embora
   * coubessem no começo da semana (ida a pé + ação ≤ horas da semana) e o jogador tivesse o dinheiro. O repertório são as
   * ações repetíveis feitas em pelo menos 2 das 3 semanas anteriores.
   */
  readonly repertoireMissed: readonly (number | null)[];
  /** Horas livres por ação (sem deslocamento, comida, aluguel, banco, compras únicas e o descanso na praça). */
  readonly free: Readonly<Record<string, number>>;
  /** Estresse aliviado pelas horas que sobraram, por semana (0 ou negativo). */
  readonly restStress: readonly number[];
  /** Pontos de placar que esse alívio rendeu na hora (pela penalidade de Estresse). */
  readonly restPoints: number;
}

/** A penalidade de Estresse do placar para um valor de Estresse (0 ou negativa), pela regra de content/scoring.json. */
function stressPenalty(stress: number): number {
  const rule = scoring.categories.stress;
  return -Math.min(rule.max, Math.floor(Math.max(0, stress - rule.threshold) / rule.per) * rule.points);
}

/** Ação de horas livres: escolha do jogador (turno, estudo, lazer, descanso em casa, bico, cuidar do pet). */
function isFree(offer: (typeof offers)[number]): boolean {
  if (!repeatable(offer)) return false;
  if (isFood(offer) || offer.fridge < 0) return false;
  if (offer.freeRest) return false;
  return true;
}

/** As ofertas que uma chave de ação representa (o turno pelo emprego; o resto pelo `actionId`, em qualquer lugar). */
function offersOfKey(key: string): readonly (typeof offers)[number][] {
  if (key.startsWith("work_shift:")) return offers.filter((offer) => offer.kind === "work" && offer.job === key.slice("work_shift:".length));
  return offers.filter((offer) => offer.actionId === key && offer.kind !== "apply");
}

interface WeekStart {
  readonly actor: PlayerState;
  readonly weather: GameState["weather"];
  readonly news: GameState["news"];
  readonly week: number;
}

/** A ação da chave cabia no começo da semana: as regras aceitariam (com o dinheiro de então) e a ida a pé + a ação cabem. */
function fitsAtStart(start: WeekStart, key: string): boolean {
  const here = places.find((place) => place.id === start.actor.placeId);
  if (!here) return false;
  return offersOfKey(key).some((offer) => {
    const there = places.find((place) => place.id === offer.placeId);
    if (!there) return false;
    if (offerBlocker({ ...start.actor, placeId: offer.placeId, hours: 99 }, offer, start.week, start.news) !== null) return false;
    const walk = here.id === there.id ? 0 : walkCost(here, there, start.weather);
    return walk + offerHours(start.actor, offer) <= start.actor.hours;
  });
}

/** Ações que não entram na conta das que ficaram de fora: compras únicas, candidatura, aluguel, banco e pet. */
function repeatable(offer: (typeof offers)[number]): boolean {
  return !(offer.kind === "apply" || offer.unlock || offer.moves || offer.vehicle || offer.pass || offer.ticket || offer.pet || offer.petCare || offer.rent || offer.renegotiate);
}

/** Chave da ação na tabela de pontos por hora: o turno vai por emprego; o resto pelo `actionId`. */
function actionKey(placeId: string, actionId: string, jobId: string | undefined): string {
  const offer = findOffer(placeId, actionId, jobId);
  if (offer?.kind === "work" && offer.job) return `work_shift:${offer.job}`;
  if (offer?.kind === "apply") return "apply_job";
  return actionId;
}

/** Tipo de hora de uma ação do catálogo. */
function kindOf(placeId: string, actionId: string, jobId: string | undefined): HourKind {
  const offer = findOffer(placeId, actionId, jobId);
  if (!offer) return "other";
  if (offer.kind === "work" || offer.kind === "apply" || offer.pay !== undefined) return "work";
  if (actionId === "study") return "study";
  if (LEISURE_ACTIONS.includes(actionId)) return "leisure";
  if (isFood(offer) || offer.fridge < 0) return "food";
  if (offer.sleeps) return "rest";
  if (offer.unlock || offer.vehicle || offer.pass || offer.ticket || offer.pet || offer.moves) return "shopping";
  return "other";
}

/** Acompanha os passos de uma partida e devolve o que o playtest mede de cada lugar. */
export class PlaytestTracker {
  private readonly seats: Array<{
    actions: Record<string, ActionTally>;
    hours: Record<HourKind, number>;
    leftover: number[];
    hungryWeeks: number;
    evicted: boolean;
    homeless: boolean;
    repertoireMissed: (number | null)[];
    free: Record<string, number>;
    restStress: number[];
    restPoints: number;
    done: Set<string>[];
    starts: (WeekStart | null)[];
  }>;

  constructor(seats: number) {
    this.seats = Array.from({ length: seats }, () => ({
      actions: {},
      hours: Object.fromEntries(HOUR_KINDS.map((kind) => [kind, 0])) as Record<HourKind, number>,
      leftover: Array.from({ length: balance.weeks }, () => 0),
      hungryWeeks: 0,
      evicted: false,
      homeless: false,
      repertoireMissed: Array.from({ length: balance.weeks }, () => null),
      free: {},
      restStress: Array.from({ length: balance.weeks }, () => 0),
      restPoints: 0,
      done: Array.from({ length: balance.weeks }, () => new Set<string>()),
      starts: Array.from({ length: balance.weeks }, () => null),
    }));
  }

  observe(before: GameState, result: StepResult): void {
    const turn = before.turn;
    const seat = this.seats[turn];
    const actor = before.players[turn];
    const week = before.week - 1;
    // Primeiro passo do jogador nesta semana: a fotografia do começo da semana dele.
    if (before.phase === "playing" && !seat.starts[week]) seat.starts[week] = { actor, weather: before.weather, news: before.news, week: before.week };
    // Horas desta jogada antes de um eventual fim de turno (o encerramento automático vem no mesmo passo).
    const spent = result.events.reduce((sum, event) => {
      if (!("player" in event) || event.player !== turn) return sum;
      if (event.type === "Walked" || event.type === "ActionDone" || event.type === "BankDone" || event.type === "EventChosen" || event.type === "FineResolved") return sum + event.hours;
      return sum;
    }, 0);
    let stressNow = actor.stress;
    for (const event of result.events) {
      if (event.type === "TurnEnded" && event.player === turn) {
        const left = Math.max(0, actor.hours - spent);
        seat.leftover[week] = left;
        seat.hours.left += left;
        if (before.week >= 4) {
          const repertoire = [...new Set([...seat.done[week - 1], ...seat.done[week - 2], ...seat.done[week - 3]])].filter(
            (key) => [seat.done[week - 1], seat.done[week - 2], seat.done[week - 3]].filter((set) => set.has(key)).length >= 2,
          );
          const start = seat.starts[week];
          seat.repertoireMissed[week] = start ? repertoire.filter((key) => !seat.done[week].has(key) && fitsAtStart(start, key)).length : 0;
        }
      } else if (event.type === "Walked" && event.player === turn) {
        seat.hours.travel += event.hours;
      } else if (event.type === "ActionDone" && event.player === turn) {
        const kind = kindOf(event.placeId, event.actionId, event.jobId);
        seat.hours[kind] += event.hours;
        const key = actionKey(event.placeId, event.actionId, event.jobId);
        const offer = findOffer(event.placeId, event.actionId, event.jobId);
        if (offer && repeatable(offer)) seat.done[week].add(key);
        if (offer && isFree(offer)) seat.free[key] = (seat.free[key] ?? 0) + event.hours;
        // O jogador logo depois da ação (sem o fim de turno nem a virada que podem vir no mesmo passo).
        const action = { type: "DoAction" as const, placeId: event.placeId, actionId: event.actionId, ...(offer?.kind === "apply" && event.jobId ? { params: { jobId: event.jobId } } : {}) };
        const after = stepRaw(before, action).state.players[turn];
        stressNow = after.stress;
        const tally = (seat.actions[key] ??= { uses: 0, hours: 0, points: 0 });
        tally.uses++;
        tally.hours += event.hours;
        tally.points += scoreOf(after).score - scoreOf(actor).score;
      } else if ((event.type === "BankDone" || event.type === "EventChosen" || event.type === "FineResolved") && event.player === turn) {
        seat.hours.other += event.hours;
      } else if (event.type === "WeekEnded") {
        for (const row of event.summary.players) {
          const target = this.seats[row.player];
          const m = row.maintenance;
          target.restStress[event.summary.week - 1] = m.restStress;
          // Estresse na hora do descanso: o da virada (o do jogador que agiu agora já vem com a ação), mais a fome.
          const atClose = (row.player === turn ? stressNow : before.players[row.player].stress) + m.hungerStress;
          target.restPoints += stressPenalty(atClose + m.restStress) - stressPenalty(atClose);
          if (row.maintenance.mealsMissing > 0) target.hungryWeeks++;
          if (row.maintenance.evicted) target.evicted = true;
          if (row.maintenance.homelessNow) target.homeless = true;
        }
      }
    }
    // O que a contagem por evento não pegou (pegadinha, seguro) vai para "outros", pela diferença das horas.
    if (result.state.week === before.week && result.state.phase === "playing") {
      const used = actor.hours - result.state.players[turn].hours;
      const counted = result.events.reduce((sum, event) => {
        if (!("player" in event) || event.player !== turn) return sum;
        if (event.type === "Walked" || event.type === "ActionDone" || event.type === "BankDone" || event.type === "EventChosen" || event.type === "FineResolved") return sum + event.hours;
        return sum;
      }, 0);
      if (used > counted) seat.hours.other += used - counted;
    }
  }

  finish(): readonly PlaytestSeat[] {
    return this.seats.map((seat) => {
      const { done, starts, ...rest } = seat;
      void done;
      void starts;
      return rest;
    });
  }
}

// ---------- estratégia "Só lazer" ----------

/** Pesos do "Só lazer" fora do modo de trabalho: só Saúde, Felicidade e alívio de Estresse (o dinheiro quase não pesa). */
const LEISURE_WEIGHTS = { money: 1, health: 6, education: 0, happiness: 10, stress: 10 } as const;
/** Pesos do modo de trabalho (os mesmos do "Só trabalhar"). */
const WORK_WEIGHTS = { money: 10, health: 2, education: 0, happiness: 0, stress: 2 } as const;
/** Folga em $ além do aluguel e da comida até o próximo vencimento. */
const LEISURE_BUFFER = 20;

const cheapestMeal = (() => {
  const prices: number[] = [];
  for (const placeId of ["fastfood", "mercado"]) {
    for (const actionId of ["eat_fast", "buy_food_small", "buy_food", "buy_food_big"]) {
      const offer = findOffer(placeId, actionId);
      if (offer && offer.price > 0) prices.push(Math.ceil(offer.price / Math.max(1, offer.meals + Math.max(0, offer.fridge))));
    }
  }
  return prices.length > 0 ? Math.min(...prices) : 12;
})();

/**
 * Quanto o "Só lazer" precisa ter (mão + banco − dívida) para pagar o próximo aluguel e comer até lá. Abaixo disso o bot
 * joga com os pesos do "Só trabalhar" (candidata-se, trabalha); acima, só lazer.
 */
export function leisureNeed(player: Pick<PlayerState, "housing" | "mealsThisWeek">): number {
  const weeks = Math.max(1, player.housing.rentDueIn);
  const rent = player.housing.homeless ? 0 : (balance.rent.byTier as Record<string, number>)[player.housing.tier] ?? 0;
  const meals = balance.weekEnd.mealsRequired * weeks - player.mealsThisWeek;
  return rent + Math.max(0, meals) * cheapestMeal + LEISURE_BUFFER;
}

/** O "Só lazer" está no modo de trabalho (o dinheiro não cobre o próximo aluguel e a comida até lá). */
export function leisureWorks(player: PlayerState): boolean {
  return moneyOf(player) < leisureNeed(player);
}

export const LEISURE_STRATEGY: AvailableStrategy = {
  id: "so_lazer",
  label: "Só lazer",
  available: true,
  note: "passeio, exposição, academia e descanso; trabalha só quando mão + banco − dívida não cobre o próximo aluguel e a comida até lá (mais $20)",
  weights: LEISURE_WEIGHTS,
  workWeights: WORK_WEIGHTS,
  worksWhen: leisureWorks,
};

// ---------- análise ----------

const mean = (values: readonly number[]) => (values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length);
const ratio = (part: number, whole: number) => (whole === 0 ? 0 : part / whole);
const median = (values: readonly number[]) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** Um jogador do lote, com o que o playtest precisa. */
export interface PlaytestPlayer {
  readonly strategy: string;
  readonly moneyPoints: number;
  readonly playtest: PlaytestSeat;
}

export interface ActionRow {
  readonly key: string;
  readonly label: string;
  readonly kind: HourKind;
  readonly uses: number;
  readonly hours: number;
  readonly pointsPerHour: number;
  readonly pointsPerUse: number;
}

export interface MixRow {
  readonly id: string;
  readonly label: string;
  /** Fração das horas da semana (todas as horas, inclusive descanso, outros e sobrando). */
  readonly share: Readonly<Record<HourKind, number>>;
  /** Mistura renormalizada só nos seis tipos da medida. */
  readonly mix: Readonly<Record<HourKind, number>>;
  readonly leftoverLate: number;
  readonly hungryWeeks: number;
  readonly evicted: number;
  readonly homeless: number;
}

export interface PlaytestAnalysis {
  readonly actions: readonly ActionRow[];
  readonly workStudyMedian: number;
  readonly byStrategy: readonly MixRow[];
  readonly overlaps: ReadonlyArray<{ readonly a: string; readonly b: string; readonly overlap: number }>;
  readonly leftoverLate: number;
  readonly leftoverByWeek: readonly number[];
  readonly moneyReach: number;
  readonly evicted: number;
  /** Ações do repertório que ficaram de fora, por jogador e semana (semanas 4 a 12). */
  readonly repertoireMissed: number;
  /** A maior sobreposição de um perfil "Só" com outro perfil, na mistura das horas livres. */
  readonly soloOverlap: { readonly a: string; readonly b: string; readonly overlap: number } | null;
  /** Horas sobrando por semana (todas as semanas) e Estresse aliviado por elas, por jogador e semana. */
  readonly leftoverPerWeek: number;
  readonly restStressPerWeek: number;
  /** Pontos por hora da hora que sobra (pelo alívio de Estresse) e, para comparar, os dos descansos. */
  readonly restPointsPerHour: number;
  readonly restHomePointsPerHour: number;
  readonly restParkPointsPerHour: number;
  readonly alerts: readonly string[];
}

const ACTION_LABEL: Readonly<Record<string, string>> = {
  walk_park: "Passear na praça",
  culture: "Ver a exposição",
  train: "Treinar (academia)",
  rest_park: "Descansar na praça",
  rest: "Descansar em casa",
  study: "Estudar",
  cook: "Preparar e comer",
  eat_fast: "Comer no balcão",
  odd_job: "Bico",
  apply_job: "Candidatar-se",
  pay_rent: "Pagar aluguel",
  care_pet: "Cuidar do pet",
  buy_food_small: "Cesta pequena",
  buy_food: "Cesta",
  buy_food_big: "Cesta grande",
};

function labelOf(key: string): string {
  if (key.startsWith("work_shift:")) return `Turno de ${key.slice("work_shift:".length)}`;
  return ACTION_LABEL[key] ?? key;
}

function kindOfKey(key: string): HourKind {
  if (key.startsWith("work_shift:") || key === "apply_job" || key === "odd_job") return "work";
  if (key === "study") return "study";
  if (LEISURE_ACTIONS.includes(key)) return "leisure";
  if (key === "rest") return "rest";
  if (["cook", "eat_fast", "buy_food_small", "buy_food", "buy_food_big"].includes(key)) return "food";
  if (key.startsWith("buy_") || key === "move_nice") return "shopping";
  return "other";
}

/** Ações que pontuam uma vez só (fora do alerta de ponto por hora). */
const ONE_OFF = new Set(["apply_job", "pay_rent"]);

const pctOf = (value: number) => `${(value * 100).toFixed(1).replace(".", ",")}%`;

/**
 * Análise do lote principal (`players`). `mixOnly` entra só na mistura de horas por perfil (o "Só lazer", do lote dele),
 * sem mexer nas outras medidas.
 */
export function analyzePlaytest(players: readonly PlaytestPlayer[], mixOnly: readonly PlaytestPlayer[] = []): PlaytestAnalysis {
  const strategies: readonly AvailableStrategy[] = [...AVAILABLE, LEISURE_STRATEGY];
  const mixPlayers = [...players, ...mixOnly];
  const totals = new Map<string, ActionTally>();
  for (const player of players) {
    for (const [key, tally] of Object.entries(player.playtest.actions)) {
      const sum = totals.get(key) ?? { uses: 0, hours: 0, points: 0 };
      sum.uses += tally.uses;
      sum.hours += tally.hours;
      sum.points += tally.points;
      totals.set(key, sum);
    }
  }
  const actions = [...totals.entries()]
    .filter(([, tally]) => tally.hours > 0)
    .map(([key, tally]): ActionRow => ({
      key,
      label: labelOf(key),
      kind: kindOfKey(key),
      uses: tally.uses,
      hours: tally.hours,
      pointsPerHour: tally.points / tally.hours,
      pointsPerUse: tally.points / tally.uses,
    }))
    .sort((a, b) => b.pointsPerHour - a.pointsPerHour);
  const workStudy = actions.filter((row) => row.key.startsWith("work_shift:") || row.key === "study").map((row) => row.pointsPerHour);
  const workStudyMedian = median(workStudy);

  const late = (seat: PlaytestSeat) => seat.leftover.slice(PLAYTEST_THRESHOLDS.leftoverFromWeek - 1);
  const byStrategy = strategies
    .map((strategy): MixRow | null => {
      const own = mixPlayers.filter((player) => player.strategy === strategy.id);
      if (own.length === 0) return null;
      const hours = Object.fromEntries(HOUR_KINDS.map((kind) => [kind, own.reduce((sum, player) => sum + player.playtest.hours[kind], 0)])) as Record<HourKind, number>;
      const all = HOUR_KINDS.reduce((sum, kind) => sum + hours[kind], 0);
      const mixTotal = MIX_KINDS.reduce((sum, kind) => sum + hours[kind], 0);
      return {
        id: strategy.id,
        label: strategy.label,
        share: Object.fromEntries(HOUR_KINDS.map((kind) => [kind, ratio(hours[kind], all)])) as Record<HourKind, number>,
        mix: Object.fromEntries(HOUR_KINDS.map((kind) => [kind, MIX_KINDS.includes(kind) ? ratio(hours[kind], mixTotal) : 0])) as Record<HourKind, number>,
        leftoverLate: mean(own.flatMap((player) => late(player.playtest))),
        hungryWeeks: ratio(own.reduce((sum, player) => sum + player.playtest.hungryWeeks, 0), own.length * balance.weeks),
        evicted: ratio(own.filter((player) => player.playtest.evicted).length, own.length),
        homeless: ratio(own.filter((player) => player.playtest.homeless).length, own.length),
      };
    })
    .filter((row): row is MixRow => row !== null);

  // Mistura das horas livres, por ação, de cada perfil: Σ min das frações entre dois perfis.
  const freeMix = strategies
    .map((strategy) => {
      const own = mixPlayers.filter((player) => player.strategy === strategy.id);
      const hours: Record<string, number> = {};
      for (const player of own) for (const [key, value] of Object.entries(player.playtest.free)) hours[key] = (hours[key] ?? 0) + value;
      const total = Object.values(hours).reduce((sum, value) => sum + value, 0);
      return { id: strategy.id, label: strategy.label, share: Object.fromEntries(Object.entries(hours).map(([key, value]) => [key, ratio(value, total)])) as Record<string, number> };
    })
    .filter((row) => Object.keys(row.share).length > 0);
  const overlaps: Array<{ a: string; b: string; overlap: number; solo: boolean }> = [];
  for (let i = 0; i < freeMix.length; i++) {
    for (let j = i + 1; j < freeMix.length; j++) {
      const keys = new Set([...Object.keys(freeMix[i].share), ...Object.keys(freeMix[j].share)]);
      const overlap = [...keys].reduce((sum, key) => sum + Math.min(freeMix[i].share[key] ?? 0, freeMix[j].share[key] ?? 0), 0);
      overlaps.push({ a: freeMix[i].label, b: freeMix[j].label, overlap, solo: freeMix[i].id.startsWith("so_") || freeMix[j].id.startsWith("so_") });
    }
  }
  overlaps.sort((x, y) => y.overlap - x.overlap);
  const soloOverlap = overlaps.find((pair) => pair.solo) ?? null;

  const leftoverByWeek = Array.from({ length: balance.weeks }, (_, week) => mean(players.map((player) => player.playtest.leftover[week])));
  const leftoverLate = mean(players.flatMap((player) => late(player.playtest)));
  const moneyReach = ratio(players.filter((player) => player.moneyPoints >= PLAYTEST_THRESHOLDS.moneyPoints).length, players.length);
  const evicted = ratio(players.filter((player) => player.playtest.evicted).length, players.length);
  const repertoireMissed = mean(players.flatMap((player) => player.playtest.repertoireMissed.filter((value): value is number => value !== null)));
  const leftoverPerWeek = mean(players.flatMap((player) => player.playtest.leftover));
  const restStressPerWeek = mean(players.flatMap((player) => player.playtest.restStress));
  const leftoverTotal = players.reduce((sum, player) => sum + player.playtest.leftover.reduce((a, b) => a + b, 0), 0);
  const restPointsPerHour = ratio(players.reduce((sum, player) => sum + player.playtest.restPoints, 0), leftoverTotal);
  const rateOf = (key: string) => actions.find((row) => row.key === key)?.pointsPerHour ?? 0;
  const restHomePointsPerHour = rateOf("rest");
  const restParkPointsPerHour = rateOf("rest_park");

  const t = PLAYTEST_THRESHOLDS;
  const alerts: string[] = [];
  const limit = t.actionVsWork * workStudyMedian;
  for (const row of actions) {
    // Candidatura e compras únicas pontuam uma vez (Carreira, Casa): não são o que se repete na semana.
    if (ONE_OFF.has(row.key) || row.key.startsWith("buy_") || row.key === "move_nice") continue;
    if (row.pointsPerHour > limit && row.pointsPerHour > 0 && row.uses >= 20) {
      alerts.push(`${row.label} rende ${row.pointsPerHour.toFixed(2).replace(".", ",")} ponto/h, acima de ${t.actionVsWork}× a mediana de trabalho e estudo (${workStudyMedian.toFixed(2).replace(".", ",")}).`);
    }
  }
  const close = overlaps.filter((pair) => pair.overlap > t.mixOverlap);
  if (close.length > 0) {
    alerts.push(`Registrar: ${close.length} de ${overlaps.length} pares de perfis passam de ${pctOf(t.mixOverlap)} de sobreposição nas horas livres (maior: ${close[0].a} × ${close[0].b}, ${pctOf(close[0].overlap)}).`);
  }
  if (soloOverlap && soloOverlap.overlap >= t.soloOverlap) {
    alerts.push(`Um perfil "Só" passa de ${pctOf(t.soloOverlap)} de sobreposição nas horas livres (${soloOverlap.a} × ${soloOverlap.b}, ${pctOf(soloOverlap.overlap)}).`);
  }
  if (restPointsPerHour > Math.min(restHomePointsPerHour, restParkPointsPerHour)) {
    alerts.push(`A hora que sobra rende ${restPointsPerHour.toFixed(2).replace(".", ",")} ponto/h, mais que descansar (em casa ${restHomePointsPerHour.toFixed(2).replace(".", ",")}, na praça ${restParkPointsPerHour.toFixed(2).replace(".", ",")}).`);
  }
  if (leftoverLate > t.leftoverHours) alerts.push(`Sobram em média ${leftoverLate.toFixed(1).replace(".", ",")} h por semana depois da semana ${t.leftoverFromWeek - 1} (limite ${t.leftoverHours} h).`);
  if (moneyReach < t.moneyReach) alerts.push(`Só ${pctOf(moneyReach)} dos jogadores chegam a ${t.moneyPoints} pontos em Dinheiro (mínimo ${pctOf(t.moneyReach)}).`);
  if (evicted > t.evicted) alerts.push(`${pctOf(evicted)} dos jogadores foram despejados ao menos uma vez (limite ${pctOf(t.evicted)}).`);
  return { actions, workStudyMedian, byStrategy, overlaps, leftoverLate, leftoverByWeek, moneyReach, evicted, repertoireMissed, soloOverlap, leftoverPerWeek, restStressPerWeek, restPointsPerHour, restHomePointsPerHour, restParkPointsPerHour, alerts };
}

// ---------- texto ----------

const comma = (text: string) => text.replace(".", ",");
const num = (value: number, digits = 1) => comma(value.toFixed(digits));
const table = (header: readonly string[], rows: readonly (readonly string[])[]) =>
  [`| ${header.join(" | ")} |`, `|${header.map((_, i) => (i === 0 ? "---" : "---:")).join("|")}|`, ...rows.map((row) => `| ${row.join(" | ")} |`)].join("\n");

export interface LeisureLot {
  readonly games: number;
  readonly wins: number;
  readonly winRate: number;
  readonly meanScore: number;
  /** Fração das horas que o "Só lazer" passa no modo de trabalho. */
  readonly workShare: number;
}

export interface PackageRisks {
  readonly workOnlyWinRate: number;
  readonly moneyShareOfWinner: number;
  readonly stuckNotReturned: ReadonlyArray<{ readonly label: string; readonly players: number }>;
}

export function renderPlaytest(analysis: PlaytestAnalysis, leisure: LeisureLot | null, risks: PackageRisks): string {
  const t = PLAYTEST_THRESHOLDS;
  const lines: string[] = [];
  lines.push("## Playtest (08/12)", "");
  lines.push(`Horas por semana nesta medição: ${balance.hoursPerWeek} h (esgotamento ${balance.hours.burnoutNext} h, hospital ${balance.hours.hospitalNext} h).`, "");
  lines.push("### Alertas do playtest", "");
  const all = [...analysis.alerts];
  if (leisure && leisure.winRate > t.leisureWinRate) all.push(`Só lazer vence ${pctOf(leisure.winRate)} das partidas (limite ${pctOf(t.leisureWinRate)}).`);
  if (risks.workOnlyWinRate >= t.workOnlyWinRate) all.push(`Só trabalhar vence ${pctOf(risks.workOnlyWinRate)} (meta abaixo de ${pctOf(t.workOnlyWinRate)}).`);
  if (risks.moneyShareOfWinner > t.moneyShareOfWinner) all.push(`Dinheiro ocupa ${pctOf(risks.moneyShareOfWinner)} dos pontos do vencedor (limite ${pctOf(t.moneyShareOfWinner)}).`);
  for (const row of risks.stuckNotReturned) if (row.players > 0) all.push(`${row.label}: ${row.players} jogador(es) sem saída até o fim (dinheiro negativo e sem emprego).`);
  if (all.length === 0) lines.push("Nenhum alerta.");
  else for (const alert of all) lines.push(`- ⚠️ ${alert}`);
  lines.push("");

  lines.push("### Resumo", "");
  lines.push(table(["Medida", "Valor", "Alerta"], [
    ["Mediana de trabalho e estudo (ponto/h)", num(analysis.workStudyMedian, 2), "—"],
    ["Maior ação (ponto/h)", analysis.actions[0] ? `${analysis.actions[0].label} ${num(analysis.actions[0].pointsPerHour, 2)}` : "—", `> ${t.actionVsWork}× a mediana`],
    ["Maior sobreposição nas horas livres (registrar)", analysis.overlaps[0] ? `${analysis.overlaps[0].a} × ${analysis.overlaps[0].b} ${pctOf(analysis.overlaps[0].overlap)}` : "—", `> ${pctOf(t.mixOverlap)}`],
    ['Maior sobreposição de um perfil "Só"', analysis.soloOverlap ? `${analysis.soloOverlap.a} × ${analysis.soloOverlap.b} ${pctOf(analysis.soloOverlap.overlap)}` : "—", `≥ ${pctOf(t.soloOverlap)}`],
    [`Horas sobrando por semana (semana ${t.leftoverFromWeek} em diante)`, `${num(analysis.leftoverLate)} h`, `> ${t.leftoverHours} h`],
    ["Só lazer: vitória", leisure ? `${pctOf(leisure.winRate)} (${leisure.wins} de ${leisure.games})` : "—", `> ${pctOf(t.leisureWinRate)}`],
    [`Dinheiro alcançável (${t.moneyPoints}+ pontos)`, pctOf(analysis.moneyReach), `< ${pctOf(t.moneyReach)}`],
    ["Só trabalhar: vitória", pctOf(risks.workOnlyWinRate), `≥ ${pctOf(t.workOnlyWinRate)}`],
    ["Dinheiro nos pontos do vencedor", pctOf(risks.moneyShareOfWinner), `> ${pctOf(t.moneyShareOfWinner)}`],
    ["Despejados ao menos uma vez", pctOf(analysis.evicted), `> ${pctOf(t.evicted)}`],
    ["Ações do repertório que ficaram de fora, por semana (4+)", num(analysis.repertoireMissed, 2), `meta 30 h: ${t.repertoireMin} a ${t.repertoireMax}`],
    ["Horas sobrando por semana (todas)", `${num(analysis.leftoverPerWeek, 2)} h`, "registrar"],
    ["Estresse aliviado pelas horas que sobram, por semana", num(analysis.restStressPerWeek, 2), "registrar"],
    ["Hora que sobra × descansar (ponto/h)", `${num(analysis.restPointsPerHour, 2)} × casa ${num(analysis.restHomePointsPerHour, 2)} · praça ${num(analysis.restParkPointsPerHour, 2)} · mediana trabalho+estudo ${num(analysis.workStudyMedian, 2)}`, "hora sobrando acima do descanso"],
  ]));
  lines.push("", "Repertório = ações repetíveis feitas em pelo menos 2 das 3 semanas anteriores; conta as que não foram feitas na semana, embora coubessem no começo dela (ida a pé + ação ≤ horas da semana) e o jogador tivesse o dinheiro. Horas livres = sem deslocamento, comida (e compras de comida), aluguel, banco, compras únicas e o descanso na praça (a rede de segurança); descansar em casa conta como descanso extra.");
  lines.push("");

  lines.push("### Pontos de placar por hora, por ação", "");
  lines.push("Placar projetado (o placar se a partida acabasse agora) logo antes e logo depois de cada ação, somado e dividido pelas horas da ação (sem a caminhada até ela). Ações com menos de 20 usos, a candidatura e as compras únicas (que pontuam uma vez, em Carreira ou Casa) não entram no alerta.", "");
  lines.push(table(["Ação", "Tipo", "Usos", "Horas", "Pontos por hora", "Pontos por uso"], analysis.actions.map((row) => [row.label, HOUR_LABEL[row.kind], `${row.uses}`, `${row.hours}`, num(row.pointsPerHour, 2), num(row.pointsPerUse, 2)])));
  lines.push("");

  lines.push("### Horas por tipo de ação, por perfil", "");
  lines.push("Fração de todas as horas da semana (somam 100% com descanso, outros e sobrando). Outros = banco, aluguel, pet, pegadinha e eventos.", "");
  lines.push(table(["Perfil", ...HOUR_KINDS.map((kind) => HOUR_LABEL[kind]), "Sobrando/semana (5+)", "Semanas com fome", "Despejados", "Sem-teto"], analysis.byStrategy.map((row) => [
    row.label,
    ...HOUR_KINDS.map((kind) => pctOf(row.share[kind])),
    `${num(row.leftoverLate)} h`,
    pctOf(row.hungryWeeks),
    pctOf(row.evicted),
    pctOf(row.homeless),
  ])));
  lines.push("", "Sobreposição das horas livres, por ação (cada turno, estudo, passeio, academia, exposição, descanso em casa, bico e cuidar do pet; Σ min das frações entre dois perfis), as 5 maiores:", "");
  lines.push(table(["Perfis", "Sobreposição"], analysis.overlaps.slice(0, 5).map((pair) => [`${pair.a} × ${pair.b}`, pctOf(pair.overlap)])));
  lines.push("");

  lines.push("### Horas sobrando por semana (todos os jogadores)", "");
  lines.push(table(["Semana", ...analysis.leftoverByWeek.map((_, week) => `${week + 1}`)], [["Horas", ...analysis.leftoverByWeek.map((value) => num(value))]]));
  lines.push("");

  if (leisure) {
    lines.push("### Estratégia \"Só lazer\" (lote próprio)", "");
    lines.push(`O "Só lazer" joga num lote à parte, para não mudar o sorteio do lote principal: em cada partida ocupa um lugar (girando) contra 3 estratégias sorteadas do lote principal. ${LEISURE_STRATEGY.note}.`, "");
    lines.push(`- Partidas: ${leisure.games}; vitórias: ${leisure.wins} (${pctOf(leisure.winRate)}; limite ${pctOf(t.leisureWinRate)}).`);
    lines.push(`- Placar médio: ${num(leisure.meanScore)}.`);
    lines.push(`- Decisões no modo de trabalho: ${pctOf(leisure.workShare)}.`, "");
  }
  return lines.join("\n");
}
