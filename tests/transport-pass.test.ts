import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import {
  busFare,
  findOffer,
  legalWalks,
  offerBlocker,
  offerPrice,
  passWeeks,
  places,
  step,
  travelQuote,
  viewFor,
} from "../rules";
import type { Action, GameState, PlayerState, RestBonus, Transport, TravelMode } from "../rules";
import { tripOptions } from "../viewkit/travel";

import { at, endWeek, fresh, me, patch } from "./helpers";

const tq = (state: GameState, from: { id: string; zone: number }, to: { id: string; zone: number }, mode?: TravelMode, pay?: "ticket" | "cash" | "pass") =>
  travelQuote(me(state), state.weather, from, to, mode, pay);
const place = (id: string) => places.find((p) => p.id === id)!;


const withTransport = (state: GameState, transport: Partial<Transport>, extra: Partial<PlayerState> = {}): GameState =>
  patch(state, { transport: { ...me(state).transport, ...transport }, ...extra });

const walk = (state: GameState, to: string, mode?: TravelMode, pay?: "ticket" | "cash" | "pass") =>
  step(state, { type: "Walk", to, ...(mode ? { mode } : {}), ...(pay ? { pay } : {}) } as Action);
const buyPass = (state: GameState) => step(at(state, "terminal"), { type: "DoAction", placeId: "terminal", actionId: "buy_pass" });

const PASS = findOffer("terminal", "buy_pass")!;
const simple = (charges = 2): RestBonus => ({ level: "simple", charges });

describe("passe de ônibus: oferta, preço e duração (provisórios, editáveis em content/)", () => {
  it("é uma oferta explícita no Terminal: $48 = 6 tarifas, 0 h, por 3 semanas", () => {
    expect(PASS).toMatchObject({ placeId: "terminal", pass: true, hours: 0, source: "provisional" });
    expect(offerPrice(PASS)).toBe(48);
    expect(offerPrice(PASS)).toBe(6 * busFare);
    expect(passWeeks).toBe(3);
    expect(balance.transport.passWeeks).toBe(3);
    expect(me(fresh(1)).transport).toEqual({ car: false, ticket: false, pass: 0 });
  });

  it("break-even: 6 tarifas em 3 semanas, ou seja, só compensa com mais de 2 viagens de ônibus por semana", () => {
    const rides = offerPrice(PASS) / busFare;
    expect(rides).toBe(6);
    expect(rides / passWeeks).toBe(2);
    // 2 viagens por semana empata; 3 já sai mais barato com o passe
    expect(2 * passWeeks * busFare).toBe(offerPrice(PASS));
    expect(3 * passWeeks * busFare).toBeGreaterThan(offerPrice(PASS));
  });
});

describe("passe de ônibus: compra", () => {
  it("a compra confirmada cobra uma vez e dá o passe cheio, sem gastar horas", () => {
    const start = at(fresh(1), "terminal");
    const bought = buyPass(start);
    expect(bought.events).toEqual([
      expect.objectContaining({ type: "ActionDone", player: 0, actionId: "buy_pass", hours: 0, pass: 3, deltas: expect.objectContaining({ money: -48 }) }),
    ]);
    expect(me(bought.state).money).toBe(me(start).money - 48);
    expect(me(bought.state).transport.pass).toBe(3);
    expect(me(bought.state).hours).toBe(me(start).hours);
    expect(me(bought.state).transport.ticket).toBe(false);
  });

  it("saldo insuficiente recusa sem mutação (dinheiro, horas, passe, bilhete e carga de sono)", () => {
    const start = withTransport(at(fresh(1), "terminal", { money: 47, restBonus: simple() }), { ticket: true });
    const result = step(start, { type: "DoAction", placeId: "terminal", actionId: "buy_pass" });
    expect(result.state).toBe(start);
    expect(result.events).toEqual([{ type: "ActionRejected", player: 0, placeId: "terminal", actionId: "buy_pass", reason: "insufficient_money" }]);
  });

  it("com passe ativo (2 semanas ou mais) comprar é recusado (pass_active) sem mutação, sem empilhar", () => {
    for (const weeks of [2, 3]) {
      const start = withTransport(at(fresh(1), "terminal", { money: 500, restBonus: simple() }), { pass: weeks, ticket: true });
      expect(offerBlocker(me(start), PASS)).toBe("pass_active");
      const result = step(start, { type: "DoAction", placeId: "terminal", actionId: "buy_pass" });
      expect(result.state).toBe(start);
      expect(result.events).toEqual([{ type: "ActionRejected", player: 0, placeId: "terminal", actionId: "buy_pass", reason: "pass_active" }]);
    }
  });

  it("na última semana de validade a renovação reinicia a duração para o valor cheio, nunca soma", () => {
    const start = withTransport(at(fresh(1), "terminal", { money: 500 }), { pass: 1 });
    expect(offerBlocker(me(start), PASS)).toBeNull();
    const renewed = step(start, { type: "DoAction", placeId: "terminal", actionId: "buy_pass" });
    expect(me(renewed.state).transport.pass).toBe(3); // não 4
    expect(me(renewed.state).money).toBe(500 - 48);
    expect(renewed.events[0]).toMatchObject({ type: "ActionDone", player: 0, pass: 3 });
    // logo em seguida já está ativo de novo: sem segunda compra
    expect(offerBlocker(me(renewed.state), PASS)).toBe("pass_active");
  });

  it("só se compra no Terminal", () => {
    const start = at(fresh(1), "home", { money: 500 });
    const result = step(start, { type: "DoAction", placeId: "terminal", actionId: "buy_pass" });
    expect(result.state).toBe(start);
    expect(result.events[0]).toMatchObject({ reason: "wrong_place" });
  });
});

