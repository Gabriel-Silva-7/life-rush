import { defaultWeeks, weekInChapter } from "./duration";
import balance from "../content/balance.json";
import { accrueInterest, charge } from "./bank";
import { clampAttribute, clampClothes, statsOf } from "./core";
import { drawEvent, nextEventHistory } from "./events";
import { drawNews } from "./news";
import { homelessHealthLoss, openRentNotice, rentFine, rentOf, rentPayable, settleRent, stepEviction } from "./rent";
import { assignObjectives, objectiveMet, objectivesCompleted } from "./objectives";
import { petNewWeek, petWeekEnd } from "./pets";
import { trackWeek } from "./roles";
import { openPrankWeek } from "./sabotage";
import { drawBelow } from "./rng";
import { rankPlayers } from "./score";
import { turnOrderFor } from "./turnOrder";
import type {
  GameEvent,
  GameState,
  MaintenanceReport,
  PlayerState,
  PlayerWeekSummary,
  StepResult,
  WeatherId,
  WeekSummary,
} from "./types";

const end = balance.weekEnd;

/**
 * Horas da semana de um jogador conforme as flags do fim da semana anterior: hospital (`hours.hospitalNext`),
 * esgotamento (`hours.burnoutNext`), senão `hoursPerWeek`. Todas vêm de content/balance.json.
 */
export function hoursFor(player: Pick<PlayerState, "hospitalNext" | "burnoutNext">): number {
  if (player.hospitalNext) return balance.hours.hospitalNext;
  if (player.burnoutNext) return balance.hours.burnoutNext;
  return balance.hoursPerWeek;
}

/** Sorteia o clima: uma amostra em [0, 10000) contra os pesos em bps (ordem da tabela). */
function drawWeather(rngState: number): { readonly weather: WeatherId; readonly rngState: number } {
  const draw = drawBelow(rngState, 10_000);
  let acc = 0;
  for (const option of balance.weather.options) {
    acc += option.weight;
    if (draw.value < acc) return { weather: option.id as WeatherId, rngState: draw.rngState };
  }
  return { weather: balance.weather.options[0].id as WeatherId, rngState: draw.rngState };
}

/**
 * Abertura da semana. Ordem do RNG (contrato): clima, depois o evento pessoal de cada jogador na ordem dos lugares
 * (uma amostra cada; a ordem do turno da semana não muda o sorteio) e, por fim, a manchete do jornal (uma amostra; nunca
 * do mesmo tipo da semana anterior). Os objetivos dos próximos capítulos são sorteados depois da manchete.
 * Repõe horas, zera a sequência de repetição, fotografa os números do começo da semana, abre a carta do aluguel na
 * semana do vencimento e revela os objetivos a partir da semana configurada. A ordem do turno da semana
 * (`turnOrderFor`) sai dos jogadores como chegam aqui: na última semana, o placar depois da virada anterior.
 */
export function beginWeek(state: GameState, week: number): StepResult {
  const climate = drawWeather(state.rngState);
  let rngState = climate.rngState;
  const players = state.players.map((player): PlayerState => {
    const draw = drawEvent(rngState, player.recentEvents, player.cash, week);
    rngState = draw.rngState;
    // A pegadinha comprada contra o jogador na semana anterior entra em vigor depois da fotografia do começo da semana
    // (o resumo mostra o que ela tirou como variação da semana).
    return openPrankWeek({
      ...player,
      hours: hoursFor(player),
      bankVisitPaid: false,
      mealsThisWeek: 0,
      leisureThisWeek: 0,
      leisureUses: {},
      repeat: null,
      pet: petNewWeek(player.pet),
      gigsThisWeek: 0,
      tripLog: { now: { trips: 0, bus: 0, hours: 0 }, prev: player.tripLog.now },
      housing: openRentNotice(player.housing),
      pendingEvent: draw.id,
      recentEvents: nextEventHistory(player.recentEvents, draw.id),
      weekStart: statsOf(player),
      objective: { ...player.objective, revealed: player.objective.revealed || weekInChapter(week) >= balance.objectives.revealWeek },
    }, week);
  });
  const news = drawNews(rngState, state.news);
  const newChapter = (state.weeks ?? defaultWeeks) > defaultWeeks && weekInChapter(week) === 1;
  const objectives = newChapter && week > 1 ? assignObjectives(news.rngState, players.length) : null;
  const order = turnOrderFor(week, state.players, state.weeks);
  const roster = newChapter ? players.map((player, index) => ({
    ...player,
    objective: {
      id: objectives?.ids[index] ?? player.objective.id,
      done: false,
      revealed: false,
      chapter: { startMoney: player.weekStart.money, completed: objectivesCompleted(player.objective) },
    },
  })) : players;
  return {
    state: { ...state, week, turn: order[0], order, weather: climate.weather, news: news.id, rngState: objectives?.rngState ?? news.rngState, players: roster },
    events: [{ type: "WeekStarted", week, weather: climate.weather, news: news.id }],
  };
}

