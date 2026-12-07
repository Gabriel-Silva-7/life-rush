import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import { findOffer, step, viewFor } from "../rules";
import type { GameState, GameView, RestBonus, TravelMode } from "../rules";
import { actionCost, clockSpoken, costBreakdown, hoursMissing, hoursPreview, tripCost, walkQuote, weekHours } from "../viewkit/hours";
import { footShortfall, tripOptions } from "../viewkit/travel";
import { places } from "../rules";
import { at, fresh, me } from "./helpers";

const simple = (charges = 2): RestBonus => ({ level: "simple", charges });
const view = (state: GameState): GameView => viewFor(state, 0);
const offer = (placeId: string, actionId: string) => findOffer(placeId, actionId)!;

/** Horas que o motor realmente cobra por andar até `placeId` e fazer `actionId` lá (viagem e ação em sequência). */
function engineHours(state: GameState, placeId: string, actionId: string, mode: TravelMode = "foot"): number {
  const start = me(state).hours;
  let current = state;
  if (me(state).placeId !== placeId) {
    const walked = step(current, mode === "foot" ? { type: "Walk", to: placeId } : { type: "Walk", to: placeId, mode });
    expect(walked.events[0]).toMatchObject({ type: "Walked" });
    current = walked.state;
  }
  const done = step(current, { type: "DoAction", placeId, actionId });
  expect(done.events[0]).toMatchObject({ type: "ActionDone" });
  return start - me(done.state).hours;
}

describe("horas: custo de uma ação, caminhada incluída", () => {
  it("no lugar da ação não há caminhada: o custo é só o da ação", () => {
    const state = at(fresh(1), "home");
    const cost = actionCost(view(state), offer("home", "rest"));
    expect(cost).toEqual({ walk: 0, action: 4, total: 4, mode: "foot" });
  });

  it("em outro lugar soma a caminhada (a mesma cotação de viagem) e a ação", () => {
    const state = at(fresh(1), "home");
    const cost = actionCost(view(state), offer("universidade", "study"));
    // casa (zona 0) → universidade (zona 2): 1 + 2 = 3 h a pé; estudar custa 4 h
    expect(cost).toEqual({ walk: 3, action: 4, total: 7, mode: "foot" });
    expect(cost.total).toBe(engineHours(state, "universidade", "study"));
  });

  it("na chuva a caminhada a pé ganha +1 h, e a ação não muda", () => {
    const rain = { ...at(fresh(1), "home"), weather: "rain" as const };
    const cost = actionCost(view(rain), offer("universidade", "study"));
    expect(cost).toMatchObject({ walk: 4, action: 4, total: 8 });
    expect(cost.total).toBe(engineHours(rain, "universidade", "study"));
  });

  it("o bônus de sono: a caminhada gasta uma carga e a ação usa as que sobram (sempre igual ao que o motor cobra)", () => {
    for (const charges of [1, 2, 3]) {
      const state = at(fresh(1), "home", { restBonus: simple(charges) });
      const cost = actionCost(view(state), offer("universidade", "study"));
      expect(cost.total, `${charges} carga(s)`).toBe(engineHours(state, "universidade", "study"));
    }
    // com uma só carga ela vai para a caminhada (3 → 2 h) e o estudo paga o preço cheio
    expect(actionCost(view(at(fresh(1), "home", { restBonus: simple(1) })), offer("universidade", "study"))).toMatchObject({ walk: 2, action: 4 });
    // com duas, a segunda desconta a ação (4 → 3 h)
    expect(actionCost(view(at(fresh(1), "home", { restBonus: simple(2) })), offer("universidade", "study"))).toMatchObject({ walk: 2, action: 3 });
  });

  it("no lugar da ação o bônus de sono desconta a ação, como o motor", () => {
    const state = at(fresh(1), "universidade", { restBonus: simple(2) });
    const cost = actionCost(view(state), offer("universidade", "study"));
    expect(cost).toEqual({ walk: 0, action: 3, total: 3, mode: "foot" });
    expect(cost.total).toBe(engineHours(state, "universidade", "study"));
  });

  it("descansar nunca usa o bônus de sono (nem na conta)", () => {
    const state = at(fresh(1), "home", { restBonus: simple(2) });
    expect(actionCost(view(state), offer("home", "rest"))).toMatchObject({ walk: 0, action: 4 });
    expect(engineHours(state, "home", "rest")).toBe(4);
  });

  it("de carro a viagem encurta (e a ação segue o mesmo cálculo)", () => {
    const state = at(fresh(1), "home", { transport: { car: true, ticket: false, pass: 0 } });
    const cost = actionCost(view(state), offer("universidade", "study"), "car");
    expect(cost).toMatchObject({ walk: 1, action: 4, total: 5, mode: "car" });
    expect(cost.total).toBe(engineHours(state, "universidade", "study", "car"));
  });

  it("em todo lugar com ação, a conta bate com o que o motor cobra (sono, chuva e a pé)", () => {
    const sleeps: (RestBonus | null)[] = [null, simple(1), simple(2)];
    const actions = { home: "rest", mercado: "buy_food", universidade: "study", academia: "train", parque: "walk_park", centro_cultural: "culture" };
    for (const weather of ["normal", "rain"] as const) {
      for (const restBonus of sleeps) {
        for (const [placeId, actionId] of Object.entries(actions)) {
          const base = at(fresh(1), "shopping", { restBonus, cash: 500, equipment: { fridge: true, bed: false, luxuryBed: false } });
          const state = { ...base, weather };
          const cost = actionCost(view(state), offer(placeId, actionId));
          expect(cost.total, `${weather} ${restBonus?.charges ?? 0} ${placeId}`).toBe(engineHours(state, placeId, actionId));
        }
      }
    }
  });
});

