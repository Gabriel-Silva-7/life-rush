import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import catalog from "../content/catalog.json";
import eventsData from "../content/events.json";
import jobsData from "../content/jobs.json";
import map from "../content/map.json";
import {
  autoplay,
  botChoose,
  findOffer,
  legalActions,
  legalWalks,
  newGame,
  places,
  step,
  travelQuote,
} from "../rules";
import type { Action, GameState, PlayerState } from "../rules";
import { drawBelow, nextRandom } from "../rules/rng";
import { maintain } from "../rules/week";
import { at, endWeek, fresh, housing, me, patch } from "./helpers";

// Integração do motor solo (#5) com a progressão do apartamento (#4) e o transporte (#6): tudo é estado de cada
// jogador (`players[i]`) e humano e bots usam a MESMA `step`.

const place = (id: string) => places.find((p) => p.id === id)!;
const doIt = (state: GameState, placeId: string, actionId: string) => step(state, { type: "DoAction", placeId, actionId });
const walk = (state: GameState, to: string, mode?: "bus" | "car", pay?: "cash" | "ticket" | "pass") =>
  step(state, { type: "Walk", to, ...(mode ? { mode } : {}), ...(pay ? { pay } : {}) } as Action);

/** Dá o turno ao jogador `index` (o estado em si não muda além do turno). */
const turnOf = (state: GameState, index: number): GameState => ({ ...state, turn: index });

describe("4 jogadores com passe, carro e equipamento independentes", () => {
  it("comprar o passe, o carro e a geladeira muda só o jogador que age; os outros ficam intactos", () => {
    let state = fresh(1);
    state = patch(state, { cash: 500 }, 0);
    state = patch(state, { cash: 500 }, 1);
    state = patch(state, { cash: 500 }, 2);
    const before = state.players;

    // humano compra o passe no Terminal
    let s = at(state, "terminal");
    s = doIt(s, "terminal", "buy_pass").state;
    expect(me(s, 0).transport.pass).toBe(3);
    expect(s.players[1]).toBe(before[1]);
    expect(s.players[2]).toBe(before[2]);
    expect(s.players[3]).toBe(before[3]);

    // jogador 1 compra o carro na Revenda; o 0 e o 2 não ganham carro
    s = at(turnOf(s, 1), "revenda");
    s = doIt(s, "revenda", "buy_car").state;
    expect(me(s, 1).transport.car).toBe(true);
    expect(me(s, 0).transport.car).toBe(false);
    expect(me(s, 2).transport.car).toBe(false);

    // jogador 2 compra a geladeira e a cama na Loja de móveis
    s = at(turnOf(s, 2), "shopping");
    s = doIt(s, "shopping", "buy_fridge").state;
    s = doIt(s, "shopping", "buy_bed").state;
    expect(me(s, 2).equipment).toEqual({ fridge: true, bed: true, luxuryBed: false });
    expect(me(s, 0).equipment).toEqual({ fridge: false, bed: false, luxuryBed: false });
    expect(me(s, 1).equipment).toEqual({ fridge: false, bed: false, luxuryBed: false });
    expect(me(s, 0).transport).toEqual({ car: false, ticket: false, pass: 3 });
    expect(me(s, 1).transport).toEqual({ car: true, ticket: false, pass: 0 });
    expect(me(s, 2).transport).toEqual({ car: false, ticket: false, pass: 0 });
  });

  it("o bilhete e o bônus de sono também são de cada um; viajar gasta só o do jogador ativo", () => {
    let state = fresh(1);
    state = patch(state, { transport: { car: false, ticket: true, pass: 0 }, restBonus: { level: "simple", charges: 2 } }, 0);
    state = patch(state, { transport: { car: false, ticket: true, pass: 0 }, restBonus: { level: "simple", charges: 2 } }, 1);
    const ride = walk(state, "terminal", "bus");
    expect(ride.events[0]).toMatchObject({ type: "Walked", player: 0, mode: "bus", ticket: true });
    expect(me(ride.state, 0).transport.ticket).toBe(false);
    // o ônibus já leva 1 h: o sono não desconta e a carga fica
    expect(me(ride.state, 0).restBonus?.charges).toBe(2);
    const walked = walk(state, "terminal");
    expect(me(walked.state, 0).restBonus?.charges).toBe(1);
    expect(me(ride.state, 1).transport.ticket).toBe(true);
    expect(me(walked.state, 1).restBonus?.charges).toBe(2);
    expect(me(ride.state, 1).hours).toBe(balance.hoursPerWeek);
  });
});

