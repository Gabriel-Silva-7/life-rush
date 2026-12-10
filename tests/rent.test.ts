import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import { botChoose, legalActions, rentFine, rentOf, step, viewFor } from "../rules";
import type { GameState, PlayerState } from "../rules";
import { maintain } from "../rules/week";
import { feedbackForEvent } from "../viewkit/feedback";
import { rentBadge, rentNoticeLines } from "../viewkit/hud";
import { at, endWeek, fresh, housing, me, patch } from "./helpers";

const base = (fields: Partial<PlayerState> = {}): PlayerState => ({ ...me(fresh(1), 0), mealsThisWeek: 3, leisureThisWeek: 1, ...fields });
const PAY = { type: "DoAction", placeId: "home", actionId: "pay_rent" } as const;
const cap = balance.bank.debtCap;

/** Avança a partida até a semana pedida (todos encerram o turno, alimentados e descansados: só o relógio anda). */
function toWeek(week: number, state: GameState = fresh(1)): GameState {
  let current = state;
  const fed = (s: GameState): GameState => ({ ...s, players: s.players.map((p) => ({ ...p, mealsThisWeek: 3, leisureThisWeek: 1, health: 70, stress: 20 })) });
  while (current.week < week) current = endWeek(fed(current));
  return fed(current);
}

describe("valores do aluguel", () => {
  it("Quarto $80 (moradia inicial), Kitnet $180 e Cobertura $400, a cada 4 semanas", () => {
    expect([rentOf("couch"), rentOf("cheap"), rentOf("nice")]).toEqual([80, 180, 400]);
    expect(balance.rent.everyWeeks).toBe(4);
    expect(me(fresh(1)).housing).toEqual({ tier: "couch", rentDueIn: 4, rentPaid: false, rentLast: null, rentNotice: false, rentArrears: 0, evictionNotice: 0, evicted: false, homeless: false, evictionCard: false });
  });

  it("multa: 10% do aluguel, arredondada para cima, entre $8 e $40", () => {
    expect(rentFine(80)).toBe(8);
    expect(rentFine(50)).toBe(8); // piso
    expect(rentFine(180)).toBe(18);
    expect(rentFine(185)).toBe(19); // 18,5 sobe
    expect(rentFine(400)).toBe(40);
    expect(rentFine(900)).toBe(40); // teto
  });
});

describe("vencimento", () => {
  it("vence no fim das semanas 4, 8 e 12; a carta abre no começo dessas semanas", () => {
    let state = fresh(1);
    const due: number[] = [];
    const notices: number[] = [];
    const charged: number[] = [];
    state = { ...state, players: state.players.map((p) => ({ ...p, cash: 2000 })) };
    for (let guard = 0; guard < 20 && state.phase === "playing"; guard++) {
      if (me(state, 0).housing.rentDueIn === 1) due.push(state.week);
      if (me(state, 0).housing.rentNotice) notices.push(state.week);
      state = { ...state, players: state.players.map((p) => ({ ...p, mealsThisWeek: 3, leisureThisWeek: 1, pendingEvent: null })) };
      let current = state;
      const week = state.week;
      for (let i = 0; i < 4 && current.week === week && current.phase === "playing"; i++) {
        const result = step(current, { type: "EndWeek" });
        for (const event of result.events) if (event.type === "WeekEnded") charged.push(event.summary.players[0].maintenance.rentPaid);
        current = result.state;
      }
      state = current;
    }
    expect(due).toEqual([4, 8, 12]);
    expect(notices).toEqual([4, 8, 12]);
    expect(charged).toEqual([0, 0, 0, 80, 0, 0, 0, 80, 0, 0, 0, 80]);
  });

  it("a carta fica aberta até o jogador fechar, e fechar não muda dinheiro nem horas", () => {
    const state = toWeek(4);
    expect(me(state).housing.rentNotice).toBe(true);
    // agir não fecha a carta
    const walked = step(state, { type: "Walk", to: "fastfood" }).state;
    expect(me(walked).housing.rentNotice).toBe(true);
    const closed = step(walked, { type: "CloseRentNotice" });
    expect(closed.events).toEqual([{ type: "RentNoticeClosed", player: 0 }]);
    expect(me(closed.state)).toMatchObject({ cash: me(walked).cash, hours: me(walked).hours, housing: { rentNotice: false, rentDueIn: 1 } });
    // fechar de novo é recusado sem mudar nada; quem não está na vez também não fecha
    const again = step(closed.state, { type: "CloseRentNotice" });
    expect(again.state).toBe(closed.state);
    expect(again.events[0]).toMatchObject({ type: "RentNoticeRejected", reason: "no_notice" });
    expect(step(walked, { type: "CloseRentNotice", by: 2 }).events[0]).toMatchObject({ reason: "not_your_turn" });
    // fechar a carta não é ação dos bots
    expect(legalActions(state).some((action) => action.type === "CloseRentNotice")).toBe(false);
  });

  it("a carta some na semana seguinte mesmo sem ser fechada", () => {
    const state = toWeek(5, patch(fresh(1), { cash: 500 }));
    expect(me(state).housing.rentNotice).toBe(false);
  });
});

