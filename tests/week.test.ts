import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import { step } from "../rules";
import type { GameEvent, GameState, PlayerState } from "../rules";
import { maintain } from "../rules/week";
import { fresh, housing, me, patch } from "./helpers";

const end = balance.weekEnd;
// Sem horas sobrando: o descanso das horas que sobram tem teste próprio.
const base = (fields: Partial<PlayerState> = {}): PlayerState => ({ ...me(fresh(1), 0), mealsThisWeek: 3, leisureThisWeek: 1, hours: 0, ...fields });

/** Fecha a semana: todos encerram o turno (os eventos pendentes são zerados antes). */
function closeWeekOf(state: GameState): { state: GameState; events: GameEvent[] } {
  let current: GameState = { ...state, players: state.players.map((p) => ({ ...p, pendingEvent: null })) };
  const events: GameEvent[] = [];
  for (let i = 0; i < state.players.length; i++) {
    const result = step(current, { type: "EndWeek" });
    events.push(...result.events);
    current = result.state;
    current = { ...current, players: current.players.map((p, index) => (index === current.turn && current.week === state.week ? { ...p, pendingEvent: null } : p)) };
  }
  return { state: current, events };
}

describe("fim de semana (maintain): ordem fome → lazer → estresse → desgaste → aluguel → hospital", () => {
  it("semana tranquila só gasta o desgaste e conta o aluguel regressivo", () => {
    const { player, report } = maintain(base());
    expect(report).toMatchObject({ mealsMissing: 0, hungerHealth: 0, leisureHappiness: 0, stressHealth: 0, burnout: false, rentPaid: 0, hospital: false, nextHours: balance.hoursPerWeek });
    expect(report).toMatchObject({ wearHealth: -5, wearHappiness: -8, clothesWear: -end.clothesWear });
    expect(player).toMatchObject({ health: 65, happiness: 52, stress: 20 + end.cityStress, clothes: 80 - end.clothesWear, debt: 0 });
    expect(player.housing.rentDueIn).toBe(3);
  });

  it("fome: cada refeição que faltou tira saúde, com clamp em 0", () => {
    const { player, report } = maintain(base({ mealsThisWeek: 1, health: 70 }));
    expect(report).toMatchObject({ mealsMissing: 2, hungerHealth: -2 * end.hungerHealthPerMissingMeal, hungerStress: 10 });
    const afterHunger = 70 - 2 * end.hungerHealthPerMissingMeal;
    expect(player.health).toBe(afterHunger - 2 - Math.floor(afterHunger / 20));
    expect(maintain(base({ mealsThisWeek: 0, health: 5 })).report.hungerHealth).toBe(-5);
  });

  it("lazer: semana sem lazer tira felicidade", () => {
    const { player, report } = maintain(base({ leisureThisWeek: 0 }));
    expect(report.leisureHappiness).toBe(-end.noLeisureHappiness);
    expect(player.happiness).toBe(47);
  });

  it("estresse alto cobra saúde e felicidade; no teto vem o esgotamento (semana curta) e o alívio parcial", () => {
    const high = maintain(base({ stress: end.stressHigh }));
    expect(high.report).toMatchObject({ stressHealth: -end.stressHighHealth, stressHappiness: -end.stressHighHappiness, burnout: false });
    expect(high.player.burnoutNext).toBe(false);
    const burned = maintain(base({ stress: end.burnoutAtStress }));
    expect(burned.report).toMatchObject({ burnout: true, nextHours: balance.hours.burnoutNext });
    expect(burned.player).toMatchObject({ burnoutNext: true, stress: end.stressAfterBurnout + end.cityStress });
    expect(balance.hours.burnoutNext).toBe(24);
  });

  it.each([[95, 90, -11, -6], [60, 60, -8, -5]])("desgasta F %i e S %i proporcionalmente", (happiness, health, wearHappiness, wearHealth) => {
    expect(maintain(base({ happiness, health })).report).toMatchObject({ wearHappiness, wearHealth });
  });

  it("checa o estresse depois da fome e antes da pressão da cidade", () => {
    const hungry = maintain(base({ stress: 65, mealsThisWeek: 2 }));
    expect(hungry.report.stressHealth).toBe(-end.stressHighHealth);
    expect(hungry.report.hungerHealth).toBe(-end.hungerHealthPerMissingMeal);
    expect(hungry.report.hungerStress).toBe(5);
    expect(hungry.report.cityStress).toBe(end.cityStress);
    const fed = maintain(base({ stress: 65 }));
    expect(fed.report.stressHealth).toBe(0);
    expect(fed.player.stress).toBe(65 + end.cityStress);
    expect(maintain(base({ stress: 95 })).report).toMatchObject({ burnout: false, cityStress: 5 });
  });

  it("aluguel cai no fim das semanas 4, 8 e 12 pelo patamar (80/180/400)", () => {
    let player = base({ housing: housing("cheap", 4), cash: 1000 });
    const paid: number[] = [];
    for (let week = 1; week <= 12; week++) {
      const result = maintain({ ...player, mealsThisWeek: 3, leisureThisWeek: 1 });
      paid.push(result.report.rentPaid);
      player = { ...result.player, health: 70, stress: 20 };
    }
    expect(paid).toEqual([0, 0, 0, 180, 0, 0, 0, 180, 0, 0, 0, 180]);
    expect(player.cash).toBe(1000 - 3 * 180);
    expect(maintain(base({ housing: housing("nice", 1), cash: 1000 })).report.rentPaid).toBe(400);
    expect(maintain(base({ housing: housing("couch", 1), cash: 1000 })).report.rentPaid).toBe(80);
  });

  it("o aluguel que a mão não cobre vira dívida e a dívida não passa do teto", () => {
    const { player } = maintain(base({ housing: housing("nice", 1), cash: 100 }));
    expect(player).toMatchObject({ cash: 0, bank: 0, debt: balance.bank.debtCap }); // falta 300 + multa 40: o que passa do teto não é cobrado
    expect(maintain(base({ cash: 0 })).player.debt).toBe(0);
  });

  it("o aluguel sai primeiro do banco, depois da mão, e só o que falta vira dívida", () => {
    const nice = housing("nice", 1);
    expect(maintain(base({ housing: nice, cash: 50, bank: 600 })).player).toMatchObject({ cash: 50, bank: 200, debt: 0 });
    // falta 20: vira dívida com a multa da cobertura ($40)
    expect(maintain(base({ housing: nice, cash: 80, bank: 300 })).player).toMatchObject({ cash: 0, bank: 0, debt: 20 + 40 });
    expect(maintain(base({ housing: nice, cash: 600, bank: 0 })).player).toMatchObject({ cash: 200, bank: 0, debt: 0 });
  });

  it("os juros incidem sobre a dívida que o jogador levava, arredondados para cima, sem passar do teto", () => {
    const { player, report } = maintain(base({ debt: 100, cash: 0 }));
    expect(report.interest).toBe(Math.ceil((100 * balance.bank.weeklyInterestBps) / 10_000)); // 3% de 100
    expect(player.debt).toBe(103);
    expect(maintain(base({ debt: 10 })).report.interest).toBe(1); // 0,3 sobe para 1
    expect(maintain(base({ debt: 0 })).report.interest).toBe(0);
    const capped = maintain(base({ debt: balance.bank.debtCap }));
    expect(capped.report.interest).toBe(0);
    expect(capped.player.debt).toBe(balance.bank.debtCap);
    // a dívida que nasce no aluguel desta virada só rende na próxima
    expect(maintain(base({ housing: housing("cheap", 1), cash: 0 })).report.interest).toBe(0);
  });

  it("hospital (saúde esgotada, depois da fome): semana seguinte curta, custo, saúde parcial e contagem", () => {
    const { player, report } = maintain(base({ mealsThisWeek: 0, health: 10, cash: 200 }));
    expect(report).toMatchObject({ hospital: true, hospitalCost: end.hospitalCost, nextHours: balance.hours.hospitalNext });
    expect(player).toMatchObject({ health: end.hospitalRestoredHealth, cash: 200 - end.hospitalCost, hospitalCount: 1, hospitalNext: true });
    // a internação também sai do banco primeiro
    expect(maintain(base({ mealsThisWeek: 0, health: 10, cash: 5, bank: 100 })).player).toMatchObject({ cash: 5, bank: 100 - end.hospitalCost, debt: 0 });
    expect(balance.hours.hospitalNext).toBe(15);
    // As flags da semana anterior são consumidas; hospital ganha de esgotamento nas horas.
    const both = maintain(base({ stress: 100, health: 0, mealsThisWeek: 3, burnoutNext: true, hospitalNext: true }));
    expect(both.report.nextHours).toBe(balance.hours.hospitalNext);
    expect(both.player.hospitalCount).toBe(1);
  });
});