/** Parte da virada que depende do que o jogador ainda pode fazer: refeições e lazer da semana. Variações já com clamp. */
export interface WeekEndPreview {
  /** Refeições que a semana exige. */
  readonly mealsRequired: number;
  /** Refeições já feitas na semana. */
  readonly mealsEaten: number;
  readonly mealsMissing: number;
  /** Variação de Saúde pela fome (zero ou negativa). */
  readonly hungerHealth: number;
  /** Variação de Estresse pela fome (zero ou positiva). */
  readonly hungerStress: number;
  /** Nenhum lazer na semana. */
  readonly leisureMissing: boolean;
  /** Variação de Felicidade pela falta de lazer (zero ou negativa). */
  readonly leisureHappiness: number;
  /** Aluguel que a virada vai cobrar (vence nesta semana e não foi pago em casa); 0 quando não há. */
  readonly rentDue: number;
  /** Parte desse aluguel que banco e mão não cobrem hoje (vira dívida). */
  readonly rentShort: number;
  /** Multa que a falta traria (0 sem falta). */
  readonly rentFine: number;
  /** Há alguma pendência: falta refeição, falta lazer ou o aluguel ainda vai ser cobrado. */
  readonly pending: boolean;
}

/**
 * O que a virada cobraria agora por refeição e lazer em falta e pelo aluguel que vence, sem mudar nada. É a conta que
 * `maintain` aplica nos passos de fome, lazer e aluguel (as variações já respeitam os limites dos atributos), então a
 * prévia nunca destoa da virada. O aluguel só entra quando o jogador traz moradia, mão e banco.
 */
export function previewWeekEnd(
  player: Pick<PlayerState, "mealsThisWeek" | "leisureThisWeek" | "health" | "stress" | "happiness"> & Partial<Pick<PlayerState, "housing" | "cash" | "bank">>,
  week = 1,
): WeekEndPreview {
  const mealsMissing = Math.max(0, end.mealsRequired - player.mealsThisWeek);
  const leisureMissing = player.leisureThisWeek === 0;
  const rentDue = player.housing && rentPayable(player.housing) ? rentOf(player.housing.tier, week) : 0;
  const rentShort = Math.max(0, rentDue - (player.bank ?? 0) - (player.cash ?? 0));
  return {
    mealsRequired: end.mealsRequired,
    mealsEaten: player.mealsThisWeek,
    mealsMissing,
    hungerHealth: clampAttribute(player.health - mealsMissing * end.hungerHealthPerMissingMeal) - player.health,
    hungerStress: clampAttribute(player.stress + mealsMissing * end.hungerStressPerMissingMeal) - player.stress,
    leisureMissing,
    leisureHappiness: leisureMissing ? clampAttribute(player.happiness - end.noLeisureHappiness) - player.happiness : 0,
    rentDue,
    rentShort,
    rentFine: rentShort > 0 ? rentFine(rentDue) : 0,
    pending: mealsMissing > 0 || leisureMissing || rentDue > 0,
  };
}

/**
 * Fim de semana de um jogador, na ordem do contrato: fome → lazer → (descanso das horas que sobraram) → estresse →
 * desgaste → aluguel → hospital.
 * Os juros da dívida incidem antes das cobranças do aluguel e da internação (a dívida que nasce nesta virada só rende
 * na próxima). Aluguel e internação saem do banco, depois da mão, e o que faltar vira dívida; no aluguel, a falta vem
 * com multa (`settleRent`) e o aluguel já pago em casa não é cobrado de novo.
 * Todos os números vêm de `content/balance.json` (`weekEnd`, `rent`, `hours`, `bank`).
 */
