import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import eventsData from "../content/events.json";
import {
  accrueInterest, bankBlocker, borrowsOnlyForRent, bankHours, bankMax, bankMove, bankPlaceId, botChoose, cashShareLoss, charge, debtCap, eventDefs, eventWeight, findOffer, interestOn, legalActions,
  legalBankActions, moneyOf, rentOf, offerBlocker, optionBlocker, places, rankPlayers, scoreOf, step, stepBot, viewFor,
} from "../rules";
import type { Action, BankOp, GameState } from "../rules";
import { drawEvent } from "../rules/events";
import { drawBelow } from "../rules/rng";
import { beginWeek, maintain } from "../rules/week";
import { at, fresh, housing, me, patch } from "./helpers";

// Dinheiro em mão, banco e dívida: operações, juros, teto, assalto, pontuação e a cobrança da virada.

const bank = (state: GameState, op: BankOp, amount: number) => step(state, { type: "Bank", op, amount });
const atBank = (fields: Parameters<typeof patch>[1] = {}, hours = 60) => at(fresh(1), bankPlaceId, fields, hours);

describe("o banco é um lugar do mapa", () => {
  it("existe como lugar das regras, numa casinha do mapa, com as horas da visita", () => {
    expect(places.find((place) => place.id === bankPlaceId)).toMatchObject({ id: "banco", label: "Banco" });
    expect(balance.bank.visitHours).toBe(1);
    expect(debtCap).toBe(200);
    expect(balance.limits.debt.max).toBe(debtCap);
  });

  it("só se opera dentro do banco", () => {
    const elsewhere = at(fresh(1), "home", { cash: 50 });
    const result = bank(elsewhere, "deposit", 10);
    expect(result.state).toBe(elsewhere);
    expect(result.events).toEqual([{ type: "BankRejected", player: 0, op: "deposit", amount: 10, reason: "wrong_place" }]);
  });
});

describe("depositar e sacar", () => {
  it("depositar move da mão para o banco, qualquer valor, 1 h, sem taxa", () => {
    const state = atBank({ cash: 120 });
    const done = bank(state, "deposit", 37);
    expect(me(done.state)).toMatchObject({ cash: 83, bank: 37, debt: 0, hours: 59 });
    expect(done.events).toEqual([{ type: "BankDone", player: 0, op: "deposit", amount: 37, hours: 1, cash: 83, bank: 37, debt: 0 }]);
    // o dinheiro total não mudou: não há taxa
    expect(moneyOf(me(done.state))).toBe(120);
    // segunda operação na mesma visita: grátis
    expect(me(bank(done.state, "deposit", 83).state)).toMatchObject({ cash: 0, bank: 120, hours: 59 });
  });

  it("sacar traz do banco para a mão, qualquer valor, 1 h, sem taxa", () => {
    const state = atBank({ cash: 5, bank: 200 });
    const done = bank(state, "withdraw", 150);
    expect(me(done.state)).toMatchObject({ cash: 155, bank: 50, hours: 59 });
    expect(moneyOf(me(done.state))).toBe(205);
  });

  it("recusa sem mudar nada: valor maior que a mão, maior que o banco, zero, negativo, fracionado, sem horas", () => {
    const state = atBank({ cash: 40, bank: 30 }, 1);
    const cases: [BankOp, number, string][] = [
      ["deposit", 41, "insufficient_money"],
      ["withdraw", 31, "insufficient_bank"],
      ["deposit", 0, "invalid_amount"],
      ["withdraw", -5, "invalid_amount"],
      ["deposit", 1.5, "invalid_amount"],
      ["deposit", Number.NaN, "invalid_amount"],
    ];
    for (const [op, amount, reason] of cases) {
      const result = bank(state, op, amount);
      expect(result.state, `${op} ${amount}`).toBe(state);
      expect(result.events[0], `${op} ${amount}`).toMatchObject({ type: "BankRejected", op, reason });
    }
    const tired = atBank({ cash: 40 }, 0);
    expect(bank(tired, "deposit", 10).events[0]).toMatchObject({ reason: "insufficient_hours" });
    // sobra exatamente 1 h: a operação cabe
    expect(bank(state, "deposit", 40).events[0]).toMatchObject({ type: "BankDone", hours: 1 });
  });

  it("o banco nunca aparece como recusa de turno: vez alheia, evento pendente e fim de jogo", () => {
    const state = atBank({ cash: 40 });
    expect(step(state, { type: "Bank", op: "deposit", amount: 10, by: 2 }).events[0]).toMatchObject({ reason: "not_your_turn" });
    const pending = patch(state, { pendingEvent: eventsData.events[0].id });
    expect(bank(pending, "deposit", 10).events[0]).toMatchObject({ reason: "event_pending" });
    expect(legalBankActions(pending)).toEqual([]);
  });

  it("o que está no banco não é gasto: compras saem só da mão", () => {
    const state = at(fresh(1), "mercado", { cash: 10, bank: 500, equipment: { fridge: true, bed: false, luxuryBed: false } });
    expect(offerBlocker(me(state), offerOf("mercado", "buy_food_small"))).toBe("insufficient_money");
    const result = step(state, { type: "DoAction", placeId: "mercado", actionId: "buy_food_small" });
    expect(result.events[0]).toMatchObject({ type: "ActionRejected", reason: "insufficient_money" });
  });
});

