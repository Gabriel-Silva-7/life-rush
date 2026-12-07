import { describe, expect, it } from "vitest";
import {
  actionPreview, emptyPrank, finePreview, findOffer, insurancePreview, isMandatory, offerBlocker, offers, petCarePlaces, prankPreview, prankShop,
  protectedPlaces, step, travelQuote, places,
} from "../rules";
import type { GameState, PlayerState, PrankState } from "../rules";
import { at, fresh, housing, me, patch } from "./helpers";

// Aluguel, sem-teto, pets, pegadinhas e a prévia: o que só funciona com as duas frentes juntas.

const prank = (fields: Partial<PrankState> = {}): PrankState => ({ ...emptyPrank(), ...fields });
const closed = (placeId: string) => prank({ active: { effect: "fechar", from: 1, placeId, tripsLeft: 0, hoursLeft: 0 } });
const cat = { id: "gato" as const, mood: 3, boughtWeek: 2, cared: false, footWalked: false, points: 0, gone: [] };

describe("pegadinhas nunca bloqueiam o obrigatório", () => {
  it("pagar o aluguel e o descanso da praça seguem liberados mesmo com o lugar fechado à força", () => {
    const home = at({ ...fresh(), week: 4 }, "home", { cash: 300, housing: housing("couch", 1), prank: closed("home") });
    expect(offerBlocker(me(home), findOffer("home", "pay_rent")!, 4)).toBeNull();
    expect(offerBlocker(me(home), findOffer("home", "rest")!, 4)).toBeNull();
    const park = at({ ...fresh(), week: 4 }, "parque", { prank: closed("parque") });
    expect(offerBlocker(me(park), findOffer("parque", "rest_park")!, 4)).toBeNull();
    // O que não é obrigatório, no mesmo lugar fechado, é recusado.
    const careAtHome = at({ ...fresh(), week: 4 }, "home", { cash: 300, pet: cat, prank: closed("home") });
    expect(offerBlocker(me(careAtHome), findOffer("home", "care_pet")!, 4)).toBe("place_closed");
  });

  it("todo lugar com ação obrigatória (comer, dormir, aluguel, descanso grátis) está na lista dos que nunca fecham", () => {
    const mandatoryPlaces = new Set(offers.filter(isMandatory).map((offer) => offer.placeId));
    for (const placeId of mandatoryPlaces) expect(protectedPlaces, placeId).toContain(placeId);
    expect(isMandatory(findOffer("home", "pay_rent")!)).toBe(true);
    expect(isMandatory(findOffer("parque", "rest_park")!)).toBe(true);
  });

  it("a viagem até a casa e até a praça nunca é recusada por lugar fechado (são protegidos)", () => {
    const state = at({ ...fresh(), week: 4 }, "terminal", {});
    const from = places.find((place) => place.id === "terminal")!;
    for (const id of ["home", "parque"]) {
      const to = places.find((place) => place.id === id)!;
      expect(travelQuote(me(state), state.weather, from, to, "foot").blocker).not.toBe("place_closed");
    }
  });
});

describe("pets com o sem-teto", () => {
  it("quem mora cuida em casa; o sem-teto cuida na praça", () => {
    expect(petCarePlaces({ housing: housing("couch") })).toEqual(["home"]);
    expect(petCarePlaces({ housing: housing("nice") })).toEqual(["cobertura"]);
    expect(petCarePlaces({ housing: housing("couch", 4, { homeless: true, evicted: true }) })).toEqual(["parque"]);
  });

  it("o sem-teto com pet cuida na praça (e não em casa); o cuidado conta como feito", () => {
    const homeless = housing("couch", 4, { homeless: true, evicted: true, rentArrears: 40 });
    const park = at({ ...fresh(), week: 5 }, "parque", { cash: 100, debt: 40, pet: cat, housing: homeless });
    expect(offerBlocker(me(park), findOffer("parque", "care_pet")!, 5)).toBeNull();
    const done = step(park, { type: "DoAction", placeId: "parque", actionId: "care_pet" });
    expect(done.events[0]).toMatchObject({ type: "ActionDone" });
    expect(me(done.state).pet.cared).toBe(true);
    const home = at({ ...fresh(), week: 5 }, "home", { cash: 100, debt: 40, pet: cat, housing: homeless });
    expect(offerBlocker(me(home), findOffer("home", "care_pet")!, 5)).toBe("not_resident");
    // Quem mora em casa não cuida na praça.
    const resident = at({ ...fresh(), week: 5 }, "parque", { cash: 100, pet: cat });
    expect(offerBlocker(me(resident), findOffer("parque", "care_pet")!, 5)).toBe("not_resident");
  });
});