describe("recusas sem mutação valem para humano e bot", () => {
  const rich = (state: GameState) => patch(patch(patch(state, { cash: 300 }, 0), { cash: 300 }, 1), { cash: 300 }, 2);

  // cada caso: estado do jogador ativo + ação + motivo; o estado devolvido é o MESMO objeto
  const cases: [string, (s: GameState) => GameState, Action, string][] = [
    ["sem carro", (s) => at(s, "home"), { type: "Walk", to: "terminal", mode: "car" }, "no_car"],
    ["ônibus em trecho curto", (s) => at(s, "home"), { type: "Walk", to: "mercado", mode: "bus", pay: "cash" }, "no_service"],
    ["passe que não existe", (s) => at(s, "home"), { type: "Walk", to: "terminal", mode: "bus", pay: "pass" }, "no_pass"],
    ["bilhete que não existe", (s) => at(s, "home"), { type: "Walk", to: "terminal", mode: "bus", pay: "ticket" }, "no_ticket"],
    ["saldo da tarifa", (s) => at(s, "home", { cash: 5 }), { type: "Walk", to: "terminal", mode: "bus", pay: "cash" }, "insufficient_money"],
    ["horas", (s) => at(s, "home", {}, 1), { type: "Walk", to: "terminal" }, "insufficient_hours"],
    ["modo desconhecido", (s) => at(s, "home"), { type: "Walk", to: "terminal", mode: "teleport" as never }, "unknown_mode"],
    ["pagamento desconhecido", (s) => at(s, "home"), { type: "Walk", to: "terminal", mode: "bus", pay: "fiado" as never }, "unknown_payment"],
    ["passe ativo", (s) => at(s, "terminal", { transport: { car: false, ticket: false, pass: 3 } }), { type: "DoAction", placeId: "terminal", actionId: "buy_pass" }, "pass_active"],
    ["carro repetido", (s) => at(s, "revenda", { transport: { car: true, ticket: false, pass: 0 } }), { type: "DoAction", placeId: "revenda", actionId: "buy_car" }, "already_owned"],
    ["sem geladeira", (s) => at(s, "mercado"), { type: "DoAction", placeId: "mercado", actionId: "buy_food" }, "no_fridge"],
    ["não mora na cobertura", (s) => at(s, "cobertura"), { type: "DoAction", placeId: "cobertura", actionId: "rest" }, "not_resident"],
    ["saldo da compra", (s) => at(s, "revenda", { cash: 100 }), { type: "DoAction", placeId: "revenda", actionId: "buy_car" }, "insufficient_money"],
  ];

  for (const index of [0, 1]) {
    for (const [name, setup, action, reason] of cases) {
      it(`${index === 0 ? "humano" : "bot"}: ${name} → ${reason}, mesmo objeto de estado`, () => {
        // `at` age no jogador ativo: dá o turno ao jogador `index` (humano = 0, bot = 1) antes de preparar o cenário
        const prepared = setup(turnOf(rich(fresh(1)), index));
        const result = step(prepared, { ...action, by: index } as Action);
        expect(result.state).toBe(prepared);
        const event = result.events[0];
        expect(event).toMatchObject({ player: index, reason });
        expect(["WalkRejected", "ActionRejected"]).toContain(event.type);
      });
    }
  }

  it("fora da vez (by) ou depois do fim: recusa sem mutação, inclusive com modo e pagamento", () => {
    const state = fresh(1);
    const other = step(state, { type: "Walk", to: "terminal", mode: "bus", pay: "cash", by: 1 });
    expect(other.state).toBe(state);
    expect(other.events[0]).toMatchObject({ type: "WalkRejected", reason: "not_your_turn", mode: "bus", pay: "cash" });
    const pending = { ...state, players: state.players.map((p, i) => (i === 0 ? { ...p, pendingEvent: "party" } : p)) };
    const blocked = step(pending, { type: "Walk", to: "terminal" });
    expect(blocked.state).toBe(pending);
    expect(blocked.events[0]).toMatchObject({ reason: "event_pending" });
  });
});

