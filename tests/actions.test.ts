import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import map from "../content/map.json";
import town from "../content/town.json";
import { findOffer, legalActions, offerBlocker, offerHours, offers, offersAt, places, sleepLevel, step, stepRaw, travelQuote } from "../rules";
import type { Action, Equipment, GameState, PlayerState } from "../rules";
import { at, endWeek, fresh, housing, me, patch } from "./helpers";

/** Horas da semana normal (`balance.hoursPerWeek`). */
const H = balance.hoursPerWeek;

const newGame = fresh;
const own = (eq: Partial<Equipment>, extra: Partial<PlayerState> = {}): Partial<PlayerState> => ({
  equipment: { fridge: false, bed: false, luxuryBed: false, ...eq },
  ...extra,
});
const FRIDGE = own({ fridge: true });
const BED = own({ bed: true });
const PENT = (eq: Partial<Equipment> = {}, extra: Partial<PlayerState> = {}) => own(eq, { housing: housing("nice", 4), ...extra });
const doIt = (state: GameState, placeId: string, actionId: string) => step(state, { type: "DoAction", placeId, actionId });
const walk = (state: GameState, to: string) => step(state, { type: "Walk", to });
const place = (id: string) => places.find((p) => p.id === id)!;
const walkHours = (state: GameState, from: { id: string; zone: number }, to: { id: string; zone: number }) =>
  travelQuote(me(state), state.weather, from, to).hours;

describe("catálogo de ações (content/catalog.json)", () => {
  it("usa os números oficiais da spec e do GDD como referência", () => {
    // Reescala de 30 h: descansar 4 → 2 h e cozinhar 2 → 1 h (a origem continua a da spec e do GDD).
    expect(findOffer("home", "rest")).toMatchObject({ hours: 2, price: 0, source: "spec" });
    expect(findOffer("cobertura", "rest")).toMatchObject({ hours: 2 });
    expect(findOffer("home", "cook")).toMatchObject({ hours: 1, fridge: -1, meals: 1, source: "gdd" });
    expect(findOffer("mercado", "buy_food")).toMatchObject({ hours: 1, price: 24, fridge: 4, source: "gdd" });
  });

  it("só tem lugares que existem, preços inteiros e ids únicos por lugar", () => {
    const placeIds = new Set(map.places.map((p) => p.id));
    const keys = new Set<string>();
    for (const offer of offers) {
      expect(placeIds.has(offer.placeId)).toBe(true);
      // O bilhete e o passe do Terminal não gastam horas (0); todas as outras ofertas gastam pelo menos 1 h.
      expect(Number.isInteger(offer.hours) && offer.hours >= (offer.ticket || offer.pass ? 0 : 1)).toBe(true);
      expect(Number.isInteger(offer.price) && offer.price >= 0).toBe(true);
      expect(Number.isInteger(offer.fridge) && Number.isInteger(offer.meals)).toBe(true);
      const key = `${offer.placeId}:${offer.actionId}:${offer.job ?? ""}`;
      expect(keys.has(key)).toBe(false);
      keys.add(key);
    }
  });

  it("marca como extensão provisória os actionIds fora da lista do contrato", () => {
    const contract = new Set(["rest", "cook", "move_cheap", "move_nice", "eat_fast", "buy_food", "train", "walk_park", "study", "apply_job", "buy_outfit", "buy_fancy", "culture", "work_shift", "end_week"]);
    for (const offer of offers) expect(Boolean(offer.extension)).toBe(!contract.has(offer.actionId));
    expect(offers.filter((offer) => offer.extension).map((offer) => offer.actionId).sort()).toEqual([
      "buy_fridge",
      "buy_bed",
      "buy_luxury_bed",
      "buy_ticket",
      "buy_pass",
      "buy_car",
      "buy_food_small",
      "buy_food_big",
      "buy_pet_gato",
      "buy_pet_cachorro",
      "buy_pet_calopsita",
      "buy_pet_tartaruga",
      "care_pet",
      "care_pet",
      "care_pet",
      "pay_rent",
      "pay_rent",
      "rest_park",
      "odd_job",
      "renegotiate",
    ].sort());
  });

  it("destinos sem dados continuam visita sem ação (a Agência só tem as vagas de content/jobs.json)", () => {
    for (const id of ["cinema", "clinica", "padaria", "cafe", "barbearia", "floricultura", "livraria", "lavanderia"]) {
      expect(offersAt(id)).toHaveLength(0);
    }
    expect(offersAt("agencia").every((offer) => offer.actionId === "apply_job" && offer.kind === "apply")).toBe(true);
    expect(doIt(newGame(1), "agencia", "apply_job").events).toEqual([
      { type: "ActionRejected", player: 0, placeId: "agencia", actionId: "apply_job", reason: "unknown_action" },
    ]);
  });

  it("os lugares com ação existem na cidade (town.json)", () => {
    const townIds = new Set(town.destinations.map((d) => d.id));
    for (const offer of offers) expect(townIds.has(offer.placeId)).toBe(true);
  });

  it("nenhuma compra de bem no apartamento: os bens só se compram na Loja de móveis", () => {
    // Em casa, além de descansar, cozinhar e pagar o aluguel, só o cuidado do pet (que não é compra de bem).
    expect(offersAt("home").map((o) => o.actionId)).toEqual(["rest", "cook", "pay_rent", "care_pet"]);
    expect(offersAt("cobertura").map((o) => o.actionId)).toEqual(["rest", "cook", "pay_rent", "move_nice", "care_pet"]);
    // Na praça, o descanso grátis e o cuidado do pet de quem está sem-teto.
    expect(offersAt("parque").map((o) => o.actionId)).toContain("care_pet");
    // Na Loja de móveis, os bens e o balcão de pets.
    expect(offersAt("shopping").map((o) => o.actionId)).toEqual(["buy_fridge", "buy_bed", "buy_luxury_bed", "buy_pet_gato", "buy_pet_cachorro", "buy_pet_calopsita", "buy_pet_tartaruga"]);
    for (const offer of offers) if (offer.unlock) expect(offer.placeId).toBe("shopping");
    // Mudar de moradia é locação, não compra de bem, e fica na própria cobertura.
    expect(findOffer("cobertura", "move_nice")).toMatchObject({ moves: "nice", price: 360, hours: 2, source: "provisional" });
    expect(findOffer("cobertura", "move_nice")!.unlock).toBeUndefined();
  });
});