describe("prévia universal das ações de pets e pegadinhas", () => {
  /** A prévia recusa pelo mesmo motivo que as regras (ou aceita quando elas aceitam). */
  const sameAsRules = (state: GameState, placeId: string, actionId: string) => {
    const offer = findOffer(placeId, actionId)!;
    const preview = actionPreview(me(state), state.weather, offer, { week: state.week });
    expect(preview.blocker?.reason ?? null, `${placeId}/${actionId}`).toBe(offerBlocker(me(state), offer, state.week));
    return preview;
  };

  it("adotar: horas, preço e os motivos (já tem pet, venda fechada, sem dinheiro)", () => {
    const shop = at({ ...fresh(), week: 3 }, "shopping", { cash: 500 });
    const ok = sameAsRules(shop, "shopping", "buy_pet_gato");
    expect(ok).toMatchObject({ actionHours: 1, price: findOffer("shopping", "buy_pet_gato")!.price, blocker: null });
    expect(sameAsRules(patch(shop, { pet: cat }), "shopping", "buy_pet_gato").blocker?.reason).toBe("already_owned");
    expect(sameAsRules({ ...shop, week: 11 }, "shopping", "buy_pet_gato").blocker?.reason).toBe("pet_closed");
    expect(sameAsRules(patch(shop, { cash: 10 }), "shopping", "buy_pet_gato").blocker?.reason).toBe("insufficient_money");
  });

  it("cuidar: a ração do pet como preço e os motivos (sem pet, já cuidado, fora de casa)", () => {
    const home = at({ ...fresh(), week: 4 }, "home", { cash: 100, pet: cat });
    expect(sameAsRules(home, "home", "care_pet")).toMatchObject({ price: 12, actionHours: 1, blocker: null });
    expect(sameAsRules(patch(home, { pet: { ...cat, id: null } }), "home", "care_pet").blocker?.reason).toBe("no_pet");
    expect(sameAsRules(patch(home, { pet: { ...cat, cared: true } }), "home", "care_pet").blocker?.reason).toBe("pet_cared");
    expect(sameAsRules(at(home, "parque"), "parque", "care_pet").blocker?.reason).toBe("not_resident");
  });

  it("lugar fechado pela pegadinha aparece na prévia; o obrigatório segue liberado", () => {
    const shop = at({ ...fresh(), week: 4 }, "shopping", { cash: 500, prank: closed("shopping") });
    expect(sameAsRules(shop, "shopping", "buy_pet_gato").blocker?.reason).toBe("place_closed");
    const home = at({ ...fresh(), week: 4 }, "home", { cash: 300, housing: housing("couch", 1), prank: closed("home") });
    expect(sameAsRules(home, "home", "pay_rent").blocker).toBeNull();
  });

  it("pegadinha e seguro: horas, preço, Estresse e o motivo são os da Banca", () => {
    let state = at({ ...fresh(), week: 4 }, "terminal", { cash: 400 });
    state = patch(state, { education: 60, cash: 150 }, 1);
    const shop = prankShop(state, 0);
    const trote = shop.targets.find((row) => row.target === 1)!.effects.find((effect) => effect.id === "trote")!;
    expect(prankPreview(state, 0, 1, "trote")).toMatchObject({ hours: 1, cash: trote.price, stress: 3, blocker: trote.blocker });
    expect(insurancePreview(state, 0)).toMatchObject({ cash: shop.insurance.price, blocker: shop.insurance.blocker });
    expect(prankPreview(patch(state, { cash: 0 }), 0, 1, "trote").blocker).toBe("insufficient_money");
    expect(prankPreview(at(state, "home"), 0, 1, "trote").blocker).toBe("wrong_place");
  });

  it("multa: pagar sai da mão, depois do banco, e o resto vira dívida; contestar custa as horas — igual à regra", () => {
    const fined = (fields: Partial<PlayerState>) => at({ ...fresh(), week: 5 }, "home", { prank: prank({ fineDue: true }), ...fields });
    for (const fields of [{ cash: 100, bank: 0 }, { cash: 10, bank: 20 }, { cash: 0, bank: 0 }]) {
      const state = fined(fields);
      const pay = finePreview(me(state), true);
      const paid = me(step(state, { type: "ResolveFine", pay: true }).state);
      expect(me(state).cash - paid.cash).toBe(pay.cash);
      expect(me(state).bank - paid.bank).toBe(pay.bank);
      expect(paid.debt - me(state).debt).toBe(pay.debt);
      const contest = finePreview(me(state), false);
      const contested = me(step(state, { type: "ResolveFine", pay: false }).state);
      expect(me(state).hours - contested.hours).toBe(contest.hours);
    }
    expect(finePreview(me(fresh()), true).blocker).toBe("no_fine");
  });
});