describe("horas: custo de ir a um lugar", () => {
  it("é o tempo da cotação de viagem, sem ação", () => {
    const state = view(at(fresh(1), "home"));
    expect(tripCost(state, "mercado")).toEqual({ walk: 2, action: 0, total: 2, mode: "foot" });
    expect(walkQuote(state, "mercado")?.hours).toBe(2);
  });

  it("já estando no lugar (ou num lugar que não existe), não há viagem", () => {
    const state = view(at(fresh(1), "home"));
    expect(tripCost(state, "home")).toBeNull();
    expect(tripCost(state, "lugar-que-nao-existe")).toBeNull();
    expect(walkQuote(state, "home")).toBeNull();
  });

  it("modo de ônibus e de carro usam as cotações deles", () => {
    const state = view(at(fresh(1), "home", { transport: { car: true, ticket: false, pass: 0 } }));
    expect(tripCost(state, "terminal", "foot")?.total).toBe(3);
    expect(tripCost(state, "terminal", "bus")?.total).toBe(2);
    expect(tripCost(state, "terminal", "car")?.total).toBe(1);
  });
});

describe("horas: o que falta para caber", () => {
  it("hoursMissing: 0 quando cabe, e o que falta quando não cabe", () => {
    expect(hoursMissing({ hours: 5 }, { total: 5 })).toBe(0);
    expect(hoursMissing({ hours: 5 }, { total: 3 })).toBe(0);
    expect(hoursMissing({ hours: 3 }, { total: 5 })).toBe(2);
  });

  it("a prévia de uma ação diz se cabe e quantas horas faltam", () => {
    const tight = view(at(fresh(1), "universidade", {}, 3));
    const preview = hoursPreview(tight, { kind: "action", placeId: "universidade", actionId: "study" });
    expect(preview).toMatchObject({ kind: "action", label: offer("universidade", "study").label, walk: 0, action: 4, total: 4, missing: 1, fits: false });

    const roomy = view(at(fresh(1), "universidade", {}, 10));
    expect(hoursPreview(roomy, { kind: "action", placeId: "universidade", actionId: "study" })).toMatchObject({ missing: 0, fits: true });
  });

  it("a prévia de uma ação em outro lugar inclui a caminhada", () => {
    const state = view(at(fresh(1), "home", {}, 5));
    const preview = hoursPreview(state, { kind: "action", placeId: "universidade", actionId: "study" });
    expect(preview).toMatchObject({ walk: 3, action: 4, total: 7, missing: 2, fits: false });
  });

  it("a prévia de uma viagem usa o nome do lugar e some quando já se está nele", () => {
    const state = view(at(fresh(1), "home", {}, 1));
    expect(hoursPreview(state, { kind: "trip", to: "mercado" }, (id) => (id === "mercado" ? "Mercado" : undefined))).toMatchObject({
      kind: "trip",
      label: "Ir para Mercado",
      walk: 2,
      action: 0,
      missing: 1,
      fits: false,
    });
    expect(hoursPreview(state, { kind: "trip", to: "home" })).toBeNull();
    expect(hoursPreview(state, { kind: "action", placeId: "home", actionId: "inexistente" })).toBeNull();
  });

  it("footShortfall: só quando nem a pé dá e nenhuma outra forma serve", () => {
    const from = places.find((p) => p.id === "home")!;
    const to = places.find((p) => p.id === "universidade")!;
    const short = view(at(fresh(1), "home", {}, 1));
    expect(footShortfall(tripOptions(short, from, to), short.hours)).toBe(2);
    const fits = view(at(fresh(1), "home", {}, 3));
    expect(footShortfall(tripOptions(fits, from, to), fits.hours)).toBe(0);
    // com carro (1 h) e só 1 h de sobra, o carro serve: não é "faltam horas"
    const car = view(at(fresh(1), "home", { transport: { car: true, ticket: false, pass: 0 } }, 1));
    expect(footShortfall(tripOptions(car, from, to), car.hours)).toBe(0);
    expect(footShortfall(undefined, 5)).toBe(0);
  });
});