export function maintain(input: PlayerState, week = 1): { readonly player: PlayerState; readonly report: MaintenanceReport } {
  // As flags da semana que acaba de terminar já cumpriram o papel (as horas desta semana); cada gatilho abaixo as rearma.
  let p: PlayerState = { ...input, burnoutNext: false, hospitalNext: false };

  // 1. Fome e 2. Lazer: as cobranças vêm da mesma conta que a prévia mostra ao jogador antes de encerrar a semana.
  const due = previewWeekEnd(p, week);
  const mealsMissing = due.mealsMissing;
  const hungerHealth = due.hungerHealth;
  const hungerStress = due.hungerStress;
  const leisureHappiness = due.leisureHappiness;
  p = {
    ...p,
    health: p.health + hungerHealth,
    stress: p.stress + hungerStress,
    happiness: p.happiness + leisureHappiness,
  };

  // Descanso (entre o lazer e o estresse): cada hora que sobrou na semana alivia o Estresse
  // (`balance.leftoverHourStress` por hora). Vem antes do esgotamento: a semana leve pode evitá-lo.
  const restStress = clampAttribute(p.stress + Math.max(0, p.hours) * balance.leftoverHourStress) - p.stress;
  p = { ...p, stress: p.stress + restStress };

  // 3. Estresse: alto cobra saúde e felicidade; no teto, esgotamento (`hours.burnoutNext` na semana seguinte) e alívio parcial.
  const healthBeforeStress = p.health;
  const happinessBeforeStress = p.happiness;
  let burnout = false;
  if (p.stress >= end.stressHigh) {
    p = {
      ...p,
      health: clampAttribute(p.health - end.stressHighHealth),
      happiness: clampAttribute(p.happiness - end.stressHighHappiness),
    };
  }
  if (p.stress >= end.burnoutAtStress) {
    burnout = true;
    p = { ...p, stress: end.stressAfterBurnout, burnoutNext: true };
  }
  const stressHealth = p.health - healthBeforeStress;
  const stressHappiness = p.happiness - happinessBeforeStress;

  // 4. Desgaste: toda semana a roupa perde valor (sem consequência por ora: não há onde repor no mapa) e saúde e
  // felicidade desgastam um pouco, para os atributos pedirem manutenção.
  const clothes = clampClothes(p.clothes - end.clothesWear);
  const clothesWear = clothes - p.clothes;
  const healthBeforeWear = p.health;
  const happinessBeforeWear = p.happiness;
  const stressBeforeCity = p.stress;
  p = {
    ...p,
    clothes,
    health: clampAttribute(p.health - end.healthWear.base - Math.floor(p.health / end.healthWear.divisor)),
    happiness: clampAttribute(p.happiness - end.happinessWear.base - Math.floor(p.happiness / end.happinessWear.divisor)),
    stress: clampAttribute(p.stress + end.cityStress),
  };
  const wearHealth = p.health - healthBeforeWear;
  const wearHappiness = p.happiness - happinessBeforeWear;

  // Sem-teto na semana que acabou: uma perda pequena de saúde (parte do desgaste, antes do hospital).
  const healthBeforeStreet = p.health;
  if (p.housing.homeless) p = { ...p, health: clampAttribute(p.health - homelessHealthLoss) };
  const homelessHealth = p.health - healthBeforeStreet;

  // Juros da dívida que o jogador levava para o fim de semana (congelados depois de uma renegociação).
  const interestFrozen = p.interestFreeWeeks > 0;
  let interest = 0;
  if (interestFrozen) {
    p = { ...p, interestFreeWeeks: p.interestFreeWeeks - 1 };
  } else {
    const accrued = accrueInterest(p);
    p = accrued.player;
    interest = accrued.interest;
  }

  // Despejo: o aviso da virada anterior vence agora se o aluguel continua em aberto (antes da cobrança nova).
  const evictionStep = stepEviction(p);
  p = evictionStep.player;

  // 5. Aluguel: a cada 4 semanas (fim das semanas 4, 8 e 12), pelo patamar de moradia.
  const settled = settleRent(p, week);
  p = settled.player;
  const rent = settled.rent;

  // 6. Hospital: saúde esgotada interna o jogador (`hours.hospitalNext` na semana seguinte), com custo e saúde parcial de volta.
  let hospital = false;
  let hospitalCost = 0;
  if (p.health <= end.hospitalAtHealth) {
    hospital = true;
    hospitalCost = end.hospitalCost;
    p = {
      ...p,
      health: end.hospitalRestoredHealth,
      ...chargeFields(charge(p, hospitalCost).player),
      hospitalCount: p.hospitalCount + 1,
      hospitalNext: true,
    };
  }

  // 7. Fim das cargas da semana (não é um dos seis passos do contrato; roda depois deles, sem mexer na ordem):
  // o bônus de sono expira e o passe de ônibus de CADA jogador (humano ou bot) envelhece uma semana.
  const sleepExpired = p.restBonus !== null;
  const passBefore = p.transport.pass;
  p = {
    ...p,
    restBonus: null,
    transport: passBefore > 0 ? { ...p.transport, pass: passBefore - 1 } : p.transport,
  };

  return {
    player: p,
    report: {
      restStress,
      mealsMissing,
      hungerHealth,
      hungerStress,
      leisureHappiness,
      stressHealth,
      stressHappiness,
      burnout,
      clothesWear,
      wearHealth,
      wearHappiness,
      cityStress: p.stress - stressBeforeCity,
      rentPaid: rent.paid,
      rentLate: rent.late,
      rentFine: rent.fine,
      rentToDebt: rent.toDebt,
      evictionNotice: p.housing.evictionNotice > 0 && rent.late,
      evicted: evictionStep.eviction.evicted,
      homelessNow: evictionStep.eviction.homelessNow,
      homelessHealth,
      interestFrozen,
      interest,
      passWeeksLeft: p.transport.pass,
      passExpired: passBefore === 1,
      sleepExpired,
      hospital,
      hospitalCost,
      nextHours: hoursFor(p),
    },
  };
}