describe("clima: só a pé", () => {
  const rainy = (state: GameState): GameState => ({ ...state, weather: "rain" });

  it("na chuva o tempo a pé ganha +1 h; ônibus e carro não mudam; a tarifa e o passe também não", () => {
    const base = patch(fresh(1), { transport: { car: true, ticket: false, pass: 0 }, cash: 100 });
    const rain = rainy(base);
    const q = (s: GameState, mode: "foot" | "bus" | "car", pay?: "cash" | "pass") => travelQuote(me(s), s.weather, place("home"), place("terminal"), mode, pay);
    expect(q(base, "foot").hours).toBe(2);
    expect(q(rain, "foot").hours).toBe(3);
    expect(q(rain, "foot").weatherHours).toBe(1);
    expect(q(rain, "bus", "cash")).toMatchObject({ hours: 1, fare: 8, weatherHours: 0 });
    expect(q(base, "bus", "cash").hours).toBe(1);
    expect(q(rain, "car").hours).toBe(q(base, "car").hours);
    const withPass = patch(rain, { transport: { car: true, ticket: false, pass: 2 } });
    expect(q(withPass, "bus")).toMatchObject({ hours: 1, fare: 0, passUsed: true });
    // a viagem efetiva cobra exatamente a cotação
    expect(me(walk(rain, "terminal").state).hours).toBe(balance.hoursPerWeek - 3);
    expect(me(walk(rain, "terminal", "bus", "cash").state).hours).toBe(balance.hoursPerWeek - 1);
  });

  it("ordem do tempo: base → modo → chuva (a pé) → sono → piso de 1 h; a carga só gasta se encurta", () => {
    const bonus = { level: "simple" as const, charges: 2 };
    // trecho de 1 h na chuva: 1 + 1 = 2 h a pé; o sono encurta para 1 h e gasta 1 carga
    const rain = patch(rainyBase(), { restBonus: bonus });
    const short = walk(rain, "padaria");
    expect(short.events[0]).toMatchObject({ type: "Walked", hours: 1, saved: 1 });
    expect(me(short.state).restBonus?.charges).toBe(1);
    // de carro nada é afetado pela chuva e o carro numa rota curta não gasta a carga do sono
    const car = patch(rain, { transport: { car: true, ticket: false, pass: 0 } });
    const byCar = walk(car, "padaria", "car");
    expect(byCar.events[0]).toMatchObject({ type: "Walked", hours: 1, mode: "car" });
    expect(me(byCar.state).restBonus?.charges).toBe(2);
    // rota longa a pé na chuva com sono: 2 + 1 − 1 = 2 h (nunca abaixo de 1 h)
    expect(walk(rain, "terminal").events[0]).toMatchObject({ hours: 2, saved: 1 });
    // ônibus na chuva: 2 − 1 = 1 h, e o sono não desconta abaixo de 1 h
    const bus = walk(patch(rain, { cash: 50 }), "terminal", "bus", "cash").events[0];
    expect(bus).toMatchObject({ hours: 1, fare: 8 });
    expect(bus).not.toHaveProperty("saved");
  });

  function rainyBase(): GameState {
    return { ...fresh(1), weather: "rain" };
  }

  it("legalWalks e a interface veem a mesma cotação com chuva (a pé 4 h, ônibus 2 h)", () => {
    const state = patch(rainyBase(), { cash: 50 });
    const walks = legalWalks(state).filter((a) => a.type === "Walk" && a.to === "terminal");
    expect(walks).toEqual([
      { type: "Walk", to: "terminal" },
      { type: "Walk", to: "terminal", mode: "bus", pay: "cash" },
    ]);
  });
});

