import balance from "../content/balance.json";
import { clampAttribute, clampClothes, clampMoney, statsOf } from "./core";
import { drawEvent, recentEventLimit } from "./events";
import { objectiveMet } from "./objectives";
import { drawBelow } from "./rng";
import { rankPlayers } from "./score";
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

/** Horas da semana de um jogador conforme as flags da fim de semana anterior: hospital 30 h, esgotamento 48 h, senão 60 h. */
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
 * Abertura da semana. Ordem do RNG (contrato): clima, depois o evento pessoal de cada jogador na ordem do turno
 * (uma amostra cada). O ε dos bots vem depois, durante a execução. Repõe horas, zera a sequência de repetição,
 * fotografa os números do começo da semana e revela os objetivos a partir da semana configurada.
 */
export function beginWeek(state: GameState, week: number): StepResult {
  const climate = drawWeather(state.rngState);
  let rngState = climate.rngState;
  const players = state.players.map((player): PlayerState => {
    const draw = drawEvent(rngState, player.recentEvents);
    rngState = draw.rngState;
    return {
      ...player,
      hours: hoursFor(player),
      mealsThisWeek: 0,
      leisureThisWeek: 0,
      repeat: null,
      tripLog: { now: { trips: 0, bus: 0, hours: 0 }, prev: player.tripLog.now },
      pendingEvent: draw.id,
      recentEvents: [...player.recentEvents, draw.id].slice(-recentEventLimit),
      weekStart: statsOf(player),
      objective: { ...player.objective, revealed: player.objective.revealed || week >= balance.objectives.revealWeek },
    };
  });
  return {
    state: { ...state, week, turn: 0, weather: climate.weather, rngState, players },
    events: [{ type: "WeekStarted", week, weather: climate.weather }],
  };
}

/**
 * Fim de semana de um jogador, na ordem do contrato: fome → lazer → estresse → desgaste → aluguel → hospital.
 * Todos os números vêm de `content/balance.json` (`weekEnd`, `rent`, `hours`).
 */
export function maintain(input: PlayerState): { readonly player: PlayerState; readonly report: MaintenanceReport } {
  // As flags da semana que acaba de terminar já cumpriram o papel (as horas desta semana); cada gatilho abaixo as rearma.
  let p: PlayerState = { ...input, burnoutNext: false, hospitalNext: false };

  // 1. Fome: refeições perdidas reduzem saúde e aumentam estresse.
  const mealsMissing = Math.max(0, end.mealsRequired - p.mealsThisWeek);
  const healthBeforeHunger = p.health;
  const stressBeforeHunger = p.stress;
  p = {
    ...p,
    health: clampAttribute(p.health - mealsMissing * end.hungerHealthPerMissingMeal),
    stress: clampAttribute(p.stress + mealsMissing * end.hungerStressPerMissingMeal),
  };
  const hungerHealth = p.health - healthBeforeHunger;
  const hungerStress = p.stress - stressBeforeHunger;

  // 2. Lazer: semana sem nenhum lazer tira felicidade.
  const happinessBeforeLeisure = p.happiness;
  if (p.leisureThisWeek === 0) p = { ...p, happiness: clampAttribute(p.happiness - end.noLeisureHappiness) };
  const leisureHappiness = p.happiness - happinessBeforeLeisure;

  // 3. Estresse: alto cobra saúde e felicidade; no teto, esgotamento (48 h na semana seguinte) e alívio parcial.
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

  // 5. Aluguel: a cada 4 semanas (fim das semanas 4, 8 e 12), pelo patamar de moradia.
  let rentPaid = 0;
  const rentDueIn = p.housing.rentDueIn - 1;
  if (rentDueIn <= 0) {
    rentPaid = balance.rent.byTier[p.housing.tier];
    p = { ...p, money: clampMoney(p.money - rentPaid), housing: { ...p.housing, rentDueIn: balance.rent.everyWeeks } };
  } else {
    p = { ...p, housing: { ...p.housing, rentDueIn } };
  }

  // 6. Hospital: saúde esgotada interna o jogador (30 h na semana seguinte), com custo e saúde parcial de volta.
  let hospital = false;
  let hospitalCost = 0;
  if (p.health <= end.hospitalAtHealth) {
    hospital = true;
    hospitalCost = end.hospitalCost;
    p = {
      ...p,
      health: end.hospitalRestoredHealth,
      money: clampMoney(p.money - hospitalCost),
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

  p = { ...p, debt: p.money < 0 };
  return {
    player: p,
    report: {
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
      rentPaid,
      passWeeksLeft: p.transport.pass,
      passExpired: passBefore === 1,
      sleepExpired,
      hospital,
      hospitalCost,
      nextHours: hoursFor(p),
    },
  };
}

/**
 * Fecha a semana depois que o último jogador encerrou o turno: fim de semana de todos (na ordem do turno), resumo
 * e, se era a semana 12, checagem dos objetivos e resultado; senão abre a semana seguinte.
 */
export function closeWeek(state: GameState): StepResult {
  const processed = state.players.map((player) => maintain(player));
  const summaries: PlayerWeekSummary[] = processed.map(({ player, report }, index) => ({
    player: index,
    name: player.name,
    start: player.weekStart,
    end: statsOf(player),
    meals: state.players[index].mealsThisWeek,
    leisure: state.players[index].leisureThisWeek,
    maintenance: report,
  }));
  const summary: WeekSummary = { week: state.week, weather: state.weather, players: summaries };
  const events: GameEvent[] = [{ type: "WeekEnded", summary }];
  const closed: GameState = { ...state, players: processed.map(({ player }) => player), lastSummary: summary };

  if (state.week >= balance.weeks) {
    const players = closed.players.map((player) => ({
      ...player,
      hours: 0,
      objective: { ...player.objective, revealed: true, done: objectiveMet(player) },
    }));
    const result = rankPlayers(players);
    events.push({ type: "GameEnded", result });
    return { state: { ...closed, players, phase: "ended", result }, events };
  }

  const opened = beginWeek(closed, state.week + 1);
  return { state: opened.state, events: [...events, ...opened.events] };
}
