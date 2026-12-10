import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import { adjustWeights, arrearsMove, bankMove, botChoose, findOffer, offerBlocker, sleepLevel, step } from "../rules";
import type { Action, GameState, PlayerState } from "../rules";
import { maintain } from "../rules/week";
import { evictionCardText, rentBadge } from "../viewkit/hud";
import { maintenanceLines } from "../viewkit/flow";
import { at, endWeek, fresh, housing, me, patch } from "./helpers";

/** Jogador alimentado e descansado: a virada só mexe no que o teste olha. */
const base = (fields: Partial<PlayerState> = {}): PlayerState => ({ ...me(fresh(1), 0), mealsThisWeek: 3, leisureThisWeek: 1, ...fields });
const grace = balance.rent.eviction.graceWeeks;
const reneg = balance.bank.renegotiation;
const REPAY = (amount: number): Action => ({ type: "Bank", op: "repay", amount });
const RENEGOTIATE: Action = { type: "DoAction", placeId: "banco", actionId: "renegotiate" };
/** Aviso de despejo em andamento: $88 em aberto (Quarto $80 + multa $8). */
const noticed = (fields: Partial<PlayerState> = {}, tier: "couch" | "cheap" | "nice" = "couch"): PlayerState =>
  base({ debt: 88, ...fields, housing: housing(tier, 3, { rentLast: "late", rentArrears: 88, evictionNotice: grace, evictionCard: true, ...(fields.housing ?? {}) }) });
/** Despejado do Quarto: sem-teto com $88 em aberto. */
const homeless = (fields: Partial<PlayerState> = {}): PlayerState =>
  base({ debt: 88, ...fields, housing: housing("couch", 2, { rentLast: "late", rentArrears: 88, evicted: true, homeless: true, ...(fields.housing ?? {}) }) });
const inGame = (player: PlayerState, placeId = player.placeId, hours = 60): GameState => at(patch(fresh(1), player), placeId, {}, hours);

describe("aviso de despejo", () => {
  it("o aluguel que vira dívida abre o aviso com a semana de graça, a carta e o aluguel em aberto", () => {
    const { player, report } = maintain(base({ cash: 0, bank: 0, housing: housing("couch", 1) }));
    expect(report).toMatchObject({ rentLate: true, rentToDebt: 88, evictionNotice: true, evicted: false });
    expect(player.housing).toMatchObject({ rentLast: "late", rentArrears: 88, evictionNotice: grace, evictionCard: true, evicted: false, homeless: false });
    expect(rentBadge(player)).toMatchObject({ status: "notice", label: "DESPEJO" });
    expect(evictionCardText(player).title).toBe("Aviso de despejo");
    expect(maintenanceLines(report).join(" ")).toMatch(/Aviso de despejo/);
  });

  it("aluguel pago (em casa ou na virada) não abre aviso", () => {
    const { player } = maintain(base({ cash: 200, housing: housing("couch", 1) }));
    expect(player.housing).toMatchObject({ rentArrears: 0, evictionNotice: 0, evictionCard: false });
  });

  it("quitar no banco na semana de graça cancela o aviso: a virada não despeja", () => {
    const state = inGame(noticed({ cash: 100 }), "banco");
    const paid = me(step(state, REPAY(88)).state);
    expect(paid.housing).toMatchObject({ rentArrears: 0, evictionNotice: 0, evictionCard: false });
    expect(maintain(paid).player.housing).toMatchObject({ tier: "couch", evicted: false, homeless: false });
  });

  it("pagar só parte deixa o resto em aberto e o despejo acontece na virada", () => {
    const partial = me(step(inGame(noticed({ cash: 50 }), "banco"), REPAY(50)).state);
    expect(partial.housing).toMatchObject({ rentArrears: 38, evictionNotice: grace });
    const { player, report } = maintain(partial);
    expect(report).toMatchObject({ evicted: true, homelessNow: true });
    expect(player.housing).toMatchObject({ homeless: true, evicted: true, rentArrears: 38 });
  });

  it("renegociar no banco (1 h) cancela o aviso, congela os juros e vale uma vez por partida", () => {
    const state = inGame(noticed({ cash: 0 }), "banco");
    const done = step(state, RENEGOTIATE);
    expect(done.events[0]).toMatchObject({ type: "ActionDone", hours: 1 });
    const after = me(done.state);
    expect(after).toMatchObject({ debt: 88, renegotiations: 1, interestFreeWeeks: reneg.freezeWeeks, hours: me(state).hours - 1 });
    expect(after.housing).toMatchObject({ rentArrears: 0, evictionNotice: 0, evicted: false, evictionCard: false });
    expect(step(done.state, RENEGOTIATE).events[0]).toMatchObject({ reason: "already_renegotiated" });
    expect(offerBlocker(me(inGame(base({ debt: 0 }), "banco")), findOffer("banco", "renegotiate")!)).toBe("no_debt");
  });

  it("os juros ficam congelados por 4 viradas e depois voltam", () => {
    // dinheiro no banco paga o aluguel que vence no meio do caminho: só os juros mexem na dívida
    let player = me(step(inGame(noticed({ cash: 0, bank: 400 }), "banco"), RENEGOTIATE).state);
    for (let week = 1; week <= reneg.freezeWeeks; week++) {
      const turned = maintain({ ...player, mealsThisWeek: 3, leisureThisWeek: 1 });
      expect(turned.report).toMatchObject({ interest: 0, interestFrozen: true });
      player = turned.player;
    }
    expect(player.debt).toBe(88);
    expect(maintain({ ...player, mealsThisWeek: 3, leisureThisWeek: 1 }).report).toMatchObject({ interest: 3, interestFrozen: false });
  });
});