describe("DoAction", () => {
  it("começa com o jogador definido em balance.json (valores provisórios)", () => {
    const { note, ...start } = balance.start;
    expect(note).toMatch(/PROVISÓRIOS/);
    expect(me(newGame(1))).toMatchObject({
      cash: start.cash, health: start.health, education: start.education, happiness: start.happiness,
      stress: start.stress, fridge: start.fridge, mealsThisWeek: 0, leisureThisWeek: 0,
      transport: start.transport,
    });
    expect(me(newGame(1))).toMatchObject({
      fridge: 0,
      equipment: { fridge: false, bed: false, luxuryBed: false },
      housing: { tier: "couch" },
      restBonus: null,
    });
  });

  it("compra: gasta dinheiro e horas e enche a geladeira, uma única vez", () => {
    const state = at(newGame(1), "mercado", FRIDGE, 58);
    const result = doIt(state, "mercado", "buy_food");
    expect(me(result.state)).toMatchObject({ hours: 57, placeId: "mercado" });
    expect(me(result.state)).toMatchObject({ cash: 96, fridge: 4 });
    expect(result.events).toEqual([
      {
        type: "ActionDone", player: 0,
        placeId: "mercado",
        actionId: "buy_food",
        hours: 1,
        deltas: { money: -24, health: 0, education: 0, happiness: 0, stress: 0, fridge: 4, meals: 0 },
      },
    ]);
    expect(me(state).fridge).toBe(0); // entrada intacta
    expect(me(state).cash).toBe(120);
  });

  it("preparar e comer consome 1 refeição do estoque e registra a refeição", () => {
    const state = at(newGame(1), "home", { ...FRIDGE, fridge: 3 });
    const result = doIt(state, "home", "cook");
    expect(me(result.state).hours).toBe(H - 1);
    expect(me(result.state)).toMatchObject({ fridge: 2, mealsThisWeek: 1, health: 71, happiness: 61 });
    expect(me(doIt(at(newGame(1), "cobertura", PENT({ fridge: true }, { fridge: 1 })), "cobertura", "cook").state).fridge).toBe(0);
  });

  it("faz clamp dos atributos e informa a variação realmente aplicada", () => {
    const state = at(newGame(1), "home", { health: 98, stress: 3 });
    const result = doIt(state, "home", "rest");
    expect(me(result.state)).toMatchObject({ health: 99, stress: 0 });
    expect(result.events[0]).toMatchObject({ deltas: { health: 1, stress: -3 } });
  });

  it("recusa sem mudar o estado: lugar errado, dinheiro, horas, geladeira cheia e sem estoque", () => {
    const base = newGame(1);
    const cases: [GameState, string, string, string][] = [
      [base, "mercado", "buy_food", "wrong_place"],
      [at(base, "mercado", { ...FRIDGE, cash: 23 }), "mercado", "buy_food", "insufficient_money"],
      [at(base, "mercado", FRIDGE, 0), "mercado", "buy_food", "insufficient_hours"],
      [at(base, "home", {}, 1), "home", "rest", "insufficient_hours"],
      [at(base, "mercado", { ...FRIDGE, fridge: 11 }), "mercado", "buy_food", "fridge_full"],
      [at(base, "home", { ...FRIDGE, fridge: 0 }), "home", "cook", "no_stock"],
      [base, "home", "teletransportar", "unknown_action"],
    ];
    for (const [state, placeId, actionId, reason] of cases) {
      const result = doIt(state, placeId, actionId);
      expect(result.state).toBe(state);
      expect(result.events).toEqual([{ type: "ActionRejected", player: 0, placeId, actionId, reason }]);
    }
  });

  it("aceita o limite exato: dinheiro, horas e geladeira em 14", () => {
    const exact = at(newGame(1), "mercado", { ...FRIDGE, cash: 24, fridge: 10 }, 1);
    // só o custo (sem o encerramento automático da semana, que tem teste próprio)
    const result = stepRaw(exact, { type: "DoAction", placeId: "mercado", actionId: "buy_food" });
    expect(me(result.state)).toMatchObject({ hours: 0 });
    expect(me(result.state)).toMatchObject({ cash: 0, fridge: 14 });
  });

  it("offerBlocker (usado pela interface) coincide com o que step recusa", () => {
    const state = at(newGame(1), "mercado", { ...FRIDGE, cash: 20 });
    expect(offerBlocker(me(state), findOffer("mercado", "buy_food")!)).toBe("insufficient_money");
    expect(offerBlocker(me(state), findOffer("mercado", "buy_food_small")!)).toBeNull();
    const doActions = legalActions(state).filter((a) => a.type === "DoAction");
    expect(doActions.map((a) => (a as Extract<Action, { type: "DoAction" }>).actionId)).toEqual(["buy_food_small", "odd_job"]);
  });

  it("encerrar o turno do humano não zera nada ainda: os contadores semanais só zeram na abertura da semana seguinte", () => {
    let state = at(newGame(1), "home", { ...FRIDGE, fridge: 2 });
    state = doIt(state, "home", "cook").state;
    expect(me(state).mealsThisWeek).toBe(1);
    const turnEnd = step(state, { type: "EndWeek" }).state;
    expect(me(turnEnd, 0)).toMatchObject({ mealsThisWeek: 1, fridge: 1 });
    expect(turnEnd.turn).toBe(1);
    // Fechada a semana (todos encerram), os contadores zeram e estoque e dinheiro ficam.
    const next = endWeek(state);
    expect(me(next)).toMatchObject({ mealsThisWeek: 0, fridge: 1, hours: H });
    expect(me(next).cash).toBe(me(state).cash);
  });

  it("jornada completa é determinística: loja → geladeira → mercado → compra → casa → preparar → descansar", () => {
    function play() {
      let state = newGame(7);
      for (const action of [
        { type: "Walk", to: "shopping" },
        { type: "DoAction", placeId: "shopping", actionId: "buy_fridge" },
        { type: "Walk", to: "mercado" },
        { type: "DoAction", placeId: "mercado", actionId: "buy_food" },
        { type: "Walk", to: "home" },
        { type: "DoAction", placeId: "home", actionId: "cook" },
        { type: "DoAction", placeId: "home", actionId: "rest" },
      ] as const) state = step(state, action).state;
      return state;
    }
    const final = play();
    expect(final).toEqual(play());
    expect(me(final)).toMatchObject({ placeId: "home", hours: H - 1 - 1 - 1 - 1 - 1 - 1 - 2 });
    expect(me(final)).toMatchObject({ cash: 6, fridge: 3, mealsThisWeek: 1, health: 72, stress: 16, restBonus: null });
  });

  it("lanchonete, academia, praça, universidade e centro cultural têm ações reais com custo", () => {
    for (const [id, action] of [["fastfood", "eat_fast"], ["academia", "train"], ["parque", "walk_park"], ["universidade", "study"], ["centro_cultural", "culture"]] as const) {
      const result = doIt(at(newGame(1), id), id, action);
      expect(result.events[0].type).toBe("ActionDone");
      expect(me(result.state).hours).toBeLessThan(H);
    }
    expect(me(doIt(at(newGame(1), "fastfood"), "fastfood", "eat_fast").state).mealsThisWeek).toBe(1);
    expect(me(doIt(at(newGame(1), "parque"), "parque", "walk_park").state).leisureThisWeek).toBe(1);
    expect(me(doIt(at(newGame(1), "universidade"), "universidade", "study").state).education).toBe(14);
  });
});

