import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import { baseHours, busFare, legalWalks, places, sameBuilding, step, stepRaw, travelQuote, viewFor, walkCost } from "../rules";
import { hoursPreview } from "../viewkit/hours";
import type { PlayerState, RestBonus, TravelMode } from "../rules";
import { at, fresh, me, patch } from "./helpers";

const place = (id: string) => places.find((p) => p.id === id)!;
const quote = (state: ReturnType<typeof fresh>, from: string, to: string, mode?: TravelMode) =>
  travelQuote(me(state), state.weather, place(from), place(to), mode);
const sleep: RestBonus = { level: "luxury", charges: 3 };

describe("lugares do mesmo prédio", () => {
  it("só o apartamento e a cobertura são do mesmo prédio, marcado nos dados (não inferido)", () => {
    const grouped = places.filter((p) => p.building !== undefined);
    expect(grouped.map((p) => p.id).sort()).toEqual(["cobertura", "home"]);
    expect(sameBuilding(place("home"), place("cobertura"))).toBe(true);
    expect(sameBuilding(place("home"), place("padaria"))).toBe(false);
    // Padaria, Café e Barbearia estão na mesma zona da torre, mas não no mesmo prédio.
    expect(place("padaria").zone).toBe(place("home").zone);
    expect(quote(fresh(1), "home", "padaria").hours).toBe(1);
  });

  it("custa 0 h, sem clima, sem tarifa e sem gastar carga de sono", () => {
    const rainy = { ...at(fresh(1), "home", { restBonus: sleep }), weather: "rain" as const };
    const q = quote(rainy, "home", "cobertura");
    expect(q).toMatchObject({ sameBuilding: true, hours: 0, baseHours: 0, weatherHours: 0, modeHours: 0, sleepSaved: 0, fare: 0, passUsed: false, ticketUsed: false, fast: false, blocker: null });
    // Fora do prédio a chuva continua valendo (1 h + 1 h).
    expect(quote({ ...rainy, players: rainy.players.map((p) => ({ ...p, restBonus: null })) }, "home", "padaria").hours).toBe(2);
    expect(baseHours(place("home"), place("cobertura"))).toBe(0);
    expect(walkCost(place("cobertura"), place("home"), "rain")).toBe(0);

    const moved = step(rainy, { type: "Walk", to: "cobertura" });
    expect(moved.events).toEqual([{ type: "Walked", player: 0, from: "home", to: "cobertura", hours: 0, sameBuilding: true }]);
    const player = me(moved.state);
    expect(player).toMatchObject({ placeId: "cobertura", hours: balance.hoursPerWeek, cash: me(rainy).cash, restBonus: sleep });
    // Não conta como viagem (a conta de viagens serve à avaliação dos bots).
    expect(player.tripLog).toEqual(me(rainy).tripLog);
  });

  it("vale nos dois sentidos e mesmo sem horas sobrando", () => {
    const broke = at(fresh(1), "cobertura", {}, 0);
    expect(quote(broke, "cobertura", "home").blocker).toBeNull();
    // só o custo (sem o encerramento automático da semana, que tem teste próprio)
    const result = stepRaw(broke, { type: "Walk", to: "home" });
    expect(me(result.state)).toMatchObject({ placeId: "home", hours: 0 });
    // Fora do prédio, sem horas, a pé continua recusado.
    expect(quote(broke, "cobertura", "padaria").blocker).toBe("insufficient_hours");
  });

  it("não há ônibus nem carro dentro do prédio, nem passe, bilhete ou tarifa", () => {
    const rich = at(fresh(1), "home", { cash: 500, transport: { car: true, ticket: true, pass: 2 } });
    for (const mode of ["bus", "car"] as const) {
      const q = quote(rich, "home", "cobertura", mode);
      expect(q).toMatchObject({ hours: 0, fare: 0, passUsed: false, ticketUsed: false, blocker: "no_service" });
      const refused = step(rich, { type: "Walk", to: "cobertura", mode });
      expect(refused.events).toEqual([{ type: "WalkRejected", player: 0, to: "cobertura", reason: "no_service", mode }]);
      expect(refused.state).toEqual(rich);
    }
    const walks = legalWalks(rich).filter((a) => a.type === "Walk" && a.to === "cobertura");
    expect(walks).toEqual([{ type: "Walk", to: "cobertura" }]);
  });

  it("o mesmo lugar continua recusado e sem custo", () => {
    const state = at(fresh(1), "home");
    expect(quote(state, "home", "home")).toMatchObject({ blocker: "same_place", hours: 0, fare: 0 });
    const result = step(state, { type: "Walk", to: "home" });
    expect(result.events).toEqual([{ type: "WalkRejected", player: 0, to: "home", reason: "same_place" }]);
    expect(result.state).toEqual(state);
  });

  it("ônibus e carro entre prédios diferentes cobram como antes", () => {
    const rich = at(fresh(1), "home", { cash: 100, transport: { car: true, ticket: false, pass: 0 } });
    expect(quote(rich, "home", "terminal", "bus")).toMatchObject({ hours: 1, fare: busFare, baseHours: 2, sameBuilding: false, blocker: null });
    expect(quote(rich, "home", "terminal", "car")).toMatchObject({ hours: 1, fare: 0, sameBuilding: false, blocker: null });
    expect(quote(rich, "cobertura", "terminal", "bus").hours).toBe(1);
    const bought: PlayerState = me(step(rich, { type: "Walk", to: "terminal", mode: "bus", pay: "cash" }).state);
    expect(bought).toMatchObject({ cash: 100 - busFare, hours: balance.hoursPerWeek - 1 });
    expect(bought.tripLog.now).toEqual({ trips: 1, bus: 1, hours: 1 });
  });

  it("o bônus de sono segue valendo nas viagens de fora do prédio", () => {
    const state = patch(at(fresh(1), "cobertura"), { restBonus: sleep });
    const q = quote(state, "cobertura", "universidade");
    expect(q.sleepSaved).toBeGreaterThan(0);
  });
});

describe("prévia de horas do relógio", () => {
  it("usa o custo do mesmo prédio (0 h) e não prevê nada para o lugar onde já se está", () => {
    const view = viewFor(at(fresh(1), "home"), 0);
    expect(hoursPreview(view, { kind: "trip", to: "cobertura" })).toMatchObject({ walk: 0, action: 0, total: 0, fits: true });
    expect(hoursPreview(view, { kind: "trip", to: "home" })).toBeNull();
    // Fora do prédio continua cobrando a caminhada da cotação.
    expect(hoursPreview(view, { kind: "trip", to: "padaria" })).toMatchObject({ walk: 1, total: 1 });
  });
});
