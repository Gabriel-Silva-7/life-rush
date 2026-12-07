import { describe, expect, it } from "vitest";
import feedbackData from "../content/feedback.json";
import { bankOps, bankPlaceId, offerBlocker, offers, step } from "../rules";
import type { Action, BankOp, GameEvent, GameState, Offer, PlayerState } from "../rules";
import {
  actionFeedbackKind, feedbackActions, feedbackFor, feedbackForEvent, feedbackKinds, feedbackMs, feedbackTiming, MAX_FEEDBACK_MS,
} from "../viewkit/feedback";
import type { FeedbackGlyph } from "../viewkit/feedback";
import { cueFor, cueSeconds, recipes } from "../viewkit/sound";
import { at, endWeek, fresh, housing, patch } from "./helpers";

const HUMAN = 0;
const play = (state: GameState, action: Action) => step(state, { ...action, by: HUMAN });

const GLYPHS: readonly FeedbackGlyph[] = ["coins", "briefcase", "bite", "page", "confetti", "zzz", "bag", "key", "vaultIn", "vaultOut", "stamp", "shake", "spark"];

/** Um estado em que a oferta é legal para o humano (no lugar, com dinheiro, horas, emprego, bens e moradia certos). */
function readyFor(offer: Offer): GameState {
  const fields: Partial<PlayerState> = {
    cash: 500,
    debt: offer.renegotiate ? 50 : 0,
    health: 50,
    education: 60,
    happiness: 50,
    stress: 50,
    fridge: 4,
    equipment: { fridge: offer.unlock !== "fridge", bed: offer.unlock !== "bed", luxuryBed: false },
    job: offer.kind === "work" && offer.job ? { jobId: offer.job, xp: 0, promoted: false } : null,
    // Cuidar do pet na praça é para quem está sem-teto.
    housing: housing((offer.resident || offer.petCare) && offer.placeId === "cobertura" ? "nice" : offer.petCare && offer.placeId === "parque" ? "couch" : "cheap", offer.rent ? 1 : 4, offer.petCare && offer.placeId === "parque" ? { homeless: true, evicted: true } : {}),
    // Cuidar do pet pede um pet ainda não cuidado na semana.
    ...(offer.petCare ? { pet: { id: "gato", mood: 3, boughtWeek: 1, cared: false, footWalked: false, points: 0, gone: [] } } : {}),
  };
  return at(fresh(1), offer.placeId, fields, 60);
}

const actionOf = (offer: Offer): Action =>
  offer.kind === "apply" && offer.job
    ? { type: "DoAction", placeId: offer.placeId, actionId: offer.actionId, params: { jobId: offer.job } }
    : { type: "DoAction", placeId: offer.placeId, actionId: offer.actionId };