const offerOf = (placeId: string, actionId: string) => {
  const offer = findOffer(placeId, actionId);
  if (!offer) throw new Error(`oferta desconhecida: ${placeId}/${actionId}`);
  return offer;
};

describe("empréstimo e pagamento da dívida", () => {
  it("pegar empréstimo põe o valor na mão e na dívida, em 1 h, sem taxa", () => {
    const state = atBank({ cash: 0 });
    const done = bank(state, "borrow", 80);
    expect(me(done.state)).toMatchObject({ cash: 80, bank: 0, debt: 80, hours: 59 });
    expect(done.events[0]).toMatchObject({ type: "BankDone", op: "borrow", amount: 80, cash: 80, debt: 80 });
    expect(moneyOf(me(done.state))).toBe(0);
  });

  it("até $200 de dívida total, somando os empréstimos", () => {
    let state = atBank({ cash: 0 });
    state = bank(state, "borrow", 150).state;
    expect(bank(state, "borrow", 51).events[0]).toMatchObject({ type: "BankRejected", reason: "debt_cap" });
    state = bank(state, "borrow", 50).state;
    expect(me(state)).toMatchObject({ cash: 200, debt: 200 });
    expect(bank(state, "borrow", 1).events[0]).toMatchObject({ reason: "debt_cap" });
    expect(bankMax(me(state), "borrow")).toBe(0);
  });

  it("pagar custa 1 h, pode ser parcial e não passa do que se deve nem do que há em mão", () => {
    const state = atBank({ cash: 100, debt: 150 });
    const part = bank(state, "repay", 60);
    expect(me(part.state)).toMatchObject({ cash: 40, debt: 90, hours: 59 });
    expect(bank(part.state, "repay", 91).events[0]).toMatchObject({ reason: "exceeds_debt" });
    expect(bank(part.state, "repay", 41).events[0]).toMatchObject({ reason: "insufficient_money" });
    expect(me(bank(part.state, "repay", 40).state)).toMatchObject({ cash: 0, debt: 50 });
    // sem dívida não há o que pagar
    expect(bank(atBank({ cash: 10 }), "repay", 1).events[0]).toMatchObject({ reason: "exceeds_debt" });
  });

  it("pagar com o dinheiro do banco não existe: é preciso sacar antes", () => {
    const state = atBank({ cash: 0, bank: 300, debt: 100 });
    expect(bank(state, "repay", 50).events[0]).toMatchObject({ reason: "insufficient_money" });
    const sacado = bank(state, "withdraw", 100).state;
    expect(me(bank(sacado, "repay", 100).state)).toMatchObject({ cash: 0, bank: 200, debt: 0 });
  });

  it("legalBankActions lista só as operações que cabem agora, com o maior valor", () => {
    expect(legalBankActions(atBank({ cash: 0 }))).toEqual([{ type: "Bank", op: "borrow", amount: 200 }]);
    expect(legalBankActions(atBank({ cash: 30, bank: 40, debt: 10 }))).toEqual([
      { type: "Bank", op: "deposit", amount: 30 },
      { type: "Bank", op: "withdraw", amount: 40 },
      { type: "Bank", op: "borrow", amount: 190 },
      { type: "Bank", op: "repay", amount: 10 },
    ]);
    expect(legalBankActions(at(fresh(1), "home", { cash: 30 }))).toEqual([]);
    expect(legalActions(atBank({ cash: 30 })).filter((action) => action.type === "Bank")).toHaveLength(2);
  });
});

