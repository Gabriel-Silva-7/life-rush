import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import catalog from "../content/catalog.json";
import {
  busFare,
  busMinBase,
  findOffer,
  legalWalks,
  offerBlocker,
  offerPrice,
  places,
  sleepSavingFor,
  jobById,
  shiftHours,
  step,
  travelQuote,
  walkCost,
} from "../rules";
import type { Action, GameState, PlayerState, RestBonus, Transport, TravelMode } from "../rules";

import { at, endWeek, fresh, me, patch } from "./helpers";

const tq = (state: GameState, from: { id: string; zone: number }, to: { id: string; zone: number }, mode?: TravelMode, pay?: "ticket" | "cash" | "pass") =>
  travelQuote(me(state), state.weather, from, to, mode, pay);
const walkH = (state: GameState, from: { id: string; zone: number }, to: { id: string; zone: number }) => tq(state, from, to).hours;
const place = (id: string) => places.find((p) => p.id === id)!;


const withTransport = (state: GameState, transport: Partial<Transport>, extra: Partial<PlayerState> = {}): GameState =>
  patch(state, { transport: { ...me(state).transport, ...transport }, ...extra });

const walk = (state: GameState, to: string, mode?: TravelMode, pay?: "ticket" | "cash") =>
  step(state, { type: "Walk", to, ...(mode ? { mode } : {}), ...(pay ? { pay } : {}) } as Action);
const doIt = (state: GameState, placeId: string, actionId: string) => step(state, { type: "DoAction", placeId, actionId });

const simple = (charges = 2): RestBonus => ({ level: "simple", charges });
const luxury = (charges = 3): RestBonus => ({ level: "luxury", charges });

const CAR = findOffer("revenda", "buy_car")!;

describe("transporte: início e posse", () => {
  it("começa a pé, sem carro e sem bilhete, e a compra do carro é inacessível com o saldo inicial", () => {
    const game = fresh(1);
    expect(me(game).transport).toEqual({ car: false, ticket: false, pass: 0 });
    expect(me(game).money).toBe(balance.start.money);
    expect(offerPrice(CAR)).toBeGreaterThan(balance.start.money);
    const here = at(game, "revenda");
    const refused = doIt(here, "revenda", "buy_car");
    expect(refused.events).toEqual([{ type: "ActionRejected", player: 0, placeId: "revenda", actionId: "buy_car", reason: "insufficient_money" }]);
    expect(refused.state).toBe(here);
    expect(me(refused.state).transport.car).toBe(false);
  });

  it("valores do primeiro playtest (provisórios, editáveis): carro $240 + 2 h, ônibus $8 por viagem", () => {
    expect(CAR).toMatchObject({ hours: 2, source: "provisional", vehicle: "car" });
    expect(offerPrice(CAR)).toBe(240);
    expect(busFare).toBe(8);
    expect(busMinBase).toBe(3);
    expect(balance.transport.note).toMatch(/PROVISÓRIO/);
  });

  it("a pé continua grátis em todos os trajetos: regra 1 + diferença de zonas, sem dinheiro nem posse", () => {
    for (const to of places) {
      if (to.id === "home") continue;
      const result = walk(fresh(1), to.id);
      const base = walkCost(place("home"), to);
      expect(result.events).toEqual([{ type: "Walked", player: 0, from: "home", to: to.id, hours: base }]);
      expect(me(result.state).money).toBe(balance.start.money);
      expect(me(result.state).transport).toEqual({ car: false, ticket: false, pass: 0 });
    }
    expect(walkCost(place("home"), place("padaria"))).toBe(1);
    expect(walkCost(place("home"), place("mercado"))).toBe(2);
    expect(walkCost(place("home"), place("terminal"))).toBe(3);
  });

  it("caminho verificável até o carro com a renda real de atendente (job do PR #5): $120 + 6×$30 − 3×$12 = $264", () => {
    const shift = findOffer("fastfood", "work_shift")!;
    const meal = findOffer("fastfood", "eat_fast")!;
    const wage = jobById("atendente")!.wage;
    // o turno temporário do PR #4 (4 h × $8) saiu: agora a renda é o emprego `atendente` (6 h × $5, +3 de estresse)
    expect(shift).toMatchObject({ kind: "work", job: "atendente", hours: shiftHours });
    expect(wage * shiftHours).toBe(30);
    expect(meal.price).toBe(12);

    // Candidatura na Agência (zona 1, a 2 h a pé do apartamento; o ônibus não serve trechos de 2 h), depois Restaurante.
    let state = walk(fresh(1), "agencia").state;
    state = step(state, { type: "DoAction", placeId: "agencia", actionId: "apply_job", params: { jobId: "atendente" } }).state;
    expect(me(state).job?.jobId).toBe("atendente");
    state = walk(state, "fastfood").state;
    for (let i = 0; i < 6; i++) state = doIt(state, "fastfood", "work_shift").state;
    for (let i = 0; i < 3; i++) state = doIt(state, "fastfood", "eat_fast").state;
    expect(me(state).money).toBe(120 + 6 * wage * shiftHours - 3 * meal.price); // $264
    // Restaurante (zona 2) → Revenda (zona 1) é um trecho de 2 h: o ônibus não serve e nada é cobrado; vai-se a pé.
    const refused = walk(state, "revenda", "bus");
    expect(refused.state).toBe(state);
    expect(refused.events[0]).toMatchObject({ type: "WalkRejected", player: 0, reason: "no_service" });
    const onFoot = walk(state, "revenda");
    expect(me(onFoot.state).money).toBe(264);
    const bought = doIt(onFoot.state, "revenda", "buy_car");
    expect(bought.events[0]).toMatchObject({ type: "ActionDone", player: 0, vehicle: "car", hours: 2, deltas: { money: -240 } });
    expect(me(bought.state).transport.car).toBe(true);
    expect(me(bought.state).money).toBe(24);
    // tudo dentro das 60 h da primeira semana: 2 + 1 (Agência) + 2 (a pé) + 36 (turnos) + 3 (refeições) + 2 (a pé) + 2 (compra)
    expect(me(bought.state).hours).toBe(balance.hoursPerWeek - 2 - 1 - 2 - shiftHours * 6 - 3 * meal.hours - 2 - 2);
  });
});