describe("pagar em casa", () => {
  it("1 h, sem multa, só na semana do vencimento e só uma vez", () => {
    const early = at(fresh(1), "home", { cash: 200 });
    expect(step(early, PAY).events[0]).toMatchObject({ type: "ActionRejected", reason: "rent_not_due" });

    const due = at(toWeek(4), "home", { cash: 200, hours: 60 });
    const paid = step(due, PAY);
    expect(paid.events[0]).toMatchObject({ type: "ActionDone", actionId: "pay_rent", hours: 1, deltas: { money: -80 } });
    expect(me(paid.state)).toMatchObject({ cash: 120, debt: 0, hours: 59, housing: { rentPaid: true, rentDueIn: 1 } });

    const twice = step(paid.state, PAY);
    expect(twice.state).toBe(paid.state);
    expect(twice.events[0]).toMatchObject({ reason: "rent_paid" });

    // a virada não cobra de novo e registra o aluguel como pago
    const { player, report } = maintain({ ...me(paid.state), mealsThisWeek: 3, leisureThisWeek: 1 });
    expect(report).toMatchObject({ rentPaid: 0, rentLate: false, rentFine: 0, rentToDebt: 0 });
    expect(player).toMatchObject({ cash: 120, debt: 0, housing: { rentPaid: false, rentLast: "paid", rentDueIn: 4 } });
  });

  it("usa só a mão: sem dinheiro em mão é recusado, mesmo com dinheiro no banco", () => {
    const due = at(toWeek(4), "home", { cash: 50, bank: 500, hours: 60 });
    expect(step(due, PAY).events[0]).toMatchObject({ reason: "insufficient_money" });
  });

  it("vale mesmo com a dívida no teto (pagar aluguel não é compra)", () => {
    const due = at(toWeek(4), "home", { cash: 100, debt: cap, hours: 60 });
    expect(step(due, PAY).events[0]).toMatchObject({ type: "ActionDone" });
  });

  it("só quem mora ali paga: a cobertura cobra o aluguel dela, o apartamento antigo não aceita", () => {
    const due = toWeek(4);
    const pent = at(due, "cobertura", { cash: 500, hours: 60, housing: housing("nice", 1) });
    expect(step(pent, { type: "DoAction", placeId: "cobertura", actionId: "pay_rent" }).events[0]).toMatchObject({ deltas: { money: -400 } });
    expect(step(at(pent, "home"), PAY).events[0]).toMatchObject({ reason: "not_resident" });
  });
});