describe("juros: 3% por semana sobre a dívida, na virada", () => {
  it("interestOn arredonda para cima e a dívida nunca passa do teto", () => {
    expect(balance.bank.weeklyInterestBps).toBe(300);
    expect(interestOn(0)).toBe(0);
    expect(interestOn(100)).toBe(3);
    expect(interestOn(150)).toBe(5); // 4,5 sobe
    expect(interestOn(1)).toBe(1);
    expect(interestOn(200)).toBe(6);
    expect(accrueInterest({ ...me(fresh(1)), debt: 100 })).toMatchObject({ interest: 3, player: { debt: 103 } });
    expect(accrueInterest({ ...me(fresh(1)), debt: 198 })).toMatchObject({ interest: 2, player: { debt: 200 } });
    expect(accrueInterest({ ...me(fresh(1)), debt: 200 })).toMatchObject({ interest: 0, player: { debt: 200 } });
  });

  it("a virada soma os juros à dívida e os conta no resumo; sem dívida não há juros", () => {
    const { player, report } = maintain({ ...me(fresh(1)), mealsThisWeek: 3, leisureThisWeek: 1, debt: 100, cash: 50, bank: 70 });
    expect(report.interest).toBe(3);
    expect(player).toMatchObject({ debt: 103, cash: 50, bank: 70 });
    expect(maintain({ ...me(fresh(1)), mealsThisWeek: 3, leisureThisWeek: 1 }).report.interest).toBe(0);
  });

  it("fecha a semana de verdade: a dívida de cada jogador cresce e o resumo público traz os juros", () => {
    let state = patch(fresh(1), { debt: 100, cash: 10 });
    for (let turn = 0; turn < state.players.length; turn++) state = step(state, { type: "EndWeek" }).state;
    expect(me(state, 0).debt).toBe(103);
    expect(state.lastSummary?.players[0].maintenance.interest).toBe(3);
    expect(state.lastSummary?.players[1].maintenance.interest).toBe(0);
  });
});

describe("dívida no teto: só comida e pagar dívida", () => {
  const capped = (placeId: string, fields: Parameters<typeof patch>[1] = {}) => at(fresh(1), placeId, { debt: debtCap, cash: 300, ...fields });

  it("compra de comida continua valendo", () => {
    const equipment = { fridge: true, bed: false, luxuryBed: false };
    expect(offerBlocker(me(capped("mercado", { equipment })), offerOf("mercado", "buy_food"))).toBeNull();
    expect(offerBlocker(me(capped("fastfood")), offerOf("fastfood", "eat_fast"))).toBeNull();
  });

  it("qualquer outra compra é recusada com o motivo do limite, mesmo havendo dinheiro", () => {
    expect(offerBlocker(me(capped("shopping")), offerOf("shopping", "buy_bed"))).toBe("debt_limit");
    expect(offerBlocker(me(capped("revenda")), offerOf("revenda", "buy_car"))).toBe("debt_limit");
    expect(offerBlocker(me(capped("terminal")), offerOf("terminal", "buy_ticket"))).toBe("debt_limit");
    const refused = step(capped("cobertura", { cash: 900 }), { type: "DoAction", placeId: "cobertura", actionId: "move_nice" });
    expect(refused.events[0]).toMatchObject({ type: "ActionRejected", reason: "debt_limit" });
    // o que não custa nada (descansar, candidatar-se) segue valendo
    expect(offerBlocker(me(capped("home")), offerOf("home", "rest"))).toBeNull();
    expect(offerBlocker(me(capped("agencia")), findOffer("agencia", "apply_job", "atendente")!)).toBeNull();
  });

  it("a tarifa do ônibus paga na hora também fica de fora; a pé e a viagem já paga seguem", () => {
    const state = capped("home");
    const bus = step(state, { type: "Walk", to: "terminal", mode: "bus", pay: "cash" });
    expect(bus.events[0]).toMatchObject({ type: "WalkRejected", reason: "debt_limit" });
    expect(step(state, { type: "Walk", to: "terminal" }).events[0]).toMatchObject({ type: "Walked" });
    const withPass = patch(state, { transport: { car: false, ticket: false, pass: 2 } });
    expect(step(withPass, { type: "Walk", to: "terminal", mode: "bus" }).events[0]).toMatchObject({ type: "Walked", pass: true });
  });

  it("abaixo do teto as compras valem; pagar parte da dívida libera de novo", () => {
    expect(offerBlocker(me(capped("shopping", { debt: debtCap - 1 })), offerOf("shopping", "buy_bed"))).toBeNull();
    const state = at(fresh(1), bankPlaceId, { debt: debtCap, cash: 300 });
    const paid = bank(state, "repay", 1).state;
    expect(offerBlocker(me(at(paid, "shopping")), offerOf("shopping", "buy_bed"))).toBeNull();
  });
});