describe("transporte: tarifa única e bilhete pendente", () => {
  it("há uma única tabela de tarifa: o bilhete custa a tarifa do ônibus e o price dele no catálogo é ignorado", () => {
    const ticket = findOffer("terminal", "buy_ticket")!;
    expect(offerPrice(ticket)).toBe(busFare);
    expect(busFare).toBe(balance.transport.bus.fare);
    expect(ticket.price).toBe(0);
    expect(ticket.hours).toBe(0);
    expect(catalog.note).toMatch(/uma só tabela de tarifa/);
  });

  it("Apartamento → Terminal oferece o ônibus ali mesmo, sem ir antes ao Terminal e sem bilhete: paga ao confirmar", () => {
    const game = fresh(1);
    expect(me(game).placeId).toBe("home");
    expect(tq(game, place("home"), place("terminal"), "bus").blocker).toBeNull();
    const ride = walk(game, "terminal", "bus");
    expect(ride.events).toEqual([{ type: "Walked", player: 0, from: "home", to: "terminal", hours: 2, mode: "bus", modeSaved: 1, fare: busFare }]);
    expect(me(ride.state).money).toBe(me(game).money - busFare);
    expect(me(ride.state).hours).toBe(me(game).hours - 2);
  });

  it("comprar o bilhete (mesmo valor) deixa um único bilhete pendente que paga a próxima viagem, uma vez", () => {
    const start = at(fresh(1), "terminal");
    const bought = doIt(start, "terminal", "buy_ticket");
    expect(bought.events[0]).toMatchObject({ type: "ActionDone", player: 0, ticket: true, hours: 0, deltas: { money: -busFare } });
    expect(me(bought.state).transport.ticket).toBe(true);
    expect(me(bought.state).hours).toBe(me(start).hours);
    // um por vez: comprar de novo é recusado sem cobrar
    expect(offerBlocker(me(bought.state), findOffer("terminal", "buy_ticket")!)).toBe("already_owned");
    const again = doIt(bought.state, "terminal", "buy_ticket");
    expect(again.state).toBe(bought.state);
    expect(again.events).toEqual([{ type: "ActionRejected", player: 0, placeId: "terminal", actionId: "buy_ticket", reason: "already_owned" }]);
    // a viagem com o bilhete não cobra dinheiro e consome o bilhete
    const ride = walk(bought.state, "home", "bus");
    expect(ride.events).toEqual([{ type: "Walked", player: 0, from: "terminal", to: "home", hours: 2, mode: "bus", modeSaved: 1, ticket: true }]);
    expect(me(ride.state).money).toBe(me(bought.state).money);
    expect(me(ride.state).transport.ticket).toBe(false);
    // a segunda viagem não tem bilhete: paga a tarifa ao confirmar (nenhum duplo desconto)
    const second = walk(at(ride.state, "terminal"), "home", "bus");
    expect(second.events[0]).toMatchObject({ fare: busFare });
    expect(me(second.state).money).toBe(me(ride.state).money - busFare);
  });

  it("pagar na hora com bilhete guardado mantém o bilhete (escolha explícita)", () => {
    const game = withTransport(fresh(1), { ticket: true });
    const cash = walk(game, "terminal", "bus", "cash");
    expect(me(cash.state).money).toBe(me(game).money - busFare);
    expect(me(cash.state).transport.ticket).toBe(true);
    const ticket = walk(game, "terminal", "bus", "ticket");
    expect(me(ticket.state).money).toBe(me(game).money);
    expect(me(ticket.state).transport.ticket).toBe(false);
  });

  it("o ônibus só serve trechos longos (3 h ou mais a pé): sem cobrança em rota sem ganho", () => {
    const game = fresh(1);
    for (const to of ["padaria", "mercado"]) {
      const result = walk(game, to, "bus");
      expect(result.state).toBe(game);
      expect(result.events[0]).toMatchObject({ type: "WalkRejected", player: 0, reason: "no_service", mode: "bus" });
    }
    expect(tq(game, place("home"), place("terminal"), "bus").blocker).toBeNull();
  });
});

