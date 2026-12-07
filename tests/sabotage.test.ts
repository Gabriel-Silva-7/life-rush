import { describe, expect, it } from "vitest";
import map from "../content/map.json";
import sabotageData from "../content/sabotage.json";
import {
  botPaysFine, botPrankEffects, botPrankOrder, botPrankPlan, overusedPranks, botWantsInsurance, closablePlaces, emptyPrank, findOffer, isolatedLeader, legalActions, offerBlocker, openPrankWeek,
  prankById, prankIds, prankMove, prankPrice, prankShop, prankWeekBlocker, protectedPlaces, rankPlayers, step, travelQuote, viewFor,
} from "../rules";
import type { GameState, PlayerState, PrankHit, PrankState } from "../rules";
import { at, endWeek, fresh, me, patch } from "./helpers";

const prank = (fields: Partial<PrankState> = {}): PrankState => ({ ...emptyPrank(), ...fields });
const hit = (fields: Partial<PrankHit> = {}): PrankHit => ({ week: 3, from: 1, to: 0, effect: "trote", placeId: null, price: 15, blocked: false, leader: false, ...fields });
const send = (target: number, effect: string, placeId?: string) => ({ type: "Prank" as const, effect, target, ...(placeId ? { placeId } : {}) });

/** Deixa o jogador `index` bem à frente no placar (Educação, Saúde, Felicidade e dinheiro no alto). */
const ahead = (state: GameState, index: number, extra: Partial<PlayerState> = {}): GameState =>
  patch(state, { education: 100, health: 100, happiness: 100, cash: 900, ...extra }, index);

/** Partida na semana dada com o jogador 0 na Banca, com dinheiro, e os alvos 1 e 2 à frente dele (preço sem dobro). */
function counter(week = 4, fields: Partial<PlayerState> = {}): GameState {
  let state = at({ ...fresh(), week }, "terminal", { cash: 400, ...fields });
  state = patch(state, { education: 60, cash: 150 }, 1);
  state = patch(state, { education: 60, cash: 150 }, 2);
  return state;
}

/** Fecha a semana (todos encerram) e devolve a seguinte, com o jogador do turno trocado para `turn`. */
const nextWeek = (state: GameState, turn = 0): GameState => ({ ...endWeek(state), turn });

describe("sabotagem: conteúdo", () => {
  it("seis pegadinhas com os preços da decisão, e o seguro a $40 e 1 h", () => {
    expect(prankIds).toEqual(["trote", "chiclete", "lentidao", "multa", "mao_leve", "fechar"]);
    expect(prankIds.map((id) => prankById(id)!.price)).toEqual([15, 20, 40, 30, 30, 45]);
    expect(sabotageData.insurance).toMatchObject({ price: 40, hours: 1 });
    expect(sabotageData.counter).toMatchObject({ placeId: "terminal", hours: 1, buyerStress: 3 });
  });

  it("os lugares protegidos existem no mapa e incluem casa, comida, banco, agência, clínica e praça", () => {
    const ids = map.places.map((place) => place.id);
    for (const id of protectedPlaces) expect(ids).toContain(id);
    expect(protectedPlaces).toEqual(expect.arrayContaining(["home", "cobertura", "agencia", "banco", "mercado", "fastfood", "padaria", "cafe", "clinica", "parque"]));
  });
});