describe("cobrança automática na virada", () => {
  it("sai primeiro do banco, depois da mão, sem multa", () => {
    const fromBank = maintain(base({ housing: housing("couch", 1), cash: 50, bank: 60 }));
    expect(fromBank.player).toMatchObject({ cash: 30, bank: 0, debt: 0, housing: { rentLast: "paid", rentDueIn: 4 } });
    expect(fromBank.report).toMatchObject({ rentPaid: 80, rentLate: false, rentFine: 0, rentToDebt: 0 });
    expect(maintain(base({ housing: housing("couch", 1), cash: 50, bank: 200 })).player).toMatchObject({ cash: 50, bank: 120 });
  });

  it("o que banco e mão não cobrem vira dívida com multa", () => {
    const { player, report } = maintain(base({ housing: housing("couch", 1), cash: 30, bank: 20 }));
    expect(player).toMatchObject({ cash: 0, bank: 0, debt: 30 + 8, housing: { rentLast: "late" } });
    expect(report).toMatchObject({ rentPaid: 50, rentLate: true, rentFine: 8, rentToDebt: 38 });
    // Kitnet: multa de 10% = $18; Cobertura: no teto de $40
    expect(maintain(base({ housing: housing("cheap", 1), cash: 0 })).report).toMatchObject({ rentFine: 18, rentToDebt: 198 });
    expect(maintain(base({ housing: housing("nice", 1), cash: 300 })).report).toMatchObject({ rentFine: 40, rentToDebt: 140 });
  });

  it("a dívida nunca passa do teto (o que passaria não é cobrado)", () => {
    const { player, report } = maintain(base({ housing: housing("nice", 1), cash: 0, debt: 150 }));
    expect(player.debt).toBe(cap);
    expect(report).toMatchObject({ rentLate: true, rentFine: 40, rentToDebt: cap - 150 - Math.ceil(150 * 0.03) });
    expect(maintain(base({ housing: housing("couch", 1), cash: 0, debt: cap })).player.debt).toBe(cap);
  });

  it("os juros continuam como antes: incidem sobre a dívida levada para a virada, não sobre o atraso que nasce nela", () => {
    const { report, player } = maintain(base({ housing: housing("couch", 1), cash: 0, debt: 100 }));
    expect(report.interest).toBe(3);
    expect(player.debt).toBe(100 + 3 + 80 + 8);
  });
});

describe("selo do aluguel no HUD", () => {
  const view = (p: Partial<PlayerState>) => viewFor(patch(fresh(1), p), 0).player;

  it("sem selo antes do primeiro vencimento; VENCE na semana do vencimento; PAGO depois de pagar em casa", () => {
    expect(rentBadge(view({}))).toBeNull();
    expect(rentBadge(view({ housing: housing("couch", 1) }))).toMatchObject({ status: "due", label: "VENCE" });
    expect(rentBadge(view({ housing: housing("couch", 1, { rentPaid: true }) }))).toMatchObject({ status: "paid", label: "PAGO" });
  });

  it("nas semanas seguintes mostra como terminou o último vencimento: PAGO ou ATRASADO", () => {
    expect(rentBadge(view({ housing: housing("couch", 3, { rentLast: "paid" }) }))).toMatchObject({ status: "paid", label: "PAGO" });
    expect(rentBadge(view({ housing: housing("couch", 3, { rentLast: "late" }) }))).toMatchObject({ status: "late", label: "ATRASADO" });
    // no vencimento seguinte volta a dizer VENCE, mesmo com o atraso anterior
    expect(rentBadge(view({ housing: housing("couch", 1, { rentLast: "late" }) }))).toMatchObject({ status: "due" });
  });

  it("a carta diz quanto vence, como pagar e a multa", () => {
    const text = rentNoticeLines(view({ housing: housing("couch", 1) })).join(" ");
    expect(text).toContain("$80");
    expect(text).toContain("rápido");
    expect(text).not.toMatch(/\d h\b/);
    expect(text).toContain("$8");
  });
});