describe("Loja de móveis: bens do apartamento (valores provisórios)", () => {
  const fridge = () => findOffer("shopping", "buy_fridge")!;
  const bed = () => findOffer("shopping", "buy_bed")!;
  const lux = () => findOffer("shopping", "buy_luxury_bed")!;

  it("preços e horas são do catálogo, provisórios; geladeira e cama simples cabem nos $120 iniciais, uma ou outra", () => {
    expect(fridge()).toMatchObject({ source: "provisional", unlock: "fridge", price: 90, hours: 1 });
    expect(bed()).toMatchObject({ source: "provisional", unlock: "bed", price: 120, hours: 1 });
    expect(lux()).toMatchObject({ source: "provisional", unlock: "luxuryBed", price: 280, hours: 1 });
    expect(balance.start.cash).toBeGreaterThanOrEqual(bed().price);
    expect(balance.start.cash - fridge().price).toBeLessThan(bed().price);
    expect(balance.start.cash).toBeLessThan(lux().price);
  });

  it("a loja fica a 1 h do apartamento e a 1 h do Mercado (zonas do mapa)", () => {
    expect(walkHours(newGame(1), place("home"), place("shopping"))).toBe(1);
    expect(walkHours(at(newGame(1), "shopping"), place("shopping"), place("mercado"))).toBe(1);
  });

  it("geladeira: cobra uma vez, liga o bem, emite unlocked; repetir é recusado sem mutação", () => {
    const start = at(newGame(1), "shopping");
    const bought = doIt(start, "shopping", "buy_fridge");
    expect(me(bought.state)).toMatchObject({ cash: 30, fridge: 0, equipment: { fridge: true, bed: false, luxuryBed: false } });
    expect(me(bought.state).hours).toBe(H - 1);
    expect(bought.events[0]).toMatchObject({ type: "ActionDone", player: 0, unlocked: "fridge", deltas: { money: -90 } });
    expect(me(start).equipment.fridge).toBe(false); // entrada intacta

    const rich = patch(bought.state, { cash: 500 });
    const again = doIt(rich, "shopping", "buy_fridge");
    expect(again.state).toBe(rich);
    expect(again.events).toEqual([{ type: "ActionRejected", player: 0, placeId: "shopping", actionId: "buy_fridge", reason: "already_owned" }]);
  });

  it("cama simples não depende da geladeira (combinação independente) e a luxuosa também compra sozinha", () => {
    const state = at(newGame(1), "shopping", { cash: 500 });
    const withBed = doIt(state, "shopping", "buy_bed").state;
    expect(me(withBed).equipment).toEqual({ fridge: false, bed: true, luxuryBed: false });
    expect(me(withBed).cash).toBe(380);
    const withLux = doIt(state, "shopping", "buy_luxury_bed").state;
    expect(me(withLux).equipment).toEqual({ fridge: false, bed: false, luxuryBed: true });
    expect(me(withLux).cash).toBe(220);
  });

  it("saldo ou horas insuficientes, lugar errado e compra no apartamento recusam sem mudar nada", () => {
    const base = newGame(1);
    for (const [state, placeId, actionId, reason] of [
      [at(base, "shopping", { cash: 89 }), "shopping", "buy_fridge", "insufficient_money"],
      [at(base, "shopping", { cash: 119 }), "shopping", "buy_bed", "insufficient_money"],
      [at(base, "shopping", {}, 0), "shopping", "buy_fridge", "insufficient_hours"],
      [at(base, "home"), "shopping", "buy_fridge", "wrong_place"],
      [at(base, "home"), "home", "buy_fridge", "unknown_action"],
      [at(base, "home"), "home", "buy_bed", "unknown_action"],
    ] as const) {
      const result = doIt(state, placeId, actionId);
      expect(result.state).toBe(state);
      expect(result.events).toEqual([{ type: "ActionRejected", player: 0, placeId, actionId, reason }]);
    }
  });

  it("sem geladeira: cesta bloqueada (no_fridge), preparar bloqueado e o Lanchonete segue viável", () => {
    const base = newGame(1);
    const shop = at(base, "mercado");
    for (const id of ["buy_food", "buy_food_small", "buy_food_big"]) {
      const result = doIt(shop, "mercado", id);
      expect(result.state).toBe(shop);
      expect(result.events[0]).toMatchObject({ type: "ActionRejected", player: 0, reason: "no_fridge" });
    }
    expect(doIt(base, "home", "cook").events[0]).toMatchObject({ reason: "no_fridge" });
    const meal = doIt(at(base, "fastfood"), "fastfood", "eat_fast");
    expect(meal.events[0].type).toBe("ActionDone");
    expect(me(meal.state).mealsThisWeek).toBe(1);
  });

  it("com geladeira: a comida do Mercado entra no estoque e preparar usa 1 refeição; vazio recusa sem cobrar", () => {
    let state = doIt(at(newGame(1), "shopping"), "shopping", "buy_fridge").state;
    state = walk(state, "mercado").state;
    state = doIt(state, "mercado", "buy_food").state;
    expect(me(state)).toMatchObject({ cash: 6, fridge: 4 });
    state = walk(state, "home").state;
    state = doIt(state, "home", "cook").state;
    expect(me(state)).toMatchObject({ fridge: 3, mealsThisWeek: 1 });
    const empty = at(state, "home", { fridge: 0 });
    const refused = doIt(empty, "home", "cook");
    expect(refused.state).toBe(empty);
    expect(refused.events[0]).toMatchObject({ reason: "no_stock" });
    expect(doIt(at(state, "mercado", { fridge: 14, cash: 99 }), "mercado", "buy_food").events[0]).toMatchObject({ reason: "fridge_full" });
  });
});