describe("transporte: recusas nunca cobram nem consomem nada", () => {
  const rich = (patch: Partial<PlayerState> = {}) => at(fresh(1), "home", { restBonus: simple(), ...patch });

  const cases: [string, GameState, Action, string][] = [
    ["sem carro", rich(), { type: "Walk", to: "mercado", mode: "car" }, "no_car"],
    ["ônibus numa viagem de 1 h", rich(), { type: "Walk", to: "padaria", mode: "bus" }, "no_service"],
    ["ônibus numa viagem de 2 h", rich(), { type: "Walk", to: "mercado", mode: "bus" }, "no_service"],
    ["bilhete que não existe", rich(), { type: "Walk", to: "terminal", mode: "bus", pay: "ticket" }, "no_ticket"],
    ["saldo menor que a tarifa", rich({ money: busFare - 1 }), { type: "Walk", to: "terminal", mode: "bus" }, "insufficient_money"],
    ["horas insuficientes no ônibus", at(rich(), "home", {}, 0), { type: "Walk", to: "terminal", mode: "bus" }, "insufficient_hours"],
    ["mesmo lugar", rich(), { type: "Walk", to: "home", mode: "bus" }, "same_place"],
    ["destino desconhecido", rich(), { type: "Walk", to: "lugar-nenhum", mode: "bus" }, "unknown_destination"],
    ["modo fora da lista", rich(), { type: "Walk", to: "terminal", mode: "helicoptero" as TravelMode }, "unknown_mode"],
    ["pagamento fora da lista (não vira tarifa zero)", rich(), { type: "Walk", to: "terminal", mode: "bus", pay: "free" as never }, "unknown_payment"],
    ["pagamento nulo", rich(), { type: "Walk", to: "terminal", mode: "bus", pay: null as never }, "unknown_payment"],
    ["pagamento fora da lista com bilhete guardado", withTransport(rich(), { ticket: true }), { type: "Walk", to: "terminal", mode: "bus", pay: "gratis" as never }, "unknown_payment"],
    ["pagamento fora da lista a pé", rich(), { type: "Walk", to: "terminal", pay: "free" as never }, "unknown_payment"],
  ];

  for (const [name, state, action, reason] of cases) {
    it(`${name}: ${reason}, sem mutação (dinheiro, bilhete, bônus de sono e horas intactos)`, () => {
      const result = step(state, action);
      expect(result.state).toBe(state);
      expect(result.events).toHaveLength(1);
      expect(result.events[0]).toMatchObject({ type: "WalkRejected", player: 0, reason });
      expect(me(result.state).money).toBe(me(state).money);
      expect(me(result.state).transport).toBe(me(state).transport);
      expect(me(result.state).restBonus).toBe(me(state).restBonus);
      expect(me(result.state).hours).toBe(me(state).hours);
    });
  }

  it("a recusa por falta de dinheiro vale só para desembolso positivo: o mesmo saldo cobre a tarifa exata", () => {
    const exact = rich({ money: busFare });
    expect(me(walk(exact, "terminal", "bus").state).money).toBe(0);
  });
});