describe("sabotagem: compra na Banca", () => {
  it("no Terminal: 1 h, o preço da mão e Estresse +3; fica no histórico dos dois", () => {
    const state = counter();
    const result = step(state, send(1, "trote"));
    expect(result.events[0]).toMatchObject({ type: "PrankSent", player: 0, target: 1, effect: "trote", price: 15, hours: 1, blocked: false });
    const buyer = me(result.state);
    expect([buyer.cash, buyer.hours, buyer.stress]).toEqual([385, 59, me(state).stress + 3]);
    expect(buyer.prank.sent).toEqual([hit({ week: 4, from: 0, to: 1, price: 15 })]);
    expect(result.state.players[1].prank.received).toEqual([hit({ week: 4, from: 0, to: 1, price: 15 })]);
    expect(buyer.prank.spent).toBe(15);
  });

  it("fora do Terminal é recusado sem mudar nada; o próprio jogador não é alvo", () => {
    const away = at(counter(), "home");
    const result = step(away, send(1, "trote"));
    expect(result.events[0]).toMatchObject({ type: "PrankRejected", reason: "wrong_place" });
    expect(result.state).toBe(away);
    expect(step(counter(), send(0, "trote")).events[0]).toMatchObject({ reason: "bad_target" });
    expect(step(counter(), send(9, "trote")).events[0]).toMatchObject({ reason: "bad_target" });
    expect(step(counter(), send(1, "bomba")).events[0]).toMatchObject({ reason: "unknown_prank" });
  });

  it("sem dinheiro ou sem horas é recusado", () => {
    expect(step(counter(4, { cash: 10 }), send(1, "trote")).events[0]).toMatchObject({ reason: "insufficient_money" });
    expect(step(counter(4, {}), send(1, "trote")).events[0]).toMatchObject({ type: "PrankSent" });
    expect(step(at(counter(), "terminal", {}, 0), send(1, "trote")).events[0]).toMatchObject({ reason: "insufficient_hours" });
    expect(step(counter(4, { debt: 200 }), send(1, "trote")).events[0]).toMatchObject({ reason: "debt_limit" });
  });

  it("as compras válidas aparecem nas ações legais só na Banca", () => {
    const legal = legalActions(counter());
    expect(legal).toContainEqual(send(1, "trote"));
    expect(legal).toContainEqual(send(2, "fechar", "universidade"));
    expect(legal).toContainEqual({ type: "BuyInsurance" });
    expect(legalActions(at(counter(), "home")).some((action) => action.type === "Prank" || action.type === "BuyInsurance")).toBe(false);
  });
});

describe("sabotagem: quando vale", () => {
  it("nada muda na semana da compra; o efeito vale a semana seguinte inteira do alvo e some na outra", () => {
    let state = step(counter(), send(1, "lentidao")).state;
    expect(state.players[1].prank.active).toBeNull();
    state = nextWeek(state, 1);
    expect(state.week).toBe(5);
    expect(state.players[1].prank.active).toMatchObject({ effect: "lentidao", from: 0, hoursLeft: 4 });
    state = nextWeek(state, 1);
    expect(state.players[1].prank.active).toBeNull();
  });

  it("o alvo que joga antes de quem comprou também só sente na semana seguinte", () => {
    let state = { ...counter(), turn: 2 };
    state = at(state, "terminal", { cash: 400 });
    state = ahead(state, 0, { placeId: "home" });
    state = step(state, send(0, "trote")).state;
    expect(state.players[0].prank.notices).toEqual([]);
    const stress = state.players[0].stress;
    const after = openPrankWeek(state.players[0], 5);
    expect(after.stress).toBe(stress + 8);
  });
});