describe("moradia: apartamento, cobertura e mudança (regra mínima, sem aluguel)", () => {
  it("visita inicial: nada de luxo nem de equipamento grátis; descansar e cozinhar na cobertura são recusados", () => {
    const base = at(newGame(1), "cobertura", { cash: 999, ...FRIDGE, fridge: 3 });
    for (const id of ["rest", "cook"]) {
      const result = doIt(base, "cobertura", id);
      expect(result.state).toBe(base);
      expect(result.events[0]).toMatchObject({ reason: "not_resident" });
    }
    expect(me(base).housing.tier).toBe("couch");
    expect(me(walk(base, "home").state).equipment).toEqual(me(base).equipment);
    expect(me(walk(newGame(1), "cobertura").state).equipment).toEqual({ fridge: false, bed: false, luxuryBed: false });
  });

  it("mudar-se custa $360 e 2 h, uma vez, sem dar bens; juntar dinheiro entre semanas permite pagar", () => {
    const poor = at(newGame(1), "cobertura", { cash: 359 });
    expect(doIt(poor, "cobertura", "move_nice").events[0]).toMatchObject({ reason: "insufficient_money" });
    const rich = at(newGame(1), "cobertura", { cash: 400 });
    const moved = doIt(rich, "cobertura", "move_nice");
    expect(me(moved.state)).toMatchObject({ cash: 40, housing: { tier: "nice", rentDueIn: 4 }, equipment: { fridge: false, bed: false, luxuryBed: false } });
    expect(me(moved.state).hours).toBe(H - 2);
    expect(moved.events[0]).toMatchObject({ type: "ActionDone", player: 0, moved: "nice", deltas: { money: -360 } });
    expect(doIt(moved.state, "cobertura", "move_nice").events[0]).toMatchObject({ reason: "already_owned" });
    // o saldo e a moradia sobrevivem à virada da semana
    // (o relógio do aluguel segue: depois de uma virada faltam 3 semanas)
    const next = endWeek(moved.state);
    expect(me(next)).toMatchObject({ cash: 40, housing: { tier: "nice", rentDueIn: 3 } });
  });

  it("depois de se mudar a cobertura funciona e o apartamento deixa de ser a moradia", () => {
    const moved = at(newGame(1), "cobertura", PENT());
    expect(doIt(moved, "cobertura", "rest").events[0].type).toBe("ActionDone");
    const home = at(moved, "home");
    expect(doIt(home, "home", "rest").events[0]).toMatchObject({ reason: "not_resident" });
    expect(doIt(at(moved, "home", FRIDGE), "home", "cook").events[0]).toMatchObject({ reason: "not_resident" });
  });
});