describe("transporte: saldo negativo nunca barra viagem grátis ou já paga", () => {
  const broke = (patch: Partial<PlayerState> = {}) => at(fresh(1), "home", { money: -50, ...patch });

  it("a pé funciona com saldo negativo", () => {
    const result = walk(broke(), "terminal");
    expect(result.events[0]).toMatchObject({ type: "Walked", player: 0, hours: 3 });
    expect(me(result.state).money).toBe(-50);
  });

  it("carro já comprado funciona com saldo negativo (grátis) e não cobra nada", () => {
    const state = broke({ transport: { car: true, ticket: false, pass: 0 } });
    const result = walk(state, "terminal", "car");
    expect(result.events).toEqual([{ type: "Walked", player: 0, from: "home", to: "terminal", hours: 1, mode: "car", modeSaved: 2 }]);
    expect(me(result.state).money).toBe(-50);
  });

  it("bilhete já pago funciona com saldo negativo e não mexe no dinheiro", () => {
    const state = broke({ transport: { car: false, ticket: true, pass: 0 } });
    const result = walk(state, "terminal", "bus");
    expect(result.events).toEqual([{ type: "Walked", player: 0, from: "home", to: "terminal", hours: 2, mode: "bus", modeSaved: 1, ticket: true }]);
    expect(me(result.state).money).toBe(-50);
    expect(me(result.state).transport.ticket).toBe(false);
  });

  it("o ônibus pago na hora segue recusado com saldo negativo (desembolso positivo)", () => {
    const result = walk(broke(), "terminal", "bus");
    expect(result.events[0]).toMatchObject({ type: "WalkRejected", player: 0, reason: "insufficient_money" });
    expect(me(result.state).money).toBe(-50);
  });

  it("as três viagens sem desembolso aparecem em legalWalks com saldo negativo", () => {
    const state = broke({ transport: { car: true, ticket: true, pass: 0 } });
    const modes = new Set(legalWalks(state).map((a) => (a.type === "Walk" ? (a.mode ?? "foot") : "")));
    expect(modes).toEqual(new Set(["foot", "bus", "car"]));
    expect(legalWalks(broke()).every((a) => a.type === "Walk" && !a.mode)).toBe(true);
  });
});