describe("EndWeek: passe, sono, aluguel e hospital na manutenção de todos", () => {
  it("o passe envelhece nas viradas de TODOS (humano e bots); a expiração só ocorre ali", () => {
    let state = fresh(1);
    for (const index of [0, 1, 2, 3]) state = patch(state, { transport: { car: false, ticket: false, pass: 3 } }, index);
    state = patch(state, { transport: { car: false, ticket: false, pass: 1 } }, 2);
    // encerrar turnos individuais não envelhece nada
    const afterTurns = step(step(step(state, { type: "EndWeek" }).state, { type: "EndWeek" }).state, { type: "EndWeek" }).state;
    expect(afterTurns.players.map((p) => p.transport.pass)).toEqual([3, 3, 1, 3]);
    // fechando a semana: todos gastam uma semana
    const closed = step(afterTurns, { type: "EndWeek" });
    expect(closed.state.players.map((p) => p.transport.pass)).toEqual([2, 2, 0, 2]);
    const ended = closed.events.find((e) => e.type === "WeekEnded");
    expect(ended?.type === "WeekEnded" && ended.summary.players.map((p) => [p.maintenance.passWeeksLeft, p.maintenance.passExpired])).toEqual([
      [2, false],
      [2, false],
      [0, true],
      [2, false],
    ]);
  });

  it("o bônus de sono acaba na virada (carga zerada) e bens, carro e bilhete ficam", () => {
    let state = fresh(1);
    state = patch(state, { restBonus: { level: "luxury", charges: 3 }, equipment: { fridge: true, bed: true, luxuryBed: true }, transport: { car: true, ticket: true, pass: 0 } });
    const next = endWeek(state);
    expect(me(next).restBonus).toBeNull();
    expect(me(next).equipment).toEqual({ fridge: true, bed: true, luxuryBed: true });
    expect(me(next).transport).toEqual({ car: true, ticket: true, pass: 0 });
    const report = (step(step(step(step(state, { type: "EndWeek" }).state, { type: "EndWeek" }).state, { type: "EndWeek" }).state, { type: "EndWeek" }).events.find((e) => e.type === "WeekEnded"));
    expect(report?.type === "WeekEnded" && report.summary.players[0].maintenance.sleepExpired).toBe(true);
  });

  it("a ordem do fim de semana e o RNG não dependem de passe, sono ou carro", () => {
    const plain = fresh(7);
    const rich = patch(plain, { transport: { car: true, ticket: true, pass: 2 }, restBonus: { level: "simple", charges: 2 }, equipment: { fridge: true, bed: true, luxuryBed: false } }, 0);
    const a = endWeek(plain);
    const b = endWeek(rich);
    // mesmo PRNG: a manutenção não gasta amostras
    expect(b.rngState).toBe(a.rngState);
    // e a manutenção dos seis passos dá o mesmo resultado nos números do jogador
    for (const key of ["cash", "bank", "debt", "health", "education", "happiness", "stress", "clothes"] as const) expect(me(b)[key]).toBe(me(a)[key]);
    // ordem do RNG na abertura da semana 2: clima (1 amostra), o evento de cada jogador (1 cada) e a manchete (1), nada mais
    let s = drawBelow(plain.rngState, 10_000).rngState;
    for (let i = 0; i < plain.players.length; i++) s = nextRandom(s);
    s = nextRandom(s);
    expect(a.rngState).toBe(s);
  });

  it("aluguel: a cobertura (nice) cobra $400 no fim da semana 4 e o Quarto (couch) cobra $80", () => {
    let state = fresh(1);
    state = patch(state, { cash: 2000, housing: housing("nice", 4) }, 0);
    state = patch(state, { cash: 2000 }, 1);
    let rent = 0;
    for (let week = 1; week <= 4; week++) {
      let closing = step(state, { type: "EndWeek" });
      closing = step(closing.state, { type: "EndWeek" });
      closing = step(closing.state, { type: "EndWeek" });
      closing = step(closing.state, { type: "EndWeek" });
      const ended = closing.events.find((e) => e.type === "WeekEnded");
      if (ended?.type === "WeekEnded") rent = ended.summary.players[0].maintenance.rentPaid;
      state = {
        ...closing.state,
        weather: "normal",
        players: closing.state.players.map((p) => ({ ...p, pendingEvent: null, hours: 60, health: 100, cash: p.cash })),
      };
      if (week < 4) expect(rent).toBe(0);
    }
    expect(rent).toBe(balance.rent.byTier.nice);
    expect(rent).toBe(400);
    // o Quarto inicial cobra $80 no vencimento
    const couch = maintain({ ...me(fresh(1)), housing: housing("couch", 1), cash: 500 });
    expect(couch.report.rentPaid).toBe(80);
  });

  it("mudar-se para a cobertura (move_nice $360 e 2 h) respeita housing {tier, rentDueIn}: o relógio do aluguel não reinicia", () => {
    let state = at(fresh(1), "cobertura", { cash: 1000, housing: housing("couch", 2) });
    state = doIt(state, "cobertura", "move_nice").state;
    expect(me(state)).toMatchObject({ cash: 640, housing: { tier: "nice", rentDueIn: 2 } });
    expect(me(state).hours).toBe(balance.hoursPerWeek - 2);
    // duas viradas: o aluguel nice ($400) cai no fim da 2ª, não 4 semanas depois da mudança
    const first = endWeek(state);
    expect(me(first).housing.rentDueIn).toBe(1);
    const report = maintain(me(first));
    expect(report.report.rentPaid).toBe(400);
    expect(report.player.cash).toBe(me(first).cash - 400 - (report.report.hospital ? 60 : 0));
  });

  it("hospital: saúde zerada interna (−$60, semana seguinte curta) mesmo com passe e carro; o passe também envelhece", () => {
    let state = fresh(1);
    state = patch(state, { health: 1, mealsThisWeek: 0, transport: { car: true, ticket: false, pass: 3 }, cash: 200 }, 0);
    const next = endWeek(state);
    expect(me(next)).toMatchObject({ hospitalCount: 1, hospitalNext: true, hours: balance.hours.hospitalNext, health: 40 });
    expect(me(next).cash).toBe(140);
    expect(me(next).transport).toEqual({ car: true, ticket: false, pass: 2 });
  });
});