describe("retorno do aluguel (efeito e som)", () => {
  it("pagar em casa usa o selo PAGO; a virada que cobra inteiro também; o atraso mostra ATRASADO", () => {
    const due = at(toWeek(4), "home", { cash: 200, hours: 60 });
    const paid = step(due, PAY);
    expect(feedbackForEvent(paid.events[0], 0)).toMatchObject({ kind: "rent", text: "PAGO" });

    let auto = patch(toWeek(4), { cash: 200 }, 0);
    auto = { ...auto, players: auto.players.map((p) => ({ ...p, pendingEvent: null })) };
    let ended = null;
    for (let i = 0; i < 4 && !ended; i++) {
      const result = step(auto, { type: "EndWeek" });
      ended = result.events.find((event) => event.type === "WeekEnded") ?? null;
      auto = result.state;
    }
    expect(feedbackForEvent(ended!, 0)).toMatchObject({ kind: "rent", text: "PAGO", deltas: [expect.objectContaining({ target: "cash", value: -80 })] });

    let broke = toWeek(4);
    broke = { ...broke, players: broke.players.map((p) => ({ ...p, cash: 0, bank: 0, pendingEvent: null })) };
    let lateEvent = null;
    for (let i = 0; i < 4 && !lateEvent; i++) {
      const result = step(broke, { type: "EndWeek" });
      lateEvent = result.events.find((event) => event.type === "WeekEnded") ?? null;
      broke = result.state;
    }
    expect(feedbackForEvent(lateEvent!, 0)).toMatchObject({ kind: "rentLate", text: "ATRASADO", deltas: [expect.objectContaining({ target: "debt", value: 88 })] });
  });
});

describe("bots e o aluguel", () => {
  it("em casa na semana do vencimento, com dinheiro, o bot paga o aluguel", () => {
    let state = toWeek(4);
    state = { ...state, turn: 1, players: state.players.map((p, i) => (i === 1 ? { ...p, placeId: "home", cash: 300, mealsThisWeek: 3, leisureThisWeek: 1, pendingEvent: null, hours: 60 } : p)) };
    expect(botChoose(state).action).toMatchObject({ type: "DoAction", actionId: "pay_rent" });
  });

  it("fora de casa o bot não viaja só para pagar (a virada cobra)", () => {
    let state = toWeek(4);
    state = { ...state, turn: 1, players: state.players.map((p, i) => (i === 1 ? { ...p, placeId: "academia", cash: 300, mealsThisWeek: 3, leisureThisWeek: 1, pendingEvent: null, hours: 60 } : p)) };
    expect(botChoose(state).action).not.toMatchObject({ actionId: "pay_rent" });
  });

  it("sem dinheiro para o aluguel e a comida, o bot não paga em casa", () => {
    let state = toWeek(4);
    state = { ...state, turn: 1, players: state.players.map((p, i) => (i === 1 ? { ...p, placeId: "home", cash: 90, mealsThisWeek: 0, pendingEvent: null, hours: 60 } : p)) };
    expect(botChoose(state).action).not.toMatchObject({ actionId: "pay_rent" });
  });

  it("numa partida inteira de bots, todo aluguel vencido é pago ou registrado como atraso", () => {
    let state = fresh(7);
    state = { ...state, players: state.players.map((p) => ({ ...p, kind: "bot" as const, profile: p.profile ?? "bot_grana" })) };
    let atHome = 0;
    let settled = 0;
    for (let guard = 0; guard < 20_000 && state.phase === "playing"; guard++) {
      const choice = botChoose(state);
      const result = step({ ...state, rngState: choice.rngState }, { ...choice.action, by: state.turn });
      for (const event of result.events) {
        if (event.type === "ActionDone" && event.actionId === "pay_rent") atHome++;
        if (event.type === "WeekEnded") for (const row of event.summary.players) if (row.maintenance.rentPaid > 0 || row.maintenance.rentLate) settled++;
      }
      state = result.state;
    }
    expect(state.phase).toBe("ended");
    expect(atHome + settled).toBe(3 * 4);
    for (const player of state.players) expect(player.housing.rentLast).not.toBeNull();
  });
});