describe("mapeamento ação → efeito (content/feedback.json)", () => {
  it("toda ação do catálogo e dos empregos tem um efeito próprio (nenhuma cai no genérico)", () => {
    const ids = [...new Set(offers.map((offer) => offer.actionId))];
    expect(ids).toContain("work_shift");
    expect(ids).toContain("apply_job");
    for (const id of ids) {
      expect(feedbackActions[id], id).toBeDefined();
      expect(feedbackKinds[feedbackActions[id]], id).toBeDefined();
      expect(actionFeedbackKind(id)).not.toBe(feedbackData.fallback);
    }
    // E nada sobra no mapeamento: cada linha é de uma ação que existe.
    for (const id of Object.keys(feedbackActions)) expect(ids, id).toContain(id);
  });

  it("os efeitos pedidos: trabalho, comida, estudo, treino, descanso, compras e banco", () => {
    const expected: Record<string, string> = {
      work_shift: "work",
      eat_fast: "eat", cook: "eat",
      study: "study", culture: "study",
      train: "exercise", walk_park: "exercise",
      rest: "rest",
      buy_fridge: "buy", buy_bed: "buy", buy_luxury_bed: "buy", buy_car: "buy", buy_ticket: "buy", buy_pass: "buy",
      buy_food_small: "buy", buy_food: "buy", buy_food_big: "buy",
    };
    for (const [id, kind] of Object.entries(expected)) expect(actionFeedbackKind(id), id).toBe(kind);
    expect(feedbackKinds.work).toMatchObject({ glyph: "coins", sound: "register" });
    expect(feedbackKinds.eat).toMatchObject({ glyph: "bite", sound: "bite" });
    expect(feedbackKinds.study).toMatchObject({ glyph: "page", sound: "page" });
    expect(feedbackKinds.exercise).toMatchObject({ glyph: "confetti", sound: "cheer" });
    expect(feedbackKinds.rest).toMatchObject({ glyph: "zzz", text: "zzz" });
    expect(feedbackKinds.buy).toMatchObject({ glyph: "bag", sound: "bag" });
    expect(feedbackKinds.rent).toMatchObject({ glyph: "stamp", text: "PAGO" });
    expect(feedbackKinds.refused).toMatchObject({ glyph: "shake", sound: "refuse" });
    for (const op of bankOps) expect(["vaultIn", "vaultOut"]).toContain(feedbackData.bank[op].kind);
  });

  it("ação nova, sem linha no mapeamento, cai no efeito genérico", () => {
    expect(actionFeedbackKind("acao_que_ainda_nao_existe")).toBe(feedbackData.fallback);
    const event: GameEvent = {
      type: "ActionDone", player: HUMAN, placeId: "x", actionId: "acao_que_ainda_nao_existe", hours: 1,
      deltas: { money: 0, health: 1, education: 0, happiness: 0, stress: 0, fridge: 0, meals: 0 },
    };
    const item = feedbackForEvent(event, HUMAN)!;
    expect(item.kind).toBe("generic");
    expect(item.sound).toBe("confirm");
    expect(item.deltas.map((delta) => delta.text)).toEqual(["+1 Saúde"]);
  });

  it("cada efeito tem um desenho conhecido e um som que existe, curto e baixo", () => {
    for (const [name, kind] of Object.entries(feedbackKinds)) {
      expect(GLYPHS, name).toContain(kind.glyph);
      expect(recipes[kind.sound], name).toBeDefined();
      expect(cueSeconds(kind.sound), name).toBeLessThanOrEqual(0.6);
      expect(recipes[kind.sound].every((note) => note.gain <= 0.1), name).toBe(true);
    }
  });

  it("nenhuma animação passa de 1,2 s, mesmo com todos os contadores mudando de uma vez", () => {
    for (let count = 0; count <= 9; count++) expect(feedbackMs(count)).toBeLessThanOrEqual(MAX_FEEDBACK_MS);
    expect(feedbackTiming.staticMs).toBeLessThanOrEqual(MAX_FEEDBACK_MS);
    expect(feedbackTiming.shakeMs).toBeLessThanOrEqual(MAX_FEEDBACK_MS);
  });
});