describe("passe de ônibus: validade nas viradas de semana", () => {
  it("sobrevive à virada e expira após 3 viradas; a expiração só é decidida em EndWeek", () => {
    let state = buyPass(fresh(1)).state;
    expect(me(state).transport.pass).toBe(3);
    // caminhar, comprar e agir não mexem na validade
    state = walk(at(state, "home"), "terminal", "bus").state;
    expect(me(state).transport.pass).toBe(3);
    const trail: number[] = [];
    for (let i = 0; i < 3; i++) {
      state = endWeek(state);
      trail.push(me(state).transport.pass);
    }
    expect(trail).toEqual([2, 1, 0]);
    expect(me(endWeek(state)).transport.pass).toBe(0); // nunca fica negativo
  });

  it("vale nas semanas 1, 2 e 3 e a semana 4 volta a pagar a tarifa", () => {
    let state = withTransport(at(fresh(1), "home"), {}, { money: 200 });
    state = buyPass(state).state;
    const money = me(state).money;
    for (let week = 1; week <= 3; week++) {
      state = at(state, "home");
      const ride = walk(state, "terminal", "bus");
      expect(ride.events[0], `semana ${week}`).toMatchObject({ type: "Walked", player: 0, mode: "bus", pass: true });
      expect(ride.events[0]).not.toHaveProperty("fare");
      // No jogo integrado o fim de semana também cobra fome e hospital; o jogador come e descansa para o saldo isolar só a tarifa.
      state = endWeek(patch(ride.state, { health: 100, mealsThisWeek: 3, leisureThisWeek: 1 }));
    }
    expect(me(state).money).toBe(money); // 3 viagens, nenhuma tarifa
    expect(state.week).toBe(4);
    const fourth = walk(at(state, "home"), "terminal", "bus");
    expect(fourth.events[0]).toMatchObject({ fare: busFare });
    expect(me(fourth.state).money).toBe(money - busFare);
  });

  it("zera em partida nova e a pé/carro não tocam no passe", () => {
    expect(me(fresh(1)).transport.pass).toBe(0);
    const state = withTransport(fresh(1), { pass: 2, car: true });
    expect(me(walk(state, "terminal").state).transport).toEqual({ car: true, ticket: false, pass: 2 });
    expect(me(walk(state, "terminal", "car").state).transport).toEqual({ car: true, ticket: false, pass: 2 });
  });
});