describe("despejo", () => {
  it("do Quarto: fica sem-teto, sem perder dinheiro nem Educação", () => {
    const before = noticed({ cash: 30, bank: 0, education: 42 });
    const { player, report } = maintain(before);
    expect(report).toMatchObject({ evicted: true, homelessNow: true });
    expect(player.housing).toMatchObject({ tier: "couch", homeless: true, evicted: true, evictionNotice: 0, evictionCard: true });
    expect(player).toMatchObject({ cash: 30, bank: 0, education: 42 });
    expect(rentBadge(player)).toMatchObject({ status: "homeless", label: "SEM-TETO" });
    expect(evictionCardText(player).title).toBe("Você foi despejado");
  });

  it("da Cobertura ou da Kitnet: desce para o Quarto (não fica sem-teto)", () => {
    for (const tier of ["nice", "cheap"] as const) {
      const { player, report } = maintain(noticed({ bank: 15, education: 50 }, tier));
      expect(report, tier).toMatchObject({ evicted: true, homelessNow: false });
      expect(player.housing, tier).toMatchObject({ tier: "couch", homeless: false, evicted: true });
      expect(player, tier).toMatchObject({ bank: 15, education: 50 });
    }
  });

  it("os itens de casa ficam bloqueados (continuam seus) e voltam a valer ao quitar", () => {
    const equipment = { fridge: true, bed: true, luxuryBed: true };
    const evicted = maintain(noticed({ equipment, fridge: 4, cash: 200 }, "nice")).player;
    expect(evicted.equipment).toEqual(equipment);
    expect(sleepLevel(evicted)).toBe("mattress");
    expect(offerBlocker(me(inGame(evicted, "home")), findOffer("home", "cook")!)).toBe("no_fridge");
    expect(offerBlocker(me(inGame(evicted, "mercado")), findOffer("mercado", "buy_food")!)).toBe("no_fridge");
    // compra única continua feita: não dá para comprar de novo
    expect(offerBlocker(me(inGame(evicted, "shopping")), findOffer("shopping", "buy_bed")!)).toBe("already_owned");

    const cleared = me(step(inGame(evicted, "banco"), REPAY(88)).state);
    expect(cleared.housing).toMatchObject({ evicted: false, rentArrears: 0 });
    expect(sleepLevel(cleared)).toBe("simple");
    expect(offerBlocker(me(inGame(cleared, "mercado")), findOffer("mercado", "buy_food")!)).toBeNull();
  });
});