describe("horas: textos do relógio", () => {
  const state = (hours: number) => view(at(fresh(1), "home", {}, hours));

  it("sem prévia diz só as horas que restam, de um total de 60", () => {
    expect(weekHours).toBe(balance.hoursPerWeek);
    expect(clockSpoken(37, null)).toBe("Restam 37 de 60 horas da semana.");
    expect(clockSpoken(1, null)).toBe("Restam 1 de 60 horas da semana.");
  });

  it("com prévia diz o que ela consome, a divisão entre caminhada e ação, e quanto sobra", () => {
    const preview = hoursPreview(state(20), { kind: "action", placeId: "universidade", actionId: "study" })!;
    expect(clockSpoken(20, preview)).toBe(
      `Restam 20 de 60 horas da semana. Prévia de ${offer("universidade", "study").label}: consome 7 horas (3 horas de caminhada e 4 horas de ação); sobrariam 13 horas.`,
    );
  });

  it("quando não cabe diz quantas horas faltam", () => {
    const preview = hoursPreview(state(5), { kind: "action", placeId: "universidade", actionId: "study" })!;
    expect(clockSpoken(5, preview)).toContain("não cabe: faltam 2 horas.");
  });

  it("a divisão curta mostra caminhada e ação, ou só o que existe", () => {
    expect(costBreakdown({ walk: 1, action: 2, mode: "foot" })).toBe("1 h de caminhada + 2 h");
    expect(costBreakdown({ walk: 3, action: 0, mode: "foot" })).toBe("3 h de caminhada");
    expect(costBreakdown({ walk: 2, action: 0, mode: "bus" })).toBe("2 h de viagem");
    expect(costBreakdown({ walk: 0, action: 4, mode: "foot" })).toBe("4 h");
  });
});

describe("horas: o helper não muda o jogo", () => {
  it("calcular prévias não altera o estado", () => {
    const state: GameState = at(fresh(1), "home", { restBonus: simple(2) });
    const before = JSON.stringify(state);
    const v = view(state);
    actionCost(v, offer("universidade", "study"));
    hoursPreview(v, { kind: "trip", to: "mercado" });
    expect(JSON.stringify(state)).toBe(before);
  });
});