describe("sabotagem: efeitos", () => {
  const target = (fields: Partial<PlayerState> = {}) => ({ ...fresh().players[0], placeId: "home", cash: 100, bank: 50, stress: 20, ...fields });

  it("Trote no celular: Estresse +8 na abertura, com a carta de quem mandou", () => {
    const opened = openPrankWeek({ ...target(), prank: prank({ received: [hit({ week: 4 })] }) }, 5);
    expect(opened.stress).toBe(28);
    expect(opened.prank.notices).toEqual([{ hit: hit({ week: 4 }), lost: { money: 0, hours: 0, stress: 8 } }]);
    expect(opened.prank.lost.stress).toBe(8);
  });

  it("Mão leve: perde floor(30%) da mão até $40, nunca do banco, e o dinheiro some", () => {
    const small = openPrankWeek({ ...target({ cash: 77 }), prank: prank({ received: [hit({ week: 4, effect: "mao_leve" })] }) }, 5);
    expect([small.cash, small.bank]).toEqual([77 - 23, 50]);
    const big = openPrankWeek({ ...target({ cash: 500 }), prank: prank({ received: [hit({ week: 4, effect: "mao_leve" })] }) }, 5);
    expect(big.cash).toBe(460);
    expect(big.prank.notices[0].lost.money).toBe(40);
    // Quem mandou não recebe nada.
    let state = step(counter(), send(1, "mao_leve")).state;
    const cash = state.players[0].cash;
    state = nextWeek(state, 1);
    expect(state.players[0].cash).toBeLessThanOrEqual(cash);
  });

  it("Mão leve só com $20 ou mais em mão do alvo na compra", () => {
    const state = patch(counter(), { cash: 19 }, 1);
    expect(step(state, send(1, "mao_leve")).events[0]).toMatchObject({ reason: "target_broke" });
    expect(step(patch(counter(), { cash: 20 }, 1), send(1, "mao_leve")).events[0]).toMatchObject({ type: "PrankSent" });
  });

  it("Chiclete no tênis: as 2 primeiras viagens, em qualquer modo, custam +1 h", () => {
    let state = at({ ...fresh(), week: 5 }, "home", { cash: 100, prank: prank({ active: { effect: "chiclete", from: 1, placeId: null, tripsLeft: 2, hoursLeft: 0 } }) });
    let result = step(state, { type: "Walk", to: "terminal", mode: "bus" });
    expect(result.events[0]).toMatchObject({ type: "Walked", hours: 3, prankHours: 1 });
    state = result.state;
    result = step(state, { type: "Walk", to: "academia" });
    expect(result.events[0]).toMatchObject({ type: "Walked", hours: 2, prankHours: 1 });
    state = result.state;
    result = step(state, { type: "Walk", to: "terminal" });
    expect(result.events[0]).toMatchObject({ type: "Walked", hours: 1 });
    expect(me(result.state).prank.lost.hours).toBe(2);
  });

  it("Lentidão: +1 h em cada viagem a pé, até +4 h; ônibus e carro escapam", () => {
    let state = at({ ...fresh(), week: 5 }, "home", { cash: 100, transport: { car: true, ticket: false, pass: 0 }, prank: prank({ active: { effect: "lentidao", from: 1, placeId: null, tripsLeft: 0, hoursLeft: 4 } }) });
    expect(step(state, { type: "Walk", to: "terminal", mode: "bus" }).events[0]).not.toHaveProperty("prankHours");
    expect(step(state, { type: "Walk", to: "terminal", mode: "car" }).events[0]).not.toHaveProperty("prankHours");
    const hops = ["cafe", "padaria", "cafe", "padaria", "cafe"];
    const extra: number[] = [];
    for (const to of hops) {
      const result = step(state, { type: "Walk", to });
      extra.push((result.events[0] as { prankHours?: number }).prankHours ?? 0);
      state = result.state;
    }
    expect(extra).toEqual([1, 1, 1, 1, 0]);
    expect(me(state).prank.lost.hours).toBe(4);
  });

  it("Chiclete e Lentidão juntos não se somam: vale o maior", async () => {
    const { prankTripExtra } = await import("../rules");
    const both = [
      { effect: "chiclete" as const, from: 1, placeId: null, tripsLeft: 2, hoursLeft: 0 },
      { effect: "lentidao" as const, from: 2, placeId: null, tripsLeft: 0, hoursLeft: 4 },
    ];
    expect(prankTripExtra(both, "foot")).toBe(1);
    expect(prankTripExtra(both, "bus")).toBe(1);
  });

  it("Multa-surpresa: trava o turno até decidir; pagar sai da mão, do banco e vira dívida; contestar tira 2 h", () => {
    const fined = openPrankWeek({ ...target({ cash: 10, bank: 5, debt: 0 }), prank: prank({ received: [hit({ week: 4, effect: "multa" })] }) }, 5);
    expect(fined.prank.fineDue).toBe(true);
    const state = patch({ ...fresh(), week: 5 }, fined, 0);
    expect(step(state, { type: "Walk", to: "cafe" }).events[0]).toMatchObject({ reason: "event_pending" });
    expect(step(state, { type: "EndWeek" }).events[0]).toMatchObject({ reason: "event_pending" });
    expect(legalActions(state)).toEqual([{ type: "ResolveFine", pay: true }, { type: "ResolveFine", pay: false }]);
    expect(viewFor(state, 0).canAct).toBe(false);
    const paid = step(state, { type: "ResolveFine", pay: true });
    expect(paid.events[0]).toMatchObject({ type: "FineResolved", paid: 25, hours: 0 });
    expect([me(paid.state).cash, me(paid.state).bank, me(paid.state).debt]).toEqual([0, 0, 10]);
    const contested = step(state, { type: "ResolveFine", pay: false });
    expect(contested.events[0]).toMatchObject({ type: "FineResolved", paid: 0, hours: 2 });
    expect(me(contested.state).hours).toBe(me(state).hours - 2);
    expect(step(contested.state, { type: "ResolveFine", pay: true }).events[0]).toMatchObject({ type: "FineRejected", reason: "no_fine" });
  });

  it("Fechar lugar: o alvo não entra nem usa o lugar na semana; o lugar escolhido aparece na carta", () => {
    let state = step(counter(), send(1, "fechar", "academia")).state;
    state = nextWeek(state, 1);
    state = at(state, "terminal", { cash: 100 });
    const actor = me(state);
    expect(actor.prank.active).toMatchObject({ effect: "fechar", placeId: "academia" });
    expect(step(state, { type: "Walk", to: "academia" }).events[0]).toMatchObject({ type: "WalkRejected", reason: "place_closed" });
    expect(offerBlocker({ ...actor, placeId: "academia" }, findOffer("academia", "train")!, state.week)).toBe("place_closed");
    expect(step(state, { type: "Walk", to: "universidade" }).events[0]).toMatchObject({ type: "Walked" });
    // Para os outros, o lugar segue aberto.
    expect(travelQuote(state.players[2], "normal", map.places.find((p) => p.id === "terminal")!, map.places.find((p) => p.id === "academia")!).blocker).toBeNull();
  });
});

