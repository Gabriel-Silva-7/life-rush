import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import { findOffer, step, viewFor } from "../rules";
import type { GameState, GameView, RestBonus, TravelMode } from "../rules";
import { actionCost, costBreakdown, hoursMissing, hoursPreview, previewNoteText, tripCost, walkQuote, weekHours, weekSpoken } from "../viewkit/hours";
import { takesTime } from "../viewkit/time";
import { tripOptions } from "../viewkit/travel";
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
    expect(cost).toEqual({ walk: 0, action: 2, total: 2, mode: "foot" });
  });

  it("em outro lugar soma a caminhada (a mesma cotação de viagem) e a ação", () => {
    const state = at(fresh(1), "home");
    const cost = actionCost(view(state), offer("universidade", "study"));
    // casa (zona 0) → universidade (zona 2): 1 + floor(2 ÷ 2) = 2 h a pé; estudar custa 3 h
    expect(cost).toEqual({ walk: 2, action: 3, total: 5, mode: "foot" });
    expect(cost.total).toBe(engineHours(state, "universidade", "study"));
  });

  it("na chuva a caminhada a pé ganha +1 h, e a ação não muda", () => {
    const rain = { ...at(fresh(1), "home"), weather: "rain" as const };
    const cost = actionCost(view(rain), offer("universidade", "study"));
    expect(cost).toMatchObject({ walk: 3, action: 3, total: 6 });
    expect(cost.total).toBe(engineHours(rain, "universidade", "study"));
  });

  it("o bônus de sono: a caminhada gasta uma carga e a ação usa as que sobram (sempre igual ao que o motor cobra)", () => {
    for (const charges of [1, 2, 3]) {
      const state = at(fresh(1), "home", { restBonus: simple(charges) });
      const cost = actionCost(view(state), offer("universidade", "study"));
      expect(cost.total, `${charges} carga(s)`).toBe(engineHours(state, "universidade", "study"));
    }
    // com uma só carga ela vai para a caminhada (2 → 1 h) e o estudo paga o preço cheio
    expect(actionCost(view(at(fresh(1), "home", { restBonus: simple(1) })), offer("universidade", "study"))).toMatchObject({ walk: 1, action: 3 });
    // com duas, a segunda desconta a ação (3 → 2 h)
    expect(actionCost(view(at(fresh(1), "home", { restBonus: simple(2) })), offer("universidade", "study"))).toMatchObject({ walk: 1, action: 2 });
  });

  it("no lugar da ação o bônus de sono desconta a ação, como o motor", () => {
    const state = at(fresh(1), "universidade", { restBonus: simple(2) });
    const cost = actionCost(view(state), offer("universidade", "study"));
    expect(cost).toEqual({ walk: 0, action: 2, total: 2, mode: "foot" });
    expect(cost.total).toBe(engineHours(state, "universidade", "study"));
  });

  it("descansar nunca usa o bônus de sono (nem na conta)", () => {
    const state = at(fresh(1), "home", { restBonus: simple(2) });
    expect(actionCost(view(state), offer("home", "rest"))).toMatchObject({ walk: 0, action: 2 });
    expect(engineHours(state, "home", "rest")).toBe(2);
  });

  it("de carro a viagem encurta (e a ação segue o mesmo cálculo)", () => {
    const state = at(fresh(1), "home", { transport: { car: true, ticket: false, pass: 0 } });
    const cost = actionCost(view(state), offer("universidade", "study"), "car");
    expect(cost).toMatchObject({ walk: 1, action: 3, total: 4, mode: "car" });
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
    expect(tripCost(state, "mercado")).toEqual({ walk: 1, action: 0, total: 1, mode: "foot" });
    expect(walkQuote(state, "mercado")?.hours).toBe(1);
  });

  it("já estando no lugar (ou num lugar que não existe), não há viagem", () => {
    const state = view(at(fresh(1), "home"));
    expect(tripCost(state, "home")).toBeNull();
    expect(tripCost(state, "lugar-que-nao-existe")).toBeNull();
    expect(walkQuote(state, "home")).toBeNull();
  });

  it("modo de ônibus e de carro usam as cotações deles", () => {
    const state = view(at(fresh(1), "home", { transport: { car: true, ticket: false, pass: 0 } }));
    expect(tripCost(state, "terminal", "foot")?.total).toBe(2);
    expect(tripCost(state, "terminal", "bus")?.total).toBe(1);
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
    const tight = view(at(fresh(1), "universidade", {}, 2));
    const preview = hoursPreview(tight, { kind: "action", placeId: "universidade", actionId: "study" });
    expect(preview).toMatchObject({ kind: "action", label: offer("universidade", "study").label, walk: 0, action: 3, total: 3, missing: 1, fits: false });

    const roomy = view(at(fresh(1), "universidade", {}, 10));
    expect(hoursPreview(roomy, { kind: "action", placeId: "universidade", actionId: "study" })).toMatchObject({ missing: 0, fits: true });
  });

  it("a prévia de uma ação em outro lugar inclui a caminhada", () => {
    const state = view(at(fresh(1), "home", {}, 3));
    const preview = hoursPreview(state, { kind: "action", placeId: "universidade", actionId: "study" });
    expect(preview).toMatchObject({ walk: 2, action: 3, total: 5, missing: 2, fits: false });
  });

  it("a prévia de uma viagem usa o nome do lugar e some quando já se está nele", () => {
    const state = view(at(fresh(1), "home", {}, 1));
    expect(hoursPreview(state, { kind: "trip", to: "universidade" }, (id) => (id === "universidade" ? "Universidade" : undefined))).toMatchObject({
      kind: "trip",
      label: "Ir para Universidade",
      walk: 2,
      action: 0,
      missing: 1,
      fits: false,
    });
    expect(hoursPreview(state, { kind: "trip", to: "home" })).toBeNull();
    expect(hoursPreview(state, { kind: "action", placeId: "home", actionId: "inexistente" })).toBeNull();
  });

  it("faltar tempo não tira a viagem: a pé segue tocável (as regras recusam sem gastar)", () => {
    const from = places.find((p) => p.id === "home")!;
    const to = places.find((p) => p.id === "universidade")!;
    const none = view(at(fresh(1), "home", { cash: 0 }, 0));
    const trip = tripOptions(none, from, to);
    expect(trip.options[0]).toMatchObject({ mode: "foot", actionable: true, reason: null });
    expect(trip.options[0].quote.blocker).toBe("insufficient_hours");
  });
});