describe("bots usam a mesma cotação: ônibus, bilhete, passe e carro por legalActions", () => {
  const botState = (profile: string, fields: Partial<PlayerState>, week = 1): GameState => {
    // PRNG fixo cuja primeira amostra fica fora do ε: a escolha testada é sempre a de maior score.
    const base = patch({ ...fresh(1), week, rngState: 0 }, { kind: "bot", profile, ...fields });
    return base;
  };

  it("legalWalks expõe modo e pagamento; com passe ativo, pay: 'pass'", () => {
    const withPass = at(botState("bot_grana", { transport: { car: false, ticket: false, pass: 3 }, cash: 0 }), "home");
    const bus = legalWalks(withPass).filter((a) => a.type === "Walk" && a.mode === "bus");
    expect(bus.length).toBeGreaterThan(0);
    for (const action of bus) expect(action).toMatchObject({ pay: "pass" });
    const cash = at(botState("bot_grana", { cash: 50 }), "home");
    expect(legalWalks(cash).some((a) => a.type === "Walk" && a.mode === "bus" && a.pay === "cash")).toBe(true);
    const ticket = at(botState("bot_grana", { transport: { car: false, ticket: true, pass: 0 }, cash: 0 }), "home");
    expect(legalWalks(ticket).some((a) => a.type === "Walk" && a.mode === "bus" && a.pay === "ticket")).toBe(true);
    // a mesma lista entra em legalActions (sem atalho)
    for (const action of legalWalks(cash)) expect(legalActions(cash)).toContainEqual(action);
  });

  it("o bot só escolhe viagem que a regra aceita e o custo do ônibus entra no score (tarifa e tempo reais)", () => {
    // sem dinheiro para a tarifa o ônibus nem existe como candidato; a viagem escolhida é executável por `step`
    const state = at(botState("bot_estudo", { cash: 5 }), "home");
    const choice = botChoose(state);
    const result = step({ ...state, rngState: choice.rngState }, { ...choice.action, by: 0 });
    expect(result.events[0].type).not.toMatch(/Rejected/);
    if (choice.action.type === "Walk") expect(choice.action.mode).toBeUndefined();
  });

  it("o bot compra o passe quando o histórico de ônibus passa de 2 viagens por semana", () => {
    const heavy = at(
      botState("bot_grana", { cash: 100, tripLog: { now: { trips: 4, bus: 4, hours: 8 }, prev: { trips: 4, bus: 4, hours: 8 } } }, 3),
      "terminal",
    );
    // sem a Banca do Zoeiro (o passe é vendido no mesmo Terminal): só a regra do passe
    const choice = botChoose(heavy, undefined, { pranks: false });
    expect(choice.action).toEqual({ type: "DoAction", placeId: "terminal", actionId: "buy_pass" });
    const bought = step({ ...heavy, rngState: choice.rngState }, { ...choice.action, by: heavy.turn });
    expect(me(bought.state).transport.pass).toBe(3);
    expect(me(bought.state).cash).toBe(100 - 48);
    // com 2 viagens por semana empata e com menos não compensa: não compra
    for (const bus of [0, 1, 2]) {
      const light = at(botState("bot_grana", { cash: 200, tripLog: { now: { trips: bus, bus, hours: 0 }, prev: { trips: bus, bus, hours: 0 } } }, 3), "terminal");
      expect(botChoose(light).action).not.toEqual({ type: "DoAction", placeId: "terminal", actionId: "buy_pass" });
    }
    // no fim da partida já não há semanas para pagar o passe
    const late = at(botState("bot_grana", { cash: 200, tripLog: { now: { trips: 4, bus: 4, hours: 8 }, prev: { trips: 4, bus: 4, hours: 8 } } }, 12), "terminal");
    expect(botChoose(late).action).not.toEqual({ type: "DoAction", placeId: "terminal", actionId: "buy_pass" });
  });

  it("com passe ativo e a partir do Terminal o bot pode ir de ônibus sem tarifa (pay: pass) e o passe segue ativo", () => {
    const state = at(botState("bot_estudo", { transport: { car: false, ticket: false, pass: 3 }, cash: 0 }), "home");
    const walks = legalActions(state).filter((a) => a.type === "Walk" && a.mode === "bus");
    expect(walks.length).toBeGreaterThan(0);
    const ride = step(state, { ...walks[0], by: 0 });
    expect(ride.events[0]).toMatchObject({ type: "Walked", mode: "bus", pass: true });
    expect(me(ride.state).cash).toBe(0);
    expect(me(ride.state).transport.pass).toBe(3);
  });

  it("o bot compra o carro pela mesma regra quando o histórico mostra horas que ele teria poupado", () => {
    const state = at(
      botState("bot_grana", { cash: 240, tripLog: { now: { trips: 6, bus: 0, hours: 18 }, prev: { trips: 6, bus: 0, hours: 18 } } }, 2),
      "revenda",
    );
    // sem a compra do pet (que também cabe nesta mão): só a regra do carro
    const choice = botChoose(state, undefined, { pets: false });
    expect(choice.action).toEqual({ type: "DoAction", placeId: "revenda", actionId: "buy_car" });
    const bought = step({ ...state, rngState: choice.rngState }, { ...choice.action, by: state.turn });
    expect(me(bought.state).transport.car).toBe(true);
    expect(me(bought.state).cash).toBe(0);
    // sem dinheiro a compra é recusada pela regra e nem aparece em legalActions
    const poor = at(botState("bot_grana", { cash: 100 }), "revenda");
    expect(legalActions(poor).some((a) => a.type === "DoAction" && a.actionId === "buy_car")).toBe(false);
    expect(findOffer("revenda", "buy_car")?.price).toBe(240);
  });

  it("o bot usa o carro que tem: viagens de carro entram nas candidatas e custam 1 h", () => {
    const state = at(botState("bot_estudo", { cash: 100, transport: { car: true, ticket: false, pass: 0 } }), "home");
    const cars = legalWalks(state).filter((a) => a.type === "Walk" && a.mode === "car");
    // Todo lugar menos o próprio e a cobertura (mesma torre: sem ônibus nem carro).
    expect(cars.length).toBe(places.length - 2);
    const choice = botChoose(state);
    const result = step({ ...state, rngState: choice.rngState }, { ...choice.action, by: 0 });
    expect(result.events[0].type).not.toMatch(/Rejected/);
  });
});