describe("sabotagem: lugares que nunca fecham e ações obrigatórias", () => {
  it("casa, comida, banco, agência, clínica, praça e o trabalho do alvo são recusados", () => {
    for (const placeId of protectedPlaces) expect(step(counter(), send(1, "fechar", placeId)).events[0]).toMatchObject({ reason: "place_protected" });
    const working = patch(counter(), { job: { jobId: "instrutor", xp: 0, promoted: false } }, 1);
    const gym = map.places.find((place) => place.id === "academia")!.id;
    expect(closablePlaces(working.players[1])).not.toContain(gym);
    expect(step(working, send(1, "fechar", gym)).events[0]).toMatchObject({ reason: "place_protected" });
    expect(step(counter(), send(1, "fechar")).events[0]).toMatchObject({ reason: "need_place" });
    expect(step(counter(), send(1, "fechar", "lua")).events[0]).toMatchObject({ reason: "need_place" });
  });

  it("contratado no lugar fechado depois da compra: trabalhar ali nunca é impedido", () => {
    const active = { effect: "fechar" as const, from: 1, placeId: "academia", tripsLeft: 0, hoursLeft: 0 };
    const state = at({ ...fresh(), week: 5 }, "terminal", { job: { jobId: "instrutor", xp: 0, promoted: false }, prank: prank({ active }) });
    expect(step(state, { type: "Walk", to: "academia" }).events[0]).toMatchObject({ type: "Walked" });
    const there = at(state, "academia");
    expect(offerBlocker(me(there), findOffer("academia", "work_shift", "instrutor")!, 5)).toBeNull();
  });

  it("comer, dormir e trabalhar no próprio emprego nunca ficam impedidos por nenhuma pegadinha", () => {
    // Nenhum lugar com comida ou descanso pode ser fechado.
    const essentials = ["home", "cobertura", "fastfood", "mercado"];
    for (const id of essentials) expect(closablePlaces(fresh().players[1])).not.toContain(id);
    // Mesmo um lugar fechado por dado forçado deixa comer e dormir.
    for (const [placeId, actionId] of [["fastfood", "eat_fast"], ["home", "rest"]] as const) {
      const state = at({ ...fresh(), week: 5 }, placeId, { cash: 100, prank: prank({ active: { effect: "fechar", from: 1, placeId, tripsLeft: 0, hoursLeft: 0 } }) });
      expect(offerBlocker(me(state), findOffer(placeId, actionId)!, 5)).toBeNull();
    }
    // O aluguel é cobrado na virada, do banco e da mão, sem depender de lugar; o banco também nunca fecha.
    expect(protectedPlaces).toContain("banco");
  });
});