describe("sem-teto", () => {
  it("não descansa nem cozinha em casa, perde um pouco de Saúde por semana e não paga aluguel", () => {
    const player = homeless({ health: 60, cash: 500, housing: housing("couch", 1, { rentArrears: 88, evicted: true, homeless: true }) });
    expect(offerBlocker(me(inGame(player, "home")), findOffer("home", "rest")!)).toBe("not_resident");
    expect(offerBlocker(me(inGame(player, "home")), findOffer("home", "pay_rent")!)).toBe("not_resident");
    const { player: after, report } = maintain(player);
    expect(report.homelessHealth).toBe(-balance.rent.eviction.homelessHealth);
    expect(report).toMatchObject({ rentPaid: 0, rentLate: false });
    expect(after.cash).toBe(500);
    expect(after.housing).toMatchObject({ homeless: true, rentDueIn: balance.rent.everyWeeks });
    expect(maintenanceLines(report).join(" ")).toMatch(/Sem-teto: Saúde −2/);
  });

  it("a carta do aluguel não abre para quem está sem-teto", () => {
    const state = patch(fresh(1), homeless({ housing: housing("couch", 2, { rentArrears: 88, evicted: true, homeless: true }) }), 0);
    const next = endWeek(state);
    expect(me(next, 0).housing).toMatchObject({ rentDueIn: 1, rentNotice: false, homeless: true });
  });

  it("ao quitar o aluguel em aberto volta para o Quarto, com o relógio do aluguel seguindo", () => {
    const back = me(step(inGame(homeless({ cash: 120 }), "banco"), REPAY(88)).state);
    expect(back).toMatchObject({ cash: 32, debt: 0 });
    expect(back.housing).toMatchObject({ tier: "couch", homeless: false, evicted: false, rentArrears: 0, rentDueIn: 2 });
    expect(offerBlocker(me(inGame(back, "home")), findOffer("home", "rest")!)).toBeNull();
  });

  it("o aluguel em aberto nunca passa da dívida (juros não entram nele)", () => {
    const player = homeless({ debt: 120, cash: 120 });
    const paid = me(step(inGame(player, "banco"), REPAY(40)).state);
    expect(paid.housing.rentArrears).toBe(48);
    const rest = me(step(inGame(paid, "banco"), REPAY(48)).state);
    expect(rest).toMatchObject({ debt: 32 });
    expect(rest.housing).toMatchObject({ homeless: false, rentArrears: 0 });
  });
});

describe("rede de segurança", () => {
  it("descansar na praça: grátis, 2 h, Saúde +1, Estresse −3, também para o sem-teto", () => {
    const state = inGame(homeless({ health: 50, stress: 40, cash: 0 }), "parque");
    const result = step(state, { type: "DoAction", placeId: "parque", actionId: "rest_park" });
    expect(result.events[0]).toMatchObject({ type: "ActionDone", hours: 2, deltas: { money: 0, health: 1, stress: -3 } });
  });

  it("bico na feira: 2 h, +$15, Estresse +2, uma vez por semana (volta na semana seguinte)", () => {
    const GIG: Action = { type: "DoAction", placeId: "mercado", actionId: "odd_job" };
    const state = inGame(base({ cash: 0, stress: 20 }), "mercado");
    const once = step(state, GIG);
    expect(once.events[0]).toMatchObject({ type: "ActionDone", hours: 2, deltas: { money: 15, stress: 2 } });
    expect(me(once.state).gigsThisWeek).toBe(1);
    expect(step(once.state, GIG).events[0]).toMatchObject({ reason: "weekly_limit" });
    const nextWeek = endWeek(once.state);
    expect(me(nextWeek, 0).gigsThisWeek).toBe(0);
    expect(step(at(nextWeek, "mercado"), GIG).events[0]).toMatchObject({ type: "ActionDone" });
  });

  it("emprego nível 1 sem requisito: sem-teto, com Educação 0 e roupa gasta, consegue Atendente e Repositor", () => {
    for (const jobId of ["atendente", "repositor"]) {
      const state = inGame(homeless({ education: 0, clothes: 0, cash: 0 }), "agencia");
      const result = step(state, { type: "DoAction", placeId: "agencia", actionId: "apply_job", params: { jobId } });
      expect(result.events[0], jobId).toMatchObject({ type: "ActionDone" });
      expect(me(result.state).job?.jobId).toBe(jobId);
    }
  });
});