describe("custo por visita ao banco", () => {
  it("a 1ª operação da visita custa 1 h e marca a visita; as seguintes são grátis", () => {
    const state = atBank({ cash: 300, bank: 100, debt: 50 });
    expect(me(state).bankVisitPaid).toBe(false);
    expect(bankHours(me(state))).toBe(1);
    const first = bank(state, "repay", 50);
    expect(first.events[0]).toMatchObject({ type: "BankDone", hours: 1 });
    expect(me(first.state)).toMatchObject({ hours: 59, bankVisitPaid: true });
    let next = first.state;
    for (const [op, amount] of [["deposit", 100], ["withdraw", 30], ["borrow", 20]] as [BankOp, number][]) {
      const done = bank(next, op, amount);
      expect(done.events[0], op).toMatchObject({ type: "BankDone", op, hours: 0 });
      next = done.state;
    }
    expect(me(next).hours).toBe(59);
  });

  it("com a visita paga, opera mesmo sem horas; sem a visita paga, recusa por falta de tempo", () => {
    expect(bank(atBank({ cash: 40, bankVisitPaid: true }, 0), "deposit", 10).events[0]).toMatchObject({ type: "BankDone", hours: 0 });
    expect(bank(atBank({ cash: 40 }, 0), "deposit", 10).events[0]).toMatchObject({ reason: "insufficient_hours" });
  });

  it("sair do banco zera a marca: ao voltar, a operação volta a custar 1 h", () => {
    const paid = bank(atBank({ cash: 200 }), "deposit", 50).state;
    const out = step(paid, { type: "Walk", to: "home" }).state;
    expect(me(out).bankVisitPaid).toBe(false);
    const back = step(out, { type: "Walk", to: bankPlaceId }).state;
    expect(me(back).bankVisitPaid).toBe(false);
    expect(bank(back, "deposit", 10).events[0]).toMatchObject({ type: "BankDone", hours: 1 });
  });

  it("uma semana nova é uma visita nova", () => {
    const state = bank(atBank({ cash: 200 }), "deposit", 50).state;
    expect(me(state).bankVisitPaid).toBe(true);
    const next = beginWeek(state, state.week + 1).state;
    expect(me(next, state.turn)).toMatchObject({ placeId: bankPlaceId, bankVisitPaid: false });
  });
});