describe("sabotagem: limites contra abuso", () => {
  it("1. cada jogador manda no máximo 1 por semana", () => {
    const state = step(counter(), send(1, "trote")).state;
    expect(step(state, send(2, "trote")).events[0]).toMatchObject({ reason: "already_sent" });
  });

  it("2. cada jogador recebe no máximo 1 por semana (alvo já recebeu)", () => {
    let state = step(counter(), send(1, "trote")).state;
    state = at({ ...state, turn: 2 }, "terminal", { cash: 400 });
    expect(step(state, send(1, "chiclete")).events[0]).toMatchObject({ reason: "target_hit" });
  });

  it("3. sem repetir alvo em semanas seguidas; depois de uma semana de folga pode de novo", () => {
    let state = step(counter(), send(1, "trote")).state;
    state = at(nextWeek(state), "terminal", { cash: 400 });
    expect(step(state, send(1, "trote")).events[0]).toMatchObject({ reason: "same_target" });
    expect(step(state, send(2, "trote")).events[0]).toMatchObject({ type: "PrankSent" });
    state = at(nextWeek(step(state, send(2, "trote")).state), "terminal", { cash: 400 });
    expect(step(state, send(1, "trote")).events[0]).toMatchObject({ type: "PrankSent" });
  });

  it("4. líder isolado pode ser alvo em no máximo 2 semanas seguidas; na 3ª fica imune", () => {
    let state = ahead(counter(6), 1, { cash: 3000 });
    expect(isolatedLeader(state.players)).toBe(1);
    const leaderHits = [hit({ week: 4, from: 2, to: 1, leader: true }), hit({ week: 5, from: 3, to: 1, leader: true })];
    state = patch(state, { prank: prank({ received: leaderHits }) }, 1);
    expect(step(state, send(1, "trote")).events[0]).toMatchObject({ reason: "leader_immune" });
    // Sem a semana anterior como alvo, a sequência zera.
    state = patch(state, { prank: prank({ received: [leaderHits[0]] }) }, 1);
    const sent = step(state, send(1, "trote"));
    expect(sent.events[0]).toMatchObject({ type: "PrankSent" });
    expect(sent.state.players[1].prank.received.at(-1)!.leader).toBe(true);
    // Sem vantagem de 20 pontos, não há líder isolado nem imunidade.
    expect(isolatedLeader(counter().players)).toBeNull();
  });

  it("5. custo crescente: +$10 por pegadinha já mandada na partida", () => {
    const state = patch(counter(), { prank: prank({ sent: [hit({ week: 1, from: 0, to: 2 }), hit({ week: 2, from: 0, to: 3 })] }) });
    expect(prankPrice(state.players, 0, 1, "trote")).toBe(35);
    expect(step(state, send(1, "trote")).events[0]).toMatchObject({ price: 35 });
  });

  it("6. contra quem está atrás no placar o preço dobra", () => {
    const state = ahead(counter(), 0);
    expect(rankPlayers(state.players).ranking[0].player).toBe(0);
    expect(prankPrice(state.players, 0, 1, "trote")).toBe(30);
    expect(prankPrice(state.players, 0, 1, "lentidao")).toBe(80);
  });

  it("papel com desconto (Agitador): −$10 no preço final", () => {
    const state = patch(counter(), { role: { ...me(counter()).role, id: "agitador" } });
    expect(prankPrice(state.players, 0, 1, "trote")).toBe(5);
    expect(prankPrice(state.players, 0, 1, "fechar")).toBe(35);
  });

  it("7. a tentativa barrada pelo seguro conta no limite semanal dos dois", () => {
    let state = patch(counter(), { prank: prank({ insured: true }) }, 1);
    state = step(state, send(1, "trote")).state;
    expect(step(state, send(2, "trote")).events[0]).toMatchObject({ reason: "already_sent" });
    state = at({ ...state, turn: 2 }, "terminal", { cash: 400 });
    expect(step(state, send(1, "trote")).events[0]).toMatchObject({ reason: "target_hit" });
  });
});