describe("transporte: carro, propriedade durável e vantagem recorrente", () => {
  it("comprar na Revenda é uma vez só; sobrevive à semana e zera em partida nova", () => {
    const rich = at(fresh(1), "revenda", { money: 700 });
    const bought = doIt(rich, "revenda", "buy_car");
    expect(me(bought.state).money).toBe(700 - offerPrice(CAR));
    expect(me(bought.state).transport.car).toBe(true);
    const again = doIt(bought.state, "revenda", "buy_car");
    expect(again.state).toBe(bought.state);
    expect(again.events).toEqual([{ type: "ActionRejected", player: 0, placeId: "revenda", actionId: "buy_car", reason: "already_owned" }]);
    const nextWeek = endWeek(bought.state);
    expect(me(nextWeek).transport.car).toBe(true);
    expect(me(fresh(1)).transport.car).toBe(false);
  });

  it("só se compra o carro na Revenda e o bilhete no Terminal", () => {
    expect(doIt(at(fresh(1), "home", { money: 900 }), "home", "buy_car").events[0]).toMatchObject({ reason: "unknown_action" });
    expect(doIt(at(fresh(1), "terminal", { money: 900 }), "terminal", "buy_car").events[0]).toMatchObject({ reason: "unknown_action" });
    expect(doIt(at(fresh(1), "revenda", { money: 900 }), "revenda", "buy_ticket").events[0]).toMatchObject({ reason: "unknown_action" });
    expect(doIt(at(fresh(1), "home", { money: 900 }), "terminal", "buy_ticket").events[0]).toMatchObject({ reason: "wrong_place" });
  });

  it("o carro economiza de forma perceptível em relação ao ônibus numa rota real: Apartamento → Terminal (3/2/1 h)", () => {
    const state = withTransport(fresh(1), { car: true });
    const foot = tq(state, place("home"), place("terminal"), "foot");
    const bus = tq(state, place("home"), place("terminal"), "bus", "cash");
    const car = tq(state, place("home"), place("terminal"), "car");
    expect([foot.hours, bus.hours, car.hours]).toEqual([3, 2, 1]);
    expect([foot.fare, bus.fare, car.fare]).toEqual([0, busFare, 0]);
    // o carro poupa 1 h a mais que o ônibus e não cobra tarifa
    expect(bus.hours - car.hours).toBe(1);
    expect(car.fare).toBeLessThan(bus.fare);
  });

  it("o carro leva a 1 h nas rotas média (Mercado) e longa (Terminal), sem tarifa, e nada muda na viagem de 1 h", () => {
    const state = withTransport(fresh(1), { car: true });
    for (const [to, expected] of [["padaria", 1], ["mercado", 1], ["terminal", 1]] as const) {
      const quote = tq(state, place("home"), place(to), "car");
      expect([quote.hours, quote.fare]).toEqual([expected, 0]);
    }
  });

  it("a viagem de carro não cobra nada, não consome bilhete e mantém a posse", () => {
    const state = withTransport(fresh(1), { car: true, ticket: true });
    const result = walk(state, "universidade", "car");
    expect(me(result.state).money).toBe(me(state).money);
    expect(me(result.state).transport).toEqual({ car: true, ticket: true, pass: 0 });
    expect(me(result.state).hours).toBe(me(state).hours - 1);
  });
});