describe("o número mostrado é o que as regras devolveram", () => {
  it("cada ação do catálogo e dos empregos: os números do efeito são exatamente os deltas do evento", () => {
    for (const offer of offers) {
      const state = readyFor(offer);
      expect(offerBlocker(state.players[HUMAN], offer), `${offer.placeId}/${offer.actionId}/${offer.job ?? ""}`).toBeNull();
      const result = play(state, actionOf(offer));
      const done = result.events.find((event) => event.type === "ActionDone");
      if (done?.type !== "ActionDone") throw new Error(`${offer.actionId} não foi aceita`);
      const [item] = feedbackFor(result.events, HUMAN);
      expect(item.kind).toBe(actionFeedbackKind(offer.actionId));
      const shown = Object.fromEntries(item.deltas.map((delta) => [delta.target, delta.value]));
      const { money, ...rest } = done.deltas;
      const expected = Object.fromEntries(
        Object.entries({ cash: money, ...rest }).filter(([, value]) => value !== 0),
      );
      expect(shown, offer.actionId).toEqual(expected);
    }
  });

  it("trabalhar: o salário que entrou na mão, e nunca um número fixo", () => {
    const offer = offers.find((candidate) => candidate.kind === "work" && candidate.job === "atendente")!;
    const base = readyFor(offer);
    const first = play(base, actionOf(offer));
    const promoted = play(patch(base, { job: { jobId: "atendente", xp: 6, promoted: true } }), actionOf(offer));
    const pay = (events: readonly GameEvent[]) => feedbackFor(events, HUMAN)[0].deltas.find((delta) => delta.target === "cash");
    const before = base.players[HUMAN].cash;
    expect(pay(first.events)).toMatchObject({ value: first.state.players[HUMAN].cash - before, text: `+$${first.state.players[HUMAN].cash - before}`, tone: "good" });
    expect(pay(promoted.events)!.value).toBe(promoted.state.players[HUMAN].cash - before);
    expect(pay(promoted.events)!.value).toBeGreaterThan(pay(first.events)!.value);
  });

  it("treino: os números mostrados são os da regra, com o estresse que cai em verde", () => {
    const offer = offers.find((candidate) => candidate.actionId === "train")!;
    const result = play(readyFor(offer), actionOf(offer));
    const [item] = feedbackFor(result.events, HUMAN);
    expect(item.glyph).toBe("confetti");
    const stress = item.deltas.find((delta) => delta.target === "stress")!;
    expect(stress.value).toBeLessThan(0);
    expect(stress.tone).toBe("good");
    expect(item.deltas.find((delta) => delta.target === "cash")!.tone).toBe("bad");
    expect(item.deltas.map((delta) => delta.text)).toContain(`+${result.state.players[HUMAN].health - 50} Saúde`);
  });

  it("banco: com o estado anterior a variação é a de mão, banco e dívida; sem ele, a mesma pelo valor do evento", () => {
    const amounts: Record<BankOp, number> = { deposit: 40, withdraw: 30, borrow: 25, repay: 10 };
    for (const op of bankOps) {
      const state = at(fresh(1), bankPlaceId, { cash: 200, bank: 100, debt: 50 }, 60);
      const result = play(state, { type: "Bank", op, amount: amounts[op] });
      const done = result.events[0];
      expect(done.type, op).toBe("BankDone");
      const before = state.players[HUMAN];
      const after = result.state.players[HUMAN];
      const exact = feedbackFor(result.events, HUMAN, before)[0];
      const real = { cash: after.cash - before.cash, bank: after.bank - before.bank, debt: after.debt - before.debt };
      expect(Object.fromEntries(exact.deltas.map((delta) => [delta.target, delta.value])), op).toEqual(
        Object.fromEntries(Object.entries(real).filter(([, value]) => value !== 0)),
      );
      expect(exact.kind).toBe(feedbackData.bank[op].kind);
      const fallback = feedbackFor(result.events, HUMAN)[0];
      expect(fallback.deltas, op).toEqual(exact.deltas);
    }
  });

  it("aluguel pago na virada: carimbo PAGO com o valor que a regra cobrou; semana sem aluguel não tem carimbo", () => {
    const due = patch(fresh(1), { housing: housing("cheap", 1), cash: 300 });
    let state: GameState = due;
    const events: GameEvent[] = [];
    for (let guard = 0; guard < 10 && state.week === due.week; guard++) {
      const result = step(state, { type: "EndWeek" });
      events.push(...result.events);
      state = result.state;
    }
    const ended = events.find((event) => event.type === "WeekEnded");
    if (ended?.type !== "WeekEnded") throw new Error("a semana não virou");
    const rent = ended.summary.players[HUMAN].maintenance.rentPaid;
    expect(rent).toBeGreaterThan(0);
    const stamp = feedbackFor(events, HUMAN).find((item) => item.kind === "rent")!;
    expect(stamp.text).toBe("PAGO");
    expect(stamp.deltas).toEqual([{ target: "cash", value: -rent, text: `−$${rent}`, tone: "bad" }]);
    // O som da virada com aluguel é o carimbo (a partida não acabou).
    expect(cueFor(events, HUMAN, false)).toEqual({ cue: "stamp", trigger: ended });
    expect(cueFor(events, HUMAN, true)?.cue).toBe("gameEnd");

    const quiet = endWeek(fresh(1));
    expect(quiet.lastSummary?.players[HUMAN].maintenance.rentPaid).toBe(0);
    expect(feedbackForEvent({ type: "WeekEnded", summary: quiet.lastSummary! }, HUMAN)).toBeNull();
  });
});

describe("ação recusada", () => {
  it("sem dinheiro ou sem horas: efeito de recusa, sem números nem desenho de recompensa, e o som curto de “não”", () => {
    const offer = offers.find((candidate) => candidate.actionId === "buy_food_small")!;
    const broke = play(patch(readyFor(offer), { cash: 0 }), actionOf(offer));
    const tired = play(patch(readyFor(offer), { hours: 0 }), actionOf(offer));
    for (const result of [broke, tired]) {
      const [item] = feedbackFor(result.events, HUMAN);
      expect(item.refused).toBe(true);
      expect(item.kind).toBe("refused");
      expect(item.glyph).toBe("shake");
      expect(item.deltas).toEqual([]);
      expect(cueFor(result.events, HUMAN, false)?.cue).toBe("refuse");
    }
    const bankRefused = play(at(fresh(1), bankPlaceId, { cash: 0 }, 60), { type: "Bank", op: "deposit", amount: 10 });
    expect(bankRefused.events[0].type).toBe("BankRejected");
    expect(feedbackFor(bankRefused.events, HUMAN)[0]).toMatchObject({ kind: "refused", deltas: [] });
  });

  it("eventos de outro jogador nunca viram efeito para quem está olhando", () => {
    const offer = offers.find((candidate) => candidate.actionId === "train")!;
    const result = play(readyFor(offer), actionOf(offer));
    expect(feedbackFor(result.events, 1)).toEqual([]);
  });
});