describe("passe de ônibus: viagem", () => {
  it("a tarifa é $0 com passe ativo; o tempo é o mesmo do ônibus (−1 h, só 3 h ou mais)", () => {
    const state = withTransport(fresh(1), { pass: 3 });
    const ride = walk(state, "terminal", "bus");
    expect(ride.events).toEqual([{ type: "Walked", player: 0, from: "home", to: "terminal", hours: 2, mode: "bus", modeSaved: 1, pass: true }]);
    expect(me(ride.state).money).toBe(me(state).money);
    expect(me(ride.state).hours).toBe(me(state).hours - 2);
    expect(me(ride.state).transport.pass).toBe(3); // usar não gasta semana
    // sem passe o mesmo trecho custa 2 h e $8: o passe não dá desconto de tempo extra
    const plain = walk(fresh(1), "terminal", "bus");
    expect(plain.events[0]).toMatchObject({ hours: 2, fare: busFare });
  });

  it("o passe não amplia o serviço: trechos de 1 h e 2 h seguem sem ônibus (no_service), sem mutação", () => {
    const state = withTransport(fresh(1), { pass: 3 });
    for (const to of ["padaria", "mercado"]) {
      const result = walk(state, to, "bus");
      expect(result.state).toBe(state);
      expect(result.events[0]).toMatchObject({ reason: "no_service" });
    }
  });

  it("saldo negativo nunca impede a viagem com passe ativo (tarifa $0)", () => {
    const state = withTransport(at(fresh(1), "home", { money: -50 }), { pass: 2 });
    const ride = walk(state, "terminal", "bus");
    expect(ride.events[0]).toMatchObject({ type: "Walked", player: 0, pass: true });
    expect(me(ride.state).money).toBe(-50);
    // com o passe vencido, o mesmo saldo recusa a tarifa
    const expired = walk(withTransport(state, { pass: 0 }), "terminal", "bus");
    expect(expired.events[0]).toMatchObject({ reason: "insufficient_money" });
  });

  it("o bilhete pendente fica intacto com passe ativo e volta a valer depois", () => {
    const state = withTransport(fresh(1), { pass: 3, ticket: true });
    const ride = walk(state, "terminal", "bus");
    expect(me(ride.state).transport.ticket).toBe(true);
    expect(me(ride.state).money).toBe(me(state).money);
    // mesmo pedindo o bilhete ou pagar na hora: com passe ativo o passe paga e nada mais é consumido
    for (const pay of ["ticket", "cash"] as const) {
      const result = walk(state, "terminal", "bus", pay);
      expect(result.events[0]).toMatchObject({ pass: true });
      expect(result.events[0]).not.toHaveProperty("ticket");
      expect(me(result.state).transport.ticket).toBe(true);
      expect(me(result.state).money).toBe(me(state).money);
    }
    // passe vencido: o bilhete pendente é usado como antes
    const expired = walk(withTransport(state, { pass: 0 }), "terminal", "bus");
    expect(expired.events[0]).toMatchObject({ ticket: true });
    expect(me(expired.state).transport.ticket).toBe(false);
  });

  it("o passe também não vira tarifa zero por pagamento inválido ou sem passe", () => {
    const noPass = fresh(1);
    const forged = walk(noPass, "terminal", "bus", "pass");
    expect(forged.state).toBe(noPass);
    expect(forged.events[0]).toMatchObject({ type: "WalkRejected", player: 0, reason: "no_pass", mode: "bus", pay: "pass" });
    const bad = withTransport(fresh(1), { pass: 3 });
    for (const pay of ["free", "gratis", null] as const) {
      const result = step(bad, { type: "Walk", to: "terminal", mode: "bus", pay: pay as never });
      expect(result.state).toBe(bad);
      expect(result.events[0]).toMatchObject({ reason: "unknown_payment" });
    }
  });

  it("não vale para o carro e não muda a cotação dele nem a regra do sono (mínimo 1 h)", () => {
    const base = withTransport(fresh(1), { car: true }, { restBonus: simple() });
    const withPass = withTransport(base, { pass: 3 });
    for (const to of ["padaria", "mercado", "terminal"]) {
      const a = tq(base, place("home"), place(to), "car");
      const b = tq(withPass, place("home"), place(to), "car");
      expect(b).toEqual(a);
      expect(b.payment).toBeNull();
      expect(b.passUsed).toBe(false);
    }
    // ônibus com passe e sono numa rota de 3 h: 3 → 2 (ônibus) → 1 (sono), uma carga, tarifa $0
    const ride = walk(withPass, "terminal", "bus");
    expect(ride.events[0]).toMatchObject({ hours: 1, modeSaved: 1, saved: 1, pass: true });
    expect(me(ride.state).restBonus?.charges).toBe(1);
    // numa rota já em 1 h a carga não é gasta (o passe não muda isso)
    const one = withTransport(base, { pass: 3 }, { restBonus: simple(1) });
    expect(me(walk(one, "terminal", "bus").state).restBonus).toBeNull(); // 3 → 1 usa a última carga
    const car = walk(withPass, "terminal", "car");
    expect(me(car.state).restBonus).toBe(me(withPass).restBonus);
  });

  it("legalWalks e a cotação central expõem o passe: a prévia nunca muda o estado", () => {
    const state = withTransport(fresh(1), { pass: 3 });
    const frozen = JSON.stringify(state);
    const quote = tq(state, place("home"), place("terminal"), "bus");
    expect(quote).toMatchObject({ payment: "pass", passUsed: true, fare: 0, ticketUsed: false, hours: 2, blocker: null });
    const bus = legalWalks(state).filter((a) => a.type === "Walk" && a.mode === "bus");
    expect(bus.length).toBeGreaterThan(0);
    for (const a of bus) expect(a).toMatchObject({ pay: "pass" });
    // opções da interface (prévia, seleção, troca de modo): só leitura
    const trip = tripOptions(viewFor(state, 0), place("home"), place("terminal"));
    expect(trip.options.find((o) => o.mode === "bus")).toMatchObject({ actionable: true, paid: false });
    expect(JSON.stringify(state)).toBe(frozen);
  });
});