describe("transporte: bônus de sono em rotas de 1 h, 2 h e 3 h, com e sem bônus", () => {
  // Rotas reais a partir do Apartamento: Padaria (1 h a pé), Mercado (2 h) e Terminal (3 h).
  it("as rotas usadas têm 1 h, 2 h e 3 h a pé", () => {
    expect(["padaria", "mercado", "terminal"].map((id) => walkCost(place("home"), place(id)))).toEqual([1, 2, 3]);
  });

  // [modo, rota, horas sem bônus, horas com bônus de cama, cargas gastas]; `null` = o modo não serve a rota
  const matrix: [TravelMode, string, number | null, number | null, number][] = [
    ["foot", "padaria", 1, 1, 0],
    ["foot", "mercado", 2, 1, 1],
    ["foot", "terminal", 3, 2, 1],
    ["bus", "padaria", null, null, 0],
    ["bus", "mercado", null, null, 0],
    ["bus", "terminal", 2, 1, 1],
    ["car", "padaria", 1, 1, 0],
    ["car", "mercado", 1, 1, 0],
    ["car", "terminal", 1, 1, 0],
  ];

  for (const [mode, to, without, withBonus, spent] of matrix) {
    for (const bonus of [simple(), luxury()]) {
      it(`${mode} → ${to}: ${without ?? "não serve"} h sem bônus, ${withBonus ?? "não serve"} h com ${bonus.level} (${spent} carga gasta)`, () => {
        const base = withTransport(fresh(1), { car: true }, { money: 100 });
        const pay = mode === "bus" ? "cash" : undefined;
        const state = patch(base, { restBonus: bonus });
        if (without === null || withBonus === null) {
          for (const s of [base, state]) {
            const result = walk(s, to, mode, pay);
            expect(result.state).toBe(s); // recusado sem mutação: nem tarifa nem carga
            expect(result.events[0]).toMatchObject({ type: "WalkRejected", player: 0, reason: "no_service" });
          }
          return;
        }
        const plain = walk(base, to, mode, pay);
        expect(plain.events[0]).toMatchObject({ type: "Walked", player: 0, hours: without });
        expect(me(plain.state).hours).toBe(me(base).hours - without);

        const result = walk(state, to, mode, pay);
        expect(result.events[0]).toMatchObject({ type: "Walked", player: 0, hours: withBonus });
        expect(me(result.state).hours).toBe(me(state).hours - withBonus);
        // a carga só é gasta quando de fato melhora a viagem; nunca duas vezes
        expect(me(result.state).restBonus?.charges ?? 0).toBe(bonus.charges - spent);
        // a tarifa do ônibus é cobrada uma vez e independe do bônus
        expect(me(result.state).money).toBe(me(state).money - (mode === "bus" ? busFare : 0));
        // o custo exibido pela cotação é o cobrado
        const quote = tq(state, place("home"), place(to), mode, pay);
        expect(quote.hours).toBe(withBonus);
        expect(quote.sleepSaved).toBe(spent);
      });
    }
  }

  it("com sono, a rota média a pé vai de 2 h a 1 h e o carro preserva a carga (mesmo tempo, sem gasto)", () => {
    const state = withTransport(fresh(1), { car: true }, { restBonus: simple() });
    const foot = walk(state, "mercado");
    expect(foot.events[0]).toMatchObject({ hours: 1, saved: 1 });
    expect(me(foot.state).restBonus?.charges).toBe(1);
    const car = walk(state, "mercado", "car");
    expect(car.events[0]).toMatchObject({ hours: 1, modeSaved: 1 });
    expect(car.events[0]).not.toHaveProperty("saved");
    expect(me(car.state).restBonus).toBe(me(state).restBonus);
  });

  it("o mínimo é 1 h em qualquer combinação e a última carga some ao ser gasta", () => {
    const state = withTransport(fresh(1), { car: true }, { restBonus: simple(1) });
    const first = walk(state, "terminal", "bus", "cash");
    expect(first.events[0]).toMatchObject({ hours: 1, saved: 1, modeSaved: 1 });
    expect(me(first.state).restBonus).toBeNull();
    for (const mode of ["foot", "bus", "car"] as const) {
      for (const to of ["padaria", "mercado", "terminal"]) {
        const quote = tq(patch(state, { restBonus: luxury() }), place("home"), place(to), mode, "cash");
        expect(quote.hours).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it("sleepSavingFor só poupa se sobra mais de 1 h e nunca baixa o custo de 1 h", () => {
    expect(sleepSavingFor(simple(), 1)).toBe(0);
    expect(sleepSavingFor(simple(), 2)).toBe(1);
    expect(sleepSavingFor(simple(), 3)).toBe(1);
    expect(sleepSavingFor(simple(0), 3)).toBe(0);
    expect(sleepSavingFor(null, 3)).toBe(0);
  });

  it("a viagem de 1 h (ou que já chegou a 1 h) não gasta carga: nenhum gasto duplo", () => {
    const state = withTransport(fresh(1), { car: true }, { restBonus: luxury() });
    expect(me(walk(state, "padaria").state).restBonus).toBe(me(state).restBonus);
    expect(me(walk(state, "mercado", "car").state).restBonus).toBe(me(state).restBonus);
    expect(me(walk(state, "terminal", "car").state).restBonus).toBe(me(state).restBonus);
  });

  it("walkHours (a pé) segue igual ao de sempre e a pé com bônus continua a regra do sono", () => {
    const state = at(fresh(1), "home", { restBonus: simple() });
    expect(walkH(state, place("home"), place("mercado"))).toBe(1);
    expect(walkH(state, place("home"), place("padaria"))).toBe(1);
    expect(walkH(fresh(1), place("home"), place("terminal"))).toBe(3);
  });
});

describe("transporte: cotação central e legalWalks", () => {
  it("legalWalks lista a pé sempre e ônibus só nos trechos longos onde o saldo cobre", () => {
    const state = fresh(1);
    const walks = legalWalks(state);
    expect(walks.filter((a) => a.type === "Walk" && !a.mode)).toHaveLength(places.length - 1);
    expect(walks.some((a) => a.type === "Walk" && a.mode === "car")).toBe(false);
    const bus = walks.filter((a) => a.type === "Walk" && a.mode === "bus");
    expect(bus.length).toBeGreaterThan(0);
    for (const a of bus) expect(a.type === "Walk" && walkCost(place("home"), place(a.to))).toBeGreaterThanOrEqual(busMinBase);
    expect(legalWalks(patch(state, { money: 0 })).some((a) => a.type === "Walk" && a.mode === "bus")).toBe(false);
  });

  it("propriedade e bilhete sobrevivem à virada de semana", () => {
    const state = withTransport(fresh(1), { car: true, ticket: true });
    const next = endWeek(state);
    expect(me(next).transport).toEqual({ car: true, ticket: true, pass: 0 });
  });
});