describe("bots e o despejo", () => {
  it("na semana de graça, com dinheiro, o bot vai ao banco e quita (saca o que faltar na mão)", () => {
    const far = { ...fresh(1), turn: 1 };
    const bot = (fields: Partial<PlayerState>, placeId: string) => at(patch(far, noticed(fields), 1), placeId, {}, 60);
    expect(arrearsMove(bot({ cash: 100 }, "home"))).toMatchObject({ type: "Walk", to: "banco" });
    expect(arrearsMove(bot({ cash: 100 }, "banco"))).toEqual({ type: "Bank", op: "repay", amount: 88 });
    expect(arrearsMove(bot({ cash: 20, bank: 100 }, "banco"))).toEqual({ type: "Bank", op: "withdraw", amount: 68 });
    expect(botChoose(bot({ cash: 100, profile: "bot_zen" }, "banco")).action).toEqual({ type: "Bank", op: "repay", amount: 88 });
  });

  it("sem dinheiro, renegocia (uma vez); depois disso, só busca dinheiro", () => {
    const far = { ...fresh(1), turn: 1 };
    const bot = (fields: Partial<PlayerState>, placeId: string) => at(patch(far, noticed(fields), 1), placeId, {}, 60);
    expect(arrearsMove(bot({ cash: 0 }, "banco"))).toEqual(RENEGOTIATE);
    expect(arrearsMove(bot({ cash: 0 }, "home"))).toMatchObject({ type: "Walk", to: "banco" });
    expect(arrearsMove(bot({ cash: 0, renegotiations: 1 }, "banco"))).toBeNull();
    const choice = botChoose(bot({ cash: 0, renegotiations: 1, profile: "bot_zen" }, "mercado")).action;
    expect(choice).toMatchObject({ type: "DoAction", actionId: "odd_job" });
  });
});

describe("bots com dívida", () => {
  const zen = { money: 10, health: 7, education: 4, happiness: 10, stress: 9 };

  it("com dívida, o dinheiro pesa ao menos o mínimo do conteúdo; sem dívida, o perfil de sempre", () => {
    expect(adjustWeights(zen, base({ debt: 30 }), 1).money).toBe(balance.bots.debt.moneyWeight);
    expect(adjustWeights(zen, base({ debt: 0 }), 1).money).toBe(10);
  });

  it("com os juros congelados, leva a sobra ao banco de qualquer distância; sem congelamento, só quita de longe se for tudo", () => {
    const far = { ...fresh(1), turn: 1 };
    const bot = (fields: Partial<PlayerState>) => at(patch(far, base({ mealsThisWeek: 3, ...fields }), 1), "home", {}, 60);
    expect(bankMove(bot({ debt: 80, cash: 50, interestFreeWeeks: 2 }))).toMatchObject({ type: "Walk", to: "banco" });
    expect(bankMove(bot({ debt: 80, cash: 50, interestFreeWeeks: 0 }))).toBeNull();
    expect(bankMove(bot({ debt: 30, cash: 50, interestFreeWeeks: 0 }))).toMatchObject({ type: "Walk", to: "banco" });
    const atBank = at(patch(far, base({ mealsThisWeek: 3, debt: 80, cash: 50, interestFreeWeeks: 2 }), 1), "banco", {}, 60);
    expect(bankMove(atBank)).toEqual({ type: "Bank", op: "repay", amount: 50 });
  });
});