describe("assalto: chance por faixa de mão, leva 40% da mão, no máximo $200, nunca toca no banco", () => {
  const robbery = eventDefs.find((def) => def.id === "assalto")!;
  const option = robbery.options[0];

  it("está na tabela com pesos por faixa de mão e perda de 40% com teto de $200", () => {
    expect(robbery.cashWeights).toEqual([[50, 4], [150, 10], [300, 18]]);
    expect(robbery.weight).toBeUndefined();
    expect(option.cashLoss).toEqual({ percent: 40, max: 200 });
    expect(robbery.blurb).toMatch(/mais dinheiro na mão, maior a chance de assalto/);
  });

  it("peso por faixa: vale o maior limiar atingido e, abaixo de $50, é 0", () => {
    const cases: [number, number][] = [[0, 0], [49, 0], [50, 4], [149, 4], [150, 10], [299, 10], [300, 18], [5000, 18]];
    for (const [cash, weight] of cases) expect(eventWeight(robbery, cash), `$${cash}`).toBe(weight);
    // a ordem dos pares não importa
    expect(eventWeight({ ...robbery, cashWeights: [[300, 18], [50, 4], [150, 10]] }, 200)).toBe(10);
    // evento de peso fixo não depende da mão
    const fixed = eventDefs.find((def) => def.id !== "assalto")!;
    expect(eventWeight(fixed, 0)).toBe(fixed.weight);
    expect(eventWeight(fixed, 900)).toBe(fixed.weight);
  });

  it("mais mão, mais assaltos: a frequência sobe de faixa em faixa", () => {
    const hits = (cash: number) => {
      let n = 0;
      for (let seed = 1; seed <= 4000; seed++) if (drawEvent(seed, [], cash, 1).id === "assalto") n++;
      return n;
    };
    const [none, low, mid, high] = [hits(49), hits(50), hits(150), hits(300)];
    expect(none).toBe(0);
    expect(low).toBeGreaterThan(0);
    expect(mid).toBeGreaterThan(low);
    expect(high).toBeGreaterThan(mid);
  });

  it("cashShareLoss: 40% da mão arredondado para baixo, com teto de $200", () => {
    const loss = option.cashLoss!;
    expect(cashShareLoss(50, loss)).toBe(20);
    expect(cashShareLoss(77, loss)).toBe(30); // 30,8 desce
    expect(cashShareLoss(499, loss)).toBe(199);
    expect(cashShareLoss(500, loss)).toBe(200);
    expect(cashShareLoss(5000, loss)).toBe(200); // teto
    expect(cashShareLoss(0, loss)).toBe(0);
  });

  it("a opção tira da mão e não toca no banco nem na dívida", () => {
    const state = patch(fresh(1), { pendingEvent: "assalto", cash: 200, bank: 500, debt: 40 });
    const result = step(state, { type: "ChooseEvent", eventId: "assalto", optionIndex: 0 });
    expect(me(result.state)).toMatchObject({ cash: 120, bank: 500, debt: 40, pendingEvent: null });
    expect(result.events[0]).toMatchObject({ type: "EventChosen", deltas: { money: -80, stress: 6, happiness: -3 } });
    // com a mão cheia, o teto de $200
    const rich = patch(fresh(1), { pendingEvent: "assalto", cash: 900, bank: 0 });
    expect(me(step(rich, { type: "ChooseEvent", eventId: "assalto", optionIndex: 0 }).state).cash).toBe(700);
    // a escolha nunca fica indisponível por falta de dinheiro: a perda cabe sempre na mão
    expect(optionBlocker({ cash: 0, hours: 60 }, option)).toBeNull();
  });

  it("sem o assalto entre os elegíveis, o sorteio soma só os pesos fixos dos demais", () => {
    const total = eventDefs.filter((def) => !def.weeks).reduce((sum, def) => sum + eventWeight(def, 0), 0);
    expect(total).toBe(100);
    expect(drawBelow(1, total).value).toBeLessThan(total);
  });

  it("a carteira perdida também tira da mão e fica indisponível sem o valor em mão (mesmo havendo no banco)", () => {
    const lost = eventDefs.find((def) => def.id === "carteira_perdida")!;
    const paying = lost.options.findIndex((opt) => (opt.money ?? 0) < 0);
    const state = patch(fresh(1), { pendingEvent: "carteira_perdida", cash: 100, bank: 400 });
    expect(me(step(state, { type: "ChooseEvent", eventId: "carteira_perdida", optionIndex: paying }).state)).toMatchObject({ cash: 75, bank: 400 });
    const short = patch(fresh(1), { pendingEvent: "carteira_perdida", cash: 10, bank: 400 });
    const refused = step(short, { type: "ChooseEvent", eventId: "carteira_perdida", optionIndex: paying });
    expect(refused.state).toBe(short);
    expect(refused.events[0]).toMatchObject({ type: "EventRejected", reason: "insufficient_money" });
  });
});