describe("fechamento da semana", () => {
  it("gera o resumo público, zera contadores, repõe horas (esgotamento e hospital conforme o caso) e abre a semana seguinte", () => {
    let state = fresh(2);
    state = patch(state, { mealsThisWeek: 3, leisureThisWeek: 1, stress: 100, hours: 0 }, 0);
    state = patch(state, { mealsThisWeek: 0, health: 4 }, 1);
    const closed = closeWeekOf(state);
    const ended = closed.events.find((e) => e.type === "WeekEnded");
    expect(ended?.type === "WeekEnded" && ended.summary.week).toBe(1);
    expect(closed.state.lastSummary?.players).toHaveLength(4);
    expect(closed.state.week).toBe(2);
    expect(closed.state.players.map((p) => p.hours)).toEqual([balance.hours.burnoutNext, balance.hours.hospitalNext, balance.hoursPerWeek, balance.hoursPerWeek]);
    expect(closed.state.players.map((p) => p.mealsThisWeek)).toEqual([0, 0, 0, 0]);
    expect(closed.state.lastSummary?.players[0].maintenance.burnout).toBe(true);
    expect(closed.state.lastSummary?.players[1].maintenance.hospital).toBe(true);
    expect(JSON.stringify(closed.state.lastSummary)).not.toMatch(/objective|sage|bonvivant|saver/);
  });

  it("a flag de esgotamento dura a semana afetada e some na seguinte se o estresse baixar", () => {
    let state = patch(fresh(2), { stress: 100, mealsThisWeek: 3, leisureThisWeek: 1, hours: 0 }, 0);
    state = closeWeekOf(state).state;
    expect(me(state, 0)).toMatchObject({ burnoutNext: true, hours: balance.hours.burnoutNext });
    state = patch(state, { mealsThisWeek: 3, leisureThisWeek: 1, stress: 60 }, 0);
    state = closeWeekOf(state).state;
    expect(me(state, 0)).toMatchObject({ burnoutNext: false, hours: balance.hoursPerWeek });
  });
});