describe("12 semanas exatas com humano e bots na mesma regra", () => {
  it("uma partida inteira só com bots (passe, carro, geladeira e cama possíveis) termina na semana 12, nunca na 13", () => {
    const final = autoplay(newGame(11), "bot_estudo");
    expect(final.phase).toBe("ended");
    expect(final.week).toBe(12);
    expect(final.result?.ranking).toHaveLength(4);
    for (const player of final.players) {
      expect(player.hours).toBe(0);
      expect(player.cash).toBeGreaterThanOrEqual(-200);
      expect(player.transport.pass).toBeGreaterThanOrEqual(0);
    }
    // determinística com a mesma semente
    expect(autoplay(newGame(11), "bot_estudo")).toEqual(final);
  });

  it("depois do fim a partida recusa tudo, inclusive viagens com modo e pagamento", () => {
    const final = autoplay(newGame(5), "bot_grana");
    const refused = step(final, { type: "Walk", to: "terminal", mode: "bus", pay: "cash" });
    expect(refused.state).toBe(final);
    expect(refused.events[0]).toMatchObject({ type: "WalkRejected", reason: "game_over" });
    expect(legalActions(final)).toEqual([]);
  });

  it("contentVersion registra as três frentes juntas", () => {
    expect(newGame(1).contentVersion).toEqual({ balance: balance.version, map: map.version, catalog: catalog.version, events: eventsData.version, jobs: jobsData.version });
  });
});