describe("pontuação: mão + banco − dívida", () => {
  it("o dinheiro da pontuação soma mão e banco e desconta a dívida, com o mesmo teto", () => {
    const base = { ...me(fresh(1)), health: 0, education: 0, happiness: 0, stress: 0 };
    const money = (fields: Partial<typeof base>) => scoreOf({ ...base, ...fields }).breakdown.money;
    expect(money({ cash: 360, bank: 0, debt: 0 })).toBe(18);
    expect(money({ cash: 100, bank: 260, debt: 0 })).toBe(money({ cash: 360, bank: 0, debt: 0 }));
    expect(money({ cash: 300, bank: 160, debt: 100 })).toBe(money({ cash: 360, bank: 0, debt: 0 }));
    expect(money({ cash: 0, bank: 0, debt: 150 })).toBe(0);
    expect(money({ cash: 100, bank: 0, debt: 150 })).toBe(0);
    expect(money({ cash: 5000, bank: 5000, debt: 0 })).toBe(90);
  });

  it("o desempate por dinheiro e o placar público usam o dinheiro total", () => {
    const state = fresh(1);
    const a = { ...state.players[0], cash: 0, bank: 300, debt: 0 };
    const b = { ...state.players[1], cash: 200, bank: 0, debt: 0 };
    const equalElsewhere = (player: typeof a) => ({ ...player, health: 50, education: 50, happiness: 50, stress: 0 });
    expect(rankPlayers([equalElsewhere(a), equalElsewhere(b)]).ranking.map((row) => row.player)).toEqual([0, 1]);
    const view = viewFor(patch(state, { cash: 10, bank: 300, debt: 40 }), 1);
    expect(view.players[0]).toMatchObject({ money: 270, inDebt: true });
    expect(view.players[0]).not.toHaveProperty("cash");
    expect(view.players[0]).not.toHaveProperty("bank");
    expect(view.players[1]).toMatchObject({ inDebt: false });
  });
});

describe("cobrança da virada: primeiro do banco, depois da mão, o que faltar vira dívida", () => {
  const player = (cash: number, bank: number, debt = 0) => ({ ...me(fresh(1)), cash, bank, debt });

  it("sai do banco quando ele cobre", () => {
    expect(charge(player(10, 500), 240)).toMatchObject({ player: { cash: 10, bank: 260, debt: 0 }, split: { fromBank: 240, fromCash: 0, toDebt: 0 } });
  });

  it("completa com a mão quando o banco não cobre", () => {
    expect(charge(player(100, 90), 240)).toMatchObject({ player: { cash: 0, bank: 0, debt: 50 }, split: { fromBank: 90, fromCash: 100, toDebt: 50 } });
    expect(charge(player(300, 90), 240)).toMatchObject({ player: { cash: 150, bank: 0, debt: 0 }, split: { fromBank: 90, fromCash: 150, toDebt: 0 } });
  });

  it("o que faltar vira dívida, somando à que já existia, sem passar do teto", () => {
    expect(charge(player(0, 0, 50), 100)).toMatchObject({ player: { debt: 150 }, split: { toDebt: 100 } });
    expect(charge(player(0, 0, 150), 100)).toMatchObject({ player: { debt: 200 }, split: { toDebt: 50 } });
    expect(charge(player(0, 0, 200), 100)).toMatchObject({ player: { debt: 200 }, split: { toDebt: 0 } });
  });

  it("valor zero ou negativo não cobra nada", () => {
    expect(charge(player(10, 20), 0).player).toMatchObject({ cash: 10, bank: 20, debt: 0 });
    expect(charge(player(10, 20), -5).player).toMatchObject({ cash: 10, bank: 20, debt: 0 });
  });
});