/** Só o dinheiro de um jogador cobrado (mão, banco e dívida), para mesclar com outras mudanças. */
function chargeFields(player: PlayerState): Pick<PlayerState, "cash" | "bank" | "debt"> {
  return { cash: player.cash, bank: player.bank, debt: player.debt };
}

/**
 * Fecha a semana depois que o último jogador da ordem encerrou o turno: fim de semana de todos (na ordem dos lugares),
 * depois o pet de cada um (humor, pontos, perk ou ida para a vizinha) e a semana tranquila dos papéis; resumo
 * checagem dos objetivos no fim de cada capítulo e resultado na última semana.
 */
export function closeWeek(state: GameState): StepResult {
  const processed = state.players.map((player) => {
    const done = maintain(player, state.week);
    const pet = petWeekEnd(done.player);
    return { report: done.report, pet: pet.report, player: { ...pet.player, role: trackWeek(pet.player.role, pet.player) } };
  });
  const summaries: PlayerWeekSummary[] = processed.map(({ player, report, pet }, index) => ({
    player: index,
    name: player.name,
    start: player.weekStart,
    end: statsOf(player),
    meals: state.players[index].mealsThisWeek,
    leisure: state.players[index].leisureThisWeek,
    maintenance: report,
    ...(pet ? { pet } : {}),
  }));
  const summary: WeekSummary = { week: state.week, weather: state.weather, news: state.news, players: summaries };
  const events: GameEvent[] = [{ type: "WeekEnded", summary }];
  const closed: GameState = { ...state, players: processed.map(({ player }) => player), lastSummary: summary };

  const weeks = state.weeks ?? defaultWeeks;
  const final = state.week >= weeks;
  const players = final || weekInChapter(state.week) === defaultWeeks
    ? closed.players.map((player) => ({
      ...player,
      ...(final ? { hours: 0 } : {}),
      objective: { ...player.objective, revealed: true, done: objectiveMet(player) },
    }))
    : closed.players;

  if (final) {
    const result = rankPlayers(players, weeks);
    events.push({ type: "GameEnded", result });
    return { state: { ...closed, news: null, players, phase: "ended", result }, events };
  }

  const opened = beginWeek({ ...closed, players }, state.week + 1);
  return { state: opened.state, events: [...events, ...opened.events] };
}