describe("12 semanas exatas e fim da partida", () => {
  function playToTheEnd(seed: number) {
    let state = fresh(seed);
    let weeksEnded = 0;
    let started = 1;
    let last: GameEvent[] = [];
    for (let guard = 0; guard < 100 && state.phase === "playing"; guard++) {
      const result = closeWeekOf(state);
      state = result.state;
      last = result.events;
      weeksEnded += result.events.filter((e) => e.type === "WeekEnded").length;
      started += result.events.filter((e) => e.type === "WeekStarted").length;
    }
    return { state, weeksEnded, started, last };
  }

  it("encerra depois da semana 12, sem semana 13, com resultado e objetivos validados", () => {
    const { state, weeksEnded, started, last } = playToTheEnd(4);
    expect(weeksEnded).toBe(12);
    expect(started).toBe(12);
    expect(state).toMatchObject({ phase: "ended", week: 12 });
    expect(state.result?.ranking).toHaveLength(4);
    expect(last.at(-1)?.type).toBe("GameEnded");
    for (const player of state.players) expect(player.objective.revealed).toBe(true);
  });

  it("depois do fim toda ação é recusada com game_over e o estado não muda", () => {
    const { state } = playToTheEnd(4);
    for (const action of [
      { type: "Walk", to: "agencia" },
      { type: "DoAction", placeId: "home", actionId: "rest" },
      { type: "EndWeek" },
      { type: "ChooseEvent", eventId: "convite_festa", optionIndex: 0 },
    ] as const) {
      const result = step(state, action);
      expect(result.state).toBe(state);
      expect(result.events[0]).toMatchObject({ reason: "game_over" });
    }
  });

  it("cobra o aluguel só nas semanas 4, 8 e 12 e é a mesma partida com a mesma semente", () => {
    let state = fresh(4);
    state = { ...state, players: state.players.map((p) => ({ ...p, housing: housing("cheap", 4), cash: 2000 })) };
    const paid: number[] = [];
    for (let guard = 0; guard < 20 && state.phase === "playing"; guard++) {
      state = { ...state, players: state.players.map((p) => ({ ...p, mealsThisWeek: 3, leisureThisWeek: 1 })) };
      const result = closeWeekOf(state);
      state = result.state;
      const ended = result.events.find((e) => e.type === "WeekEnded");
      if (ended?.type === "WeekEnded") paid.push(ended.summary.players[0].maintenance.rentPaid);
    }
    expect(paid).toEqual([0, 0, 0, 180, 0, 0, 0, 180, 0, 0, 0, 180]);
    expect(playToTheEndRank(4)).toEqual(playToTheEndRank(4));
  });
});

function playToTheEndRank(seed: number) {
  let state = fresh(seed);
  while (state.phase === "playing") state = closeWeekOf(state).state;
  return state.result;
}