describe("sono em três níveis e bônus de tempo (valores provisórios)", () => {
  const sleep = (state: GameState) => doIt(state, me(state).housing.tier === "nice" ? "cobertura" : "home", "rest");
  const homeWith = (extra: Partial<PlayerState>, hours = H) => at(newGame(1), "home", extra, hours);
  const pentWith = (eq: Partial<Equipment>, hours = H) => at(newGame(1), "cobertura", PENT(eq), hours);

  it("nível do sono: colchão, cama simples e cama luxuosa (esta só vale morando na cobertura)", () => {
    expect(sleepLevel(me(newGame(1)))).toBe("mattress");
    expect(sleepLevel({ ...me(newGame(1)), ...BED } as PlayerState)).toBe("simple");
    expect(sleepLevel({ ...me(newGame(1)), ...own({ luxuryBed: true }) } as PlayerState)).toBe("mattress"); // no apartamento não vale
    expect(sleepLevel({ ...me(newGame(1)), ...own({ bed: true, luxuryBed: true }) } as PlayerState)).toBe("simple");
    expect(sleepLevel({ ...me(newGame(1)), ...PENT({ luxuryBed: true }) } as PlayerState)).toBe("luxury");
    expect(sleepLevel({ ...me(newGame(1)), ...PENT({ bed: true }) } as PlayerState)).toBe("simple");
    expect(sleepLevel({ ...me(newGame(1)), ...PENT() } as PlayerState)).toBe("mattress");
  });

  it("três níveis: descanso fraco e sem bônus, melhor com cama simples, perfeito com cama luxuosa na cobertura", () => {
    const mattress = sleep(homeWith({}));
    expect(me(mattress.state)).toMatchObject({ health: 71, stress: 16, restBonus: null });
    expect(mattress.events[0]).toMatchObject({ hours: 2, sleep: { level: "mattress", charges: 0 } });

    const simple = sleep(homeWith(BED));
    expect(me(simple.state)).toMatchObject({ health: 72, stress: 8, restBonus: { level: "simple", charges: 2 } });
    expect(simple.events[0]).toMatchObject({ hours: 2, deltas: { health: 2, stress: -12 }, sleep: { level: "simple", charges: 2 } });

    const luxury = sleep(pentWith({ luxuryBed: true }));
    expect(me(luxury.state)).toMatchObject({ health: 74, stress: 0, happiness: 62, restBonus: { level: "luxury", charges: 3 } });
  });

  it("cama simples: as próximas 2 ações ou caminhadas de custo > 1 h custam −1 h; depois volta ao normal", () => {
    let state = sleep(homeWith(BED)).state; // H − 2 h, 2 cargas
    const study = at(state, "universidade");
    expect(offerHours(me(study), findOffer("universidade", "study")!)).toBe(2); // exibido = cobrado (3 → 2)
    const walked = walk(state, "universidade"); // zona 0 → 2 custa 2, vira 1
    expect(walked.events[0]).toEqual({ type: "Walked", player: 0, from: "home", to: "universidade", hours: 1, saved: 1 });
    expect(me(walked.state).restBonus).toEqual({ level: "simple", charges: 1 });
    expect(me(walked.state).hours).toBe(H - 3);
    const studied = doIt(walked.state, "universidade", "study");
    expect(studied.events[0]).toMatchObject({ hours: 2, saved: 1 });
    expect(me(studied.state).hours).toBe(H - 5);
    expect(me(studied.state).restBonus).toBeNull();
    const third = doIt(studied.state, "universidade", "study");
    expect(third.events[0]).toMatchObject({ hours: 3 });
    expect(third.events[0]).not.toHaveProperty("saved");
    state = studied.state;
    expect(me(state).hours).toBe(H - 5);
  });

  it("custo mínimo de 1 h: ações e caminhadas de 1 h não recebem desconto nem gastam carga", () => {
    const state = sleep(homeWith(BED)).state;
    const toShop = walk(state, "shopping"); // zona 0 → 0 = 1 h
    expect(toShop.events[0]).toEqual({ type: "Walked", player: 0, from: "home", to: "shopping", hours: 1 });
    expect(me(toShop.state).restBonus).toEqual({ level: "simple", charges: 2 });
    const meal = doIt(at(state, "fastfood", { cash: 50 }), "fastfood", "eat_fast"); // 1 h
    expect(meal.events[0]).toMatchObject({ hours: 1 });
    expect(me(meal.state).restBonus).toEqual({ level: "simple", charges: 2 });
    // um custo de 2 h (treinar) cai para 1 h, nunca para 0
    const twoH = at(state, "academia", { cash: 500 });
    const train = doIt(twoH, "academia", "train");
    expect(train.events[0]).toMatchObject({ hours: 1, saved: 1 });
    expect(me(train.state).hours).toBe(me(state).hours - 1);
  });

  it("descansar não usa nem recebe o bônus, renova sem acumular e o saldo não sobe com o descanso", () => {
    let state = sleep(homeWith(BED)).state;
    expect(me(state).restBonus?.charges).toBe(2);
    const again = sleep(state);
    expect(again.events[0]).toMatchObject({ hours: 2 });
    expect(again.events[0]).not.toHaveProperty("saved");
    expect(me(again.state).restBonus).toEqual({ level: "simple", charges: 2 }); // não 4
    // gasta uma carga e dorme de novo: volta a 2, não a 3
    state = walk(state, "universidade").state;
    expect(me(state).restBonus?.charges).toBe(1);
    state = sleep(at(state, "home")).state;
    expect(me(state).restBonus?.charges).toBe(2);
    expect(me(state).hours).toBe(H - 2 - 1 - 2);
  });

  it("cama luxuosa na cobertura: −1 h nas próximas 3 e a caminhada anima mais rápido (fast) só quando o desconto vale", () => {
    let state = sleep(pentWith({ luxuryBed: true })).state;
    expect(me(state).restBonus).toEqual({ level: "luxury", charges: 3 });
    const first = walk(state, "universidade"); // cobertura zona 0 → 2 = 2 → 1
    expect(first.events[0]).toEqual({ type: "Walked", player: 0, from: "cobertura", to: "universidade", hours: 1, saved: 1, fast: true });
    state = first.state;
    state = doIt(state, "universidade", "study").state; // 3 → 2
    state = doIt(state, "universidade", "study").state; // 3 → 2
    expect(me(state).restBonus).toBeNull();
    const none = walk(at(state, "home", {}, 20), "universidade");
    expect(none.events[0]).toEqual({ type: "Walked", player: 0, from: "home", to: "universidade", hours: 2 });
    // cama simples dá o desconto mas sem animação rápida
    const simple = walk(sleep(homeWith(BED)).state, "universidade");
    expect(simple.events[0]).toMatchObject({ saved: 1 });
    expect(simple.events[0]).not.toHaveProperty("fast");
  });

  it("recusas e ações inválidas não gastam carga nem horas", () => {
    const state = sleep(homeWith(BED)).state;
    const poor = at(state, "universidade", { cash: 5 });
    const noMoney = doIt(poor, "universidade", "study");
    expect(noMoney.state).toBe(poor);
    expect(me(noMoney.state).restBonus?.charges).toBe(2);
    const wrong = doIt(state, "universidade", "study");
    expect(wrong.state).toBe(state);
    expect(walk(state, "home").state).toBe(state); // mesmo lugar
    expect(walk(state, "nao_existe").state).toBe(state);
    const low = at(state, "universidade", {}, 1);
    expect(doIt(low, "universidade", "study").state).toBe(low); // custa 2 h com o bônus, resta 1
    expect(me(low).restBonus?.charges).toBe(2);
  });

  it("o custo exibido (offerHours, walkHours) é o cobrado e conta nas recusas por horas", () => {
    const state = at(sleep(homeWith(BED)).state, "universidade", {}, 2);
    expect(offerBlocker(me(state), findOffer("universidade", "study")!)).toBeNull(); // 3 h → 2 h com bônus
    expect(me(stepRaw(state, { type: "DoAction", placeId: "universidade", actionId: "study" }).state).hours).toBe(0);
    const noBonus = patch(state, { restBonus: null });
    expect(offerBlocker(me(noBonus), findOffer("universidade", "study")!)).toBe("insufficient_hours");
    const from = at(state, "home", {}, 1);
    expect(walkHours(from, place("home"), place("mercado"))).toBe(1);
    expect(me(stepRaw(from, { type: "Walk", to: "mercado" }).state).hours).toBe(0);
  });

  it("o bônus termina ao trocar a semana, e bens e moradia continuam", () => {
    const state = sleep(pentWith({ bed: true, luxuryBed: true, fridge: true })).state;
    expect(me(state).restBonus).not.toBeNull();
    const next = endWeek(state);
    expect(me(next).restBonus).toBeNull();
    expect(me(next)).toMatchObject({ housing: { tier: "nice", rentDueIn: 3 }, equipment: { fridge: true, bed: true, luxuryBed: true } });
    expect(walk(at(next, "cobertura"), "universidade").events[0]).toEqual({ type: "Walked", player: 0, from: "cobertura", to: "universidade", hours: 2 });
  });

  it("o trabalho encurta no tempo mas o pagamento continua o do turno completo", () => {
    // Atendente: turno de 4 h a $9/h = $36; com o sono o turno custa 3 h, mas paga os mesmos $36 (renda sobre as horas-base).
    const state = at(sleep(homeWith({ ...BED, job: { jobId: "atendente", xp: 0, promoted: false } })).state, "fastfood");
    const shift = doIt(state, "fastfood", "work_shift");
    expect(shift.events[0]).toMatchObject({ hours: 3, saved: 1, deltas: { money: 36 } });
  });
});