describe("sabotagem: seguro", () => {
  it("$40 e 1 h na Banca; um por vez", () => {
    const result = step(counter(), { type: "BuyInsurance" });
    expect(result.events[0]).toMatchObject({ type: "InsuranceBought", price: 40, hours: 1 });
    expect(me(result.state).prank.insured).toBe(true);
    expect(step(result.state, { type: "BuyInsurance" }).events[0]).toMatchObject({ type: "InsuranceRejected", reason: "insured" });
  });

  it("barra a próxima pegadinha e é consumido; quem mandou paga mesmo assim; o alvo recebe a carta do seguro", () => {
    let state = patch(counter(), { prank: prank({ insured: true }) }, 1);
    const result = step(state, send(1, "trote"));
    expect(result.events[0]).toMatchObject({ type: "PrankSent", blocked: true, price: 15 });
    expect(me(result.state).cash).toBe(385);
    expect(result.state.players[1].prank.insured).toBe(false);
    const control = nextWeek(patch(state, { prank: prank() }, 1), 1);
    state = nextWeek(result.state, 1);
    expect(state.players[1].prank.active).toBeNull();
    expect(state.players[1].prank.notices).toEqual([{ hit: hit({ week: 4, from: 0, to: 1, blocked: true }), lost: { money: 0, hours: 0, stress: 0 } }]);
    expect(state.players[1].prank.lost).toEqual({ money: 0, hours: 0, stress: 0 });
    expect(state.players[1].stress).toBe(control.players[1].stress);
    expect(state.players[1].cash).toBe(control.players[1].cash);
  });

  it("as cartas somem quando o jogador as dispensa", () => {
    const state = patch({ ...fresh(), week: 5 }, { prank: prank({ notices: [{ hit: hit(), lost: { money: 0, hours: 0, stress: 8 } }] }) });
    const result = step(state, { type: "DismissPranks" });
    expect(result.events[0]).toMatchObject({ type: "PranksDismissed" });
    expect(me(result.state).prank.notices).toEqual([]);
    expect(step(result.state, { type: "DismissPranks" }).events).toEqual([]);
  });
});

describe("sabotagem: semanas finais (lidas do total de semanas)", () => {
  it("Fechar lugar não é vendido nas semanas 11 e 12; nada é vendido na 12, nem o seguro", () => {
    expect(step(counter(10), send(1, "fechar", "academia")).events[0]).toMatchObject({ type: "PrankSent" });
    expect(step(counter(11), send(1, "fechar", "academia")).events[0]).toMatchObject({ reason: "close_late" });
    expect(step(counter(11), send(1, "trote")).events[0]).toMatchObject({ type: "PrankSent" });
    expect(step(counter(12), send(1, "trote")).events[0]).toMatchObject({ reason: "shop_closed" });
    expect(step(counter(12), { type: "BuyInsurance" }).events[0]).toMatchObject({ reason: "shop_closed" });
  });

  it("a conta usa o total de semanas da partida", () => {
    expect(prankWeekBlocker("fechar", 6, 8)).toBe(null);
    expect(prankWeekBlocker("fechar", 7, 8)).toBe("close_late");
    expect(prankWeekBlocker("trote", 7, 8)).toBe(null);
    expect(prankWeekBlocker("insurance", 8, 8)).toBe("shop_closed");
  });
});

describe("sabotagem: a Banca na vista", () => {
  it("preço final e motivo por alvo; o seguro com o estado", () => {
    const state = patch(ahead(counter(), 0), { cash: 10 }, 2);
    const shop = viewFor(state, 0).prankShop!;
    const row = shop.targets.find((target) => target.target === 2)!;
    expect(row.behind).toBe(true);
    expect(row.effects.find((effect) => effect.id === "trote")).toEqual({ id: "trote", price: 30, blocker: null });
    expect(row.effects.find((effect) => effect.id === "mao_leve")!.blocker).toBe("target_broke");
    expect(row.places).not.toContain("home");
    expect(shop.insurance).toEqual({ price: 40, blocker: null, insured: false });
    expect(viewFor(state, 1).prankShop).toBeNull();
    expect(prankShop(state, 0).targets.map((target) => target.target)).toEqual([1, 2, 3]);
  });
});