describe("tempo: textos da barra, sem número", () => {
  const state = (hours: number) => view(at(fresh(1), "home", {}, hours));

  it("sem prévia diz em que ponto da semana o jogador está, sem horas", () => {
    expect(weekHours).toBe(balance.hoursPerWeek);
    expect(weekSpoken(weekHours, null)).toBe("A semana está começando.");
    expect(weekSpoken(20, null)).toBe("Ainda há bastante tempo nesta semana.");
    expect(weekSpoken(12, null)).toBe("Já passou mais da metade da semana.");
    expect(weekSpoken(5, null)).toBe("A semana está acabando.");
    expect(weekSpoken(0, null)).toBe("Não há mais tempo nesta semana.");
    for (const left of [0, 1, 5, 12, 20, 30]) expect(weekSpoken(left, null)).not.toMatch(/\d/);
  });

  it("semana mais curta (esgotamento ou internação) é dita sem número", () => {
    const burned = { hospitalNext: false, burnoutNext: true };
    expect(weekSpoken(balance.hours.burnoutNext, null, burned)).toBe("A semana está começando. Semana mais curta: esgotamento.");
    expect(weekSpoken(10, null, { hospitalNext: true, burnoutNext: false })).toMatch(/Semana mais curta: internação\.$/);
  });

  it.each([[0, "sem gastar tempo"], [1, "rápido"], [2, "médio"], [3, "médio"], [4, "longo"]])("categoriza a duração de %s", (hours, label) => {
    expect(takesTime(hours)).toBe(label);
  });

  it("com prévia diz a duração (e se inclui a caminhada), nunca se cabe", () => {
    const preview = hoursPreview(state(20), { kind: "action", placeId: "universidade", actionId: "study" })!;
    expect(weekSpoken(20, preview)).toBe(`Ainda há bastante tempo nesta semana. Prévia de ${offer("universidade", "study").label}: longo (caminhada e ação).`);
    const short = hoursPreview(state(3), { kind: "action", placeId: "universidade", actionId: "study" })!;
    expect(short.fits).toBe(false);
    expect(weekSpoken(3, short)).not.toMatch(/cabe|falta|\d/);
  });

  it("a divisão curta e a etiqueta da prévia não têm número", () => {
    expect(costBreakdown({ walk: 1, action: 2, mode: "foot" })).toBe("caminhada + ação");
    expect(costBreakdown({ walk: 3, action: 0, mode: "foot" })).toBe("só a caminhada");
    expect(costBreakdown({ walk: 2, action: 0, mode: "bus" })).toBe("só a viagem");
    expect(costBreakdown({ walk: 0, action: 4, mode: "foot" })).toBe("longo");
    const preview = hoursPreview(state(20), { kind: "action", placeId: "universidade", actionId: "study" })!;
    expect(previewNoteText(preview)).toBe("longo · caminhada + ação");
  });
});