describe("bots", () => {
  const botAt = (placeId: string, fields: Parameters<typeof patch>[1] = {}, hours = 40): GameState => {
    const base = patch({ ...fresh(3), turn: 1 }, { pendingEvent: null, mealsThisWeek: 3, leisureThisWeek: 1, placeId, hours, ...fields }, 1);
    return base;
  };
  const decide = (state: GameState): Action => botChoose(state).action;

  it("usa os números do conteúdo", () => {
    expect(balance.bank.bots).toEqual({ depositAbove: 120, nearZones: 0, repayAbove: 40, keepCash: 40, repayKeepCash: 15, rentOnlyBorrow: ["equilibrado"] });
  });

  it("no banco, com mais de $120 em mão e sem dívida, deposita deixando $40 na mão", () => {
    const state = botAt(bankPlaceId, { cash: 180 });
    // sem reserva para a próxima ação (a decisão completa ainda guarda o que vai gastar em seguida)
    const action = bankMove(state)!;
    expect(action).toEqual({ type: "Bank", op: "deposit", amount: 140 });
    expect(me(step(state, action).state, 1)).toMatchObject({ cash: 40, bank: 140 });
    expect(decide(state)).toMatchObject({ type: "Bank", op: "deposit" });
    // com $120 ou menos não deposita; com $121, sim
    expect(bankMove(botAt(bankPlaceId, { cash: 120 }))).toBeNull();
    expect(bankMove(botAt(bankPlaceId, { cash: 121 }))).toEqual({ type: "Bank", op: "deposit", amount: 81 });
  });

  it("só caminha até o banco para depositar quando já está na zona dele", () => {
    const bankZone = places.find((p) => p.id === bankPlaceId)!.zone;
    const near = places.filter((p) => Math.abs(p.zone - bankZone) <= balance.bank.bots.nearZones && p.id !== bankPlaceId && p.id !== "cobertura");
    const far = places.filter((p) => Math.abs(p.zone - bankZone) > balance.bank.bots.nearZones);
    expect(near.length).toBeGreaterThan(0);
    expect(far.length).toBeGreaterThan(0);
    for (const place of near) expect(bankMove(botAt(place.id, { cash: 180 })), place.id).toEqual({ type: "Walk", to: bankPlaceId });
    for (const place of far) expect(bankMove(botAt(place.id, { cash: 180 })), place.id).toBeNull();
  });

  it("não deposita o que vai gastar na próxima ação (a reserva fica na mão)", () => {
    const state = botAt(bankPlaceId, { cash: 180 });
    expect(bankMove(state, 180)).toBeNull();
    expect(bankMove(state, 150)).toEqual({ type: "Bank", op: "deposit", amount: 30 });
  });

  it("paga dívida quando tem mais de $40 em mão: min(mão − $15, dívida); com $40 ou menos, não paga", () => {
    const state = botAt(bankPlaceId, { cash: 220, debt: 90 });
    expect(decide(state)).toEqual({ type: "Bank", op: "repay", amount: 90 });
    expect(bankMove(botAt(bankPlaceId, { cash: 100, debt: 150 }))).toEqual({ type: "Bank", op: "repay", amount: 85 });
    expect(bankMove(botAt(bankPlaceId, { cash: 41, debt: 150 }))).toEqual({ type: "Bank", op: "repay", amount: 26 });
    expect(bankMove(botAt(bankPlaceId, { cash: 40, debt: 90 }))).toBeNull();
    // na semana do aluguel, guarda na mão o que o banco não cobre do aluguel
    const rent = rentOf("couch");
    const due = botAt(bankPlaceId, { cash: rent + 60, debt: 150, housing: housing("couch", 1) });
    expect(bankMove(due)).toEqual({ type: "Bank", op: "repay", amount: 60 });
    // devendo, paga em vez de depositar
    expect(bankMove(botAt(bankPlaceId, { cash: 300, debt: 10 }))).toEqual({ type: "Bank", op: "repay", amount: 10 });
  });

  it("o empréstimo para comida vale de qualquer distância do banco", () => {
    const bankZone = places.find((p) => p.id === bankPlaceId)!.zone;
    const far = places.find((p) => Math.abs(p.zone - bankZone) > 1 && p.id !== "cobertura")!;
    expect(bankMove(botAt(far.id, { cash: 4, mealsThisWeek: 1 }))).toEqual({ type: "Walk", to: bankPlaceId });
  });

  it("pega empréstimo só para comida: faltando refeições e dinheiro para a mais barata", () => {
    const hungry = botAt(bankPlaceId, { cash: 4, mealsThisWeek: 1 });
    const action = bankMove(hungry);
    expect(action).toMatchObject({ type: "Bank", op: "borrow" });
    const meal = 12;
    const need = balance.weekEnd.mealsRequired - 1;
    expect(action).toEqual({ type: "Bank", op: "borrow", amount: meal * need - 4 });
    // sem fome (refeições feitas) ou com dinheiro para comer, nunca pega empréstimo
    expect(bankMove(botAt(bankPlaceId, { cash: 4, mealsThisWeek: 3 }))).toBeNull();
    expect(bankMove(botAt(bankPlaceId, { cash: meal * need, mealsThisWeek: 1 }))).toBeNull();
    // antes de pedir emprestado, saca o que tem no banco
    expect(bankMove(botAt(bankPlaceId, { cash: 4, bank: 500, mealsThisWeek: 1 }))).toMatchObject({ op: "withdraw" });
    // dívida no teto: não há empréstimo
    expect(bankMove(botAt(bankPlaceId, { cash: 4, debt: debtCap, mealsThisWeek: 1 }))).toBeNull();
  });

  it("Equilibrado: nunca pega empréstimo para comida; pega só para o aluguel que vence na semana", () => {
    const rent = rentOf("couch");
    const options = { petProfile: "equilibrado" } as const;
    expect(borrowsOnlyForRent("equilibrado")).toBe(true);
    expect(borrowsOnlyForRent("bot_estudo")).toBe(false);
    // fome sem dinheiro: os outros perfis pegam empréstimo, o Equilibrado não (mas ainda saca o que tem no banco)
    const hungry = botAt(bankPlaceId, { cash: 4, mealsThisWeek: 1 });
    expect(bankMove(hungry)).toMatchObject({ op: "borrow" });
    expect(bankMove(hungry, 0, options)).toBeNull();
    expect(bankMove(botAt(bankPlaceId, { cash: 4, bank: 30, mealsThisWeek: 1 }), 0, options)).toMatchObject({ op: "withdraw" });
    // aluguel da semana sem cobertura: pega a diferença, e só ela; fora do banco, vai até lá de qualquer distância
    const short = botAt(bankPlaceId, { cash: 10, bank: 20, housing: housing("couch", 1) });
    expect(bankMove(short, 0, options)).toEqual({ type: "Bank", op: "borrow", amount: rent - 30 });
    expect(bankMove(short)).toBeNull();
    const bankZone = places.find((p) => p.id === bankPlaceId)!.zone;
    const far = places.find((p) => Math.abs(p.zone - bankZone) > 1 && p.id !== "cobertura")!;
    expect(bankMove(botAt(far.id, { cash: 10, bank: 20, housing: housing("couch", 1) }), 0, options)).toMatchObject({ type: "Walk", to: bankPlaceId });
    // com o aluguel coberto, ou fora da semana do vencimento, não pega
    expect(bankMove(botAt(bankPlaceId, { cash: 10, bank: rent, housing: housing("couch", 1) }), 0, options)).toBeNull();
    expect(bankMove(botAt(bankPlaceId, { cash: 10, housing: housing("couch", 3) }), 0, options)).toBeNull();
    // depois do empréstimo, a mão que cobre o aluguel não volta para a dívida na mesma semana
    expect(bankMove(botAt(bankPlaceId, { cash: rent, debt: 12, housing: housing("couch", 1) }), 0, options)).toBeNull();
    // com dívida e o aluguel a descoberto, não paga a dívida antes de cobrir o aluguel
    expect(bankMove(botAt(bankPlaceId, { cash: 60, debt: 50, housing: housing("couch", 1) }), 0, options)).toEqual({ type: "Bank", op: "borrow", amount: rent - 60 });
  });

  it("toda decisão de banco do bot é aceita pelas regras", () => {
    const states = [
      botAt(bankPlaceId, { cash: 180 }),
      botAt(bankPlaceId, { cash: 220, debt: 90 }),
      botAt(bankPlaceId, { cash: 4, mealsThisWeek: 0 }),
      botAt(bankPlaceId, { cash: 4, bank: 20, mealsThisWeek: 0 }),
    ];
    for (const state of states) {
      const action = bankMove(state)!;
      expect(action.type).toBe("Bank");
      if (action.type === "Bank") expect(bankBlocker(me(state, 1), action.op, action.amount)).toBeNull();
      expect(stepBot(state).events[0]).toMatchObject({ type: "BankDone", player: 1 });
    }
  });
});