describe("sabotagem: bots", () => {
  /** Estado de bot na semana dada: o jogador 1 (bot) com dinheiro e alvos possíveis. */
  function botState(week: number, cash = 400): GameState {
    let state = { ...counter(week), turn: 1 };
    state = patch(state, { cash, placeId: "terminal" }, 1);
    return state;
  }
  /** Primeira semana (até 60 tentativas trocando o começo da semana) em que a amostra estável do bot dá compra. */
  function withRoll(week: number, wants: boolean): GameState {
    for (let k = 0; k < 400; k++) {
      const state = patch(botState(week), { weekStart: { ...me(botState(week), 1).weekStart, money: k } }, 1);
      if ((botPrankPlan(state, 1, "bot_grana") !== null) === wants) return state;
    }
    throw new Error("amostra não encontrada");
  }

  it("nunca antes da semana 3 nem com menos de $80 em mão", () => {
    for (let k = 0; k < 200; k++) {
      const early = patch(botState(2), { weekStart: { ...me(botState(2), 1).weekStart, money: k } }, 1);
      expect(botPrankPlan(early, 1, "bot_grana")).toBeNull();
    }
    const poor = patch(withRoll(5, true), { cash: 79 }, 1);
    expect(botPrankPlan(poor, 1, "bot_grana")).toBeNull();
    expect(botPrankPlan(patch(withRoll(5, true), { cash: 80 }, 1), 1, "bot_grana")).not.toBeNull();
  });

  it("chance perto de 35% por semana, estável dentro da semana", () => {
    let yes = 0;
    const n = 2000;
    for (let k = 0; k < n; k++) {
      const state = patch(botState(5), { weekStart: { ...me(botState(5), 1).weekStart, money: k * 7 } }, 1);
      if (botPrankPlan(state, 1, "bot_estudo") !== null) yes++;
      expect(botPrankPlan(state, 1, "bot_estudo")).toEqual(botPrankPlan({ ...state, rngState: state.rngState + 1 }, 1, "bot_estudo"));
    }
    expect(sabotageData.bots.chanceBps).toBe(3500);
    expect(yes / n).toBeGreaterThan(0.3);
    expect(yes / n).toBeLessThan(0.4);
  });

  it("alvo: o líder do placar (fora o próprio bot); se os limites barram, o 2º", () => {
    let state = ahead(withRoll(5, true), 3);
    const plan = botPrankPlan(state, 1, "bot_zen");
    if (plan?.effect !== "fechar") expect(plan).toMatchObject({ target: 3 });
    state = patch(state, { prank: prank({ received: [hit({ week: 5, from: 2, to: 3 })] }) }, 3);
    expect(botPrankPlan(state, 1, "bot_zen")?.target).not.toBe(3);
  });

  it("efeito pelo perfil (1ª opção, senão a 2ª); fora da tabela, sorteio entre as 1ªs opções dos três", () => {
    const state = withRoll(5, true);
    expect(botPrankEffects(state, 1, "bot_grana")).toEqual(["mao_leve", "multa"]);
    expect(botPrankEffects(state, 1, "bot_estudo")).toEqual(["lentidao", "multa"]);
    expect(botPrankEffects(state, 1, "bot_zen")).toEqual(["chiclete", "trote"]);
    const drawn = new Set<string>();
    for (let k = 0; k < 60; k++) {
      const other = botPrankEffects(patch(state, { weekStart: { ...me(state, 1).weekStart, money: k } }, 1), 1, "equilibrado");
      expect([["mao_leve", "multa"], ["lentidao", "multa"], ["chiclete", "trote"]]).toContainEqual(other);
      drawn.add(other[0]);
    }
    expect([...drawn].sort()).toEqual(["chiclete", "lentidao", "mao_leve"]);
  });

  it("Estudo: sem Lentidão nos 30% da mão, vai de Multa-surpresa, nunca de Chiclete", () => {
    let multa = 0;
    for (let cash = 80; cash <= 400; cash += 5) {
      const plan = botPrankPlan(patch(withRoll(5, true), { cash }, 1), 1, "bot_estudo");
      if (!plan || plan.effect === "fechar") continue;
      expect(["lentidao", "multa"], `mão ${cash}`).toContain(plan.effect);
      if (plan.effect === "multa") multa++;
    }
    expect(multa).toBeGreaterThan(0);
  });

  it("preço final até 30% da mão", () => {
    const state = patch(withRoll(5, true), { cash: 100 }, 1);
    const plan = botPrankPlan(state, 1, "bot_estudo");
    if (plan) expect(plan.price).toBeLessThanOrEqual(30);
    expect(sabotageData.bots.maxShareBps).toBe(3000);
  });

  it("efeito com 30% ou mais das compras da partida passa para o fim da lista; abaixo disso, a ordem do perfil", () => {
    expect(sabotageData.bots.overusedShareBps).toBe(3000);
    const state = withRoll(5, true);
    const sent = (effects: readonly string[]) =>
      patch(state, { prank: prank({ sent: effects.map((effect, k) => hit({ week: 3 + (k % 2), from: 2, to: 0, effect: effect as PrankHit["effect"] })) }) }, 2);
    // 2 de 5 chicletes (40%): o Zen passa para o Trote
    const heavy = sent(["chiclete", "chiclete", "trote", "multa", "mao_leve"]);
    expect(overusedPranks(heavy)).toEqual(new Set(["chiclete"]));
    expect(botPrankOrder(heavy, ["chiclete", "trote"])).toEqual(["trote", "chiclete"]);
    // 3 de 10 (30%): já conta como muito usado
    expect(overusedPranks(sent(["chiclete", "chiclete", "chiclete", "trote", "trote", "multa", "multa", "mao_leve", "mao_leve", "lentidao"]))).toEqual(new Set(["chiclete"]));
    // 1 de 4 (25%): segue a ordem do perfil
    const light = sent(["chiclete", "trote", "multa", "mao_leve"]);
    expect(overusedPranks(light).size).toBe(0);
    expect(botPrankOrder(light, ["chiclete", "trote"])).toEqual(["chiclete", "trote"]);
    // os dois muito usados: a ordem do perfil
    const both = sent(["chiclete", "trote"]);
    expect(botPrankOrder(both, ["chiclete", "trote"])).toEqual(["chiclete", "trote"]);
    // a compra do bot segue a nova ordem
    const plan = botPrankPlan(patch(heavy, { cash: 400 }, 1), 1, "bot_zen");
    if (plan && plan.effect !== "fechar") expect(plan.effect).toBe("trote");
  });

  it("na Banca o bot compra; fora dela vai até lá; com a opção de base, nunca", () => {
    const state = withRoll(5, true);
    const move = prankMove(state, "bot_grana");
    expect(move?.type).toBe("Prank");
    expect(step(state, move!).events[0]).toMatchObject({ type: "PrankSent", player: 1 });
    const away = patch(state, { placeId: "home" }, 1);
    expect(prankMove(away, "bot_grana")).toMatchObject({ type: "Walk", to: "terminal" });
    expect(prankMove(state, "bot_grana", { pranks: false })).toBeNull();
  });

  it("seguro depois de ser alvo 2 vezes, com $80 em mão; paga a multa quando mão + banco cobrem", () => {
    const hits = [hit({ week: 3, to: 1, from: 0 }), hit({ week: 4, to: 1, from: 2 })];
    expect(botWantsInsurance(patch(botState(5), { prank: prank({ received: hits.slice(0, 1) }) }, 1), 1)).toBe(false);
    expect(botWantsInsurance(patch(botState(5), { prank: prank({ received: hits }) }, 1), 1)).toBe(true);
    expect(botWantsInsurance(patch(botState(5, 79), { prank: prank({ received: hits }) }, 1), 1)).toBe(false);
    expect(botWantsInsurance(patch(botState(12), { prank: prank({ received: hits }) }, 1), 1)).toBe(false);
    expect(botPaysFine({ cash: 10, bank: 15, prank: prank({ fineDue: true }) })).toBe(true);
    expect(botPaysFine({ cash: 10, bank: 14, prank: prank({ fineDue: true }) })).toBe(false);
  });

  it("Fechar lugar: o lugar permitido que o alvo mais visitou na semana anterior", async () => {
    const { mostVisitedClosable } = await import("../rules");
    const target = { ...fresh().players[2], prank: prank({ visits: { now: {}, prev: { home: 9, academia: 3, universidade: 2 } } }) };
    expect(mostVisitedClosable(target)).toBe("academia");
    expect(mostVisitedClosable({ ...target, job: { jobId: "instrutor", xp: 0, promoted: false } })).toBe("universidade");
  });
});