describe("renda do emprego (antes um turno temporário) e caminho completo até a cobertura", () => {
  const atendente = { jobId: "atendente", xp: 0, promoted: false };

  it("o turno temporário saiu: o turno de atendente é o emprego (4 h × $9, +3 de estresse)", () => {
    expect(offers.some((offer) => offer.actionId === "work_shift" && offer.job === undefined)).toBe(false);
    expect(findOffer("fastfood", "work_shift")).toMatchObject({ hours: 4, kind: "work", job: "atendente", source: "provisional" });
    const result = doIt(at(newGame(1), "fastfood", { job: atendente }), "fastfood", "work_shift");
    expect(me(result.state).hours).toBe(H - 4);
    expect(me(result.state)).toMatchObject({ cash: 156, stress: 23 });
    expect(result.events[0]).toMatchObject({ deltas: { money: 36, stress: 3 } });
    expect(doIt(at(newGame(1), "fastfood", { job: atendente }, 3), "fastfood", "work_shift").events[0]).toMatchObject({ reason: "insufficient_hours" });
    expect(doIt(at(newGame(1), "home"), "home", "work_shift").events[0]).toMatchObject({ reason: "unknown_action" });
    // sem emprego não há turno (a vaga se pede na Agência)
    expect(doIt(at(newGame(1), "fastfood"), "fastfood", "work_shift").events[0]).toMatchObject({ reason: "no_job" });
  });

  it("a Loja de móveis (shopping) continua loja: não ativa a vaga de vendedor", () => {
    expect(offersAt("shopping").every((offer) => offer.unlock !== undefined || offer.pet !== undefined)).toBe(true);
    expect(offers.some((offer) => offer.job === "vendedor")).toBe(false);
  });

  it("juntando saldo entre semanas dá para comprar tudo e morar na cobertura com cama luxuosa", () => {
    let state = newGame(1);
    const run = (type: "Walk" | "DoAction", a: string, b?: string, params?: { jobId: string }) => {
      state = step(state, type === "Walk" ? { type, to: a } : { type, placeId: a, actionId: b!, ...(params ? { params } : {}) }).state;
    };
    run("Walk", "agencia");
    run("DoAction", "agencia", "apply_job", { jobId: "atendente" });
    expect(me(state).job?.jobId).toBe("atendente");
    run("Walk", "shopping");
    run("DoAction", "shopping", "buy_fridge");
    run("Walk", "fastfood");
    let weeks = 0;
    while (me(state).cash < 280 + 360) {
      for (let i = 0; i < 4; i++) run("DoAction", "fastfood", "work_shift");
      state = endWeek(state);
      run("Walk", "fastfood");
      weeks++;
      expect(weeks).toBeLessThan(12);
    }
    run("Walk", "shopping");
    run("DoAction", "shopping", "buy_luxury_bed");
    run("Walk", "cobertura");
    expect(doIt(state, "cobertura", "rest").events[0]).toMatchObject({ reason: "not_resident" });
    run("DoAction", "cobertura", "move_nice");
    expect(me(state)).toMatchObject({ housing: { tier: "nice", rentDueIn: expect.any(Number) }, equipment: { fridge: true, bed: false, luxuryBed: true } });
    expect(sleepLevel(me(state))).toBe("luxury");
  });

  it("mantém ao virar a semana, é serializável (JSON) e zera em novo jogo", () => {
    let state = at(newGame(1), "home", PENT({ fridge: true, bed: true, luxuryBed: true }));
    state = endWeek(state);
    expect(me(state).equipment).toEqual({ fridge: true, bed: true, luxuryBed: true });
    const copy = JSON.parse(JSON.stringify(state)) as GameState;
    expect(copy).toEqual(state);
    expect(me(endWeek(copy)).equipment).toEqual({ fridge: true, bed: true, luxuryBed: true });
    expect(me(newGame(1))).toMatchObject({ equipment: { fridge: false, bed: false, luxuryBed: false }, housing: { tier: "couch" } });
  });
});
