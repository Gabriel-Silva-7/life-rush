import { describe, expect, it } from "vitest";
import scoring from "../content/scoring.json";
import {
  botPetChoice, botWantsCare, botWantsPet, cappedPassiveHappiness, legalActions, offerBlocker, passiveHappinessSources, petBuyNotice, petById, petCarePlaces, petIds, petMove,
  petPoints, petPointsMax, petWeekEnd, possibleScore, scoreOf, step, viewFor, weeklyPetPoints,
} from "../rules";
import type { GameState, PetId, PetState, PlayerState } from "../rules";
import { findOffer } from "../rules";
import { at, endWeek, fresh, me, patch } from "./helpers";

const pet = (fields: Partial<PetState> = {}): PetState => ({ id: null, mood: 0, boughtWeek: 0, cared: false, footWalked: false, points: 0, gone: [], ...fields });
const owning = (id: PetId, fields: Partial<PetState> = {}): PetState => pet({ id, mood: 3, boughtWeek: 1, ...fields });
const buy = (id: PetId) => ({ type: "DoAction" as const, placeId: "shopping", actionId: `buy_pet_${id}` });
const care = { type: "DoAction" as const, placeId: "home", actionId: "care_pet" };

/** Só o jogador 0 vira a semana (os outros encerram sem fazer nada). */
const turn = (state: GameState): GameState => endWeek(state);
/** Partida na semana dada, com o jogador ativo no lugar e com dinheiro. */
const ready = (placeId: string, fields: Partial<PlayerState> = {}, week = 2): GameState => at({ ...fresh(), week }, placeId, { cash: 500, ...fields });

describe("pets: conteúdo", () => {
  it("quatro pets com preço, ração e um perk; a categoria Pet está ligada com teto 30", () => {
    expect(petIds).toEqual(["gato", "cachorro", "calopsita", "tartaruga"]);
    expect(petIds.map((id) => [petById(id)!.price, petById(id)!.food])).toEqual([[90, 6], [120, 6], [80, 5], [60, 4]]);
    expect(scoring.categories.pet.active).toBe(true);
    expect(petPointsMax).toBe(30);
    expect(possibleScore).toBe(550);
  });

  it("o aviso da compra traz os números que valem", () => {
    expect(petBuyNotice()).toBe(`Pet bem cuidado rende ${weeklyPetPoints(3)} pontos por semana. Teto: 30.`);
  });
});

describe("pets: compra", () => {
  it("no Shopping: 1 h e o preço, da mão; o pet chega feliz e a semana da compra já conta como cuidada", () => {
    const state = ready("shopping");
    const result = step(state, buy("gato"));
    expect(result.events[0]).toMatchObject({ type: "ActionDone", pet: "gato", hours: 1, deltas: { money: -90 } });
    expect(me(result.state).pet).toEqual(pet({ id: "gato", mood: 3, boughtWeek: 2, cared: true }));
    expect(me(result.state).hours).toBe(me(state).hours - 1);
  });

  it("um pet por vez: com pet, outra compra é recusada", () => {
    const state = ready("shopping", { pet: owning("gato") });
    expect(step(state, buy("tartaruga")).events[0]).toMatchObject({ type: "ActionRejected", reason: "already_owned" });
  });

  it("só até a semana 10", () => {
    expect(step(ready("shopping", {}, 10), buy("gato")).events[0]).toMatchObject({ type: "ActionDone" });
    expect(step(ready("shopping", {}, 11), buy("gato")).events[0]).toMatchObject({ type: "ActionRejected", reason: "pet_closed" });
    expect(legalActions(ready("shopping", {}, 11)).some((action) => action.type === "DoAction" && action.actionId.startsWith("buy_pet_"))).toBe(false);
  });

  it("sem dinheiro em mão, fora do Shopping ou com a dívida no teto, não compra", () => {
    expect(step(ready("shopping", { cash: 89 }), buy("gato")).events[0]).toMatchObject({ reason: "insufficient_money" });
    expect(step(ready("home"), buy("gato")).events[0]).toMatchObject({ reason: "wrong_place" });
    expect(step(ready("shopping", { debt: 200 }), buy("gato")).events[0]).toMatchObject({ reason: "debt_limit" });
  });

  it("depois que um pet vai embora, dá para adotar outro", () => {
    const state = ready("shopping", { pet: pet({ gone: ["gato"], points: 7 }) });
    const result = step(state, buy("calopsita"));
    expect(me(result.state).pet).toMatchObject({ id: "calopsita", mood: 3, points: 7, gone: ["gato"] });
  });
});

describe("pets: cuidado", () => {
  it("em casa: 1 h mais a ração do pet, da mão; uma vez por semana", () => {
    const state = ready("home", { pet: owning("gato") });
    const done = step(state, care);
    expect(done.events[0]).toMatchObject({ type: "ActionDone", petCared: true, hours: 1, deltas: { money: -6 } });
    expect(me(done.state).pet.cared).toBe(true);
    expect(step(done.state, care).events[0]).toMatchObject({ reason: "pet_cared" });
  });

  it("a ração muda com o pet", () => {
    const done = step(ready("home", { pet: owning("tartaruga") }), care);
    expect(done.events[0]).toMatchObject({ deltas: { money: -4 } });
  });

  it("sem pet não há o que cuidar; fora de casa, não cuida", () => {
    expect(step(ready("home"), care).events[0]).toMatchObject({ reason: "no_pet" });
    expect(step(ready("parque", { pet: owning("gato") }), care).events[0]).toMatchObject({ reason: "wrong_place" });
  });

  it("os lugares de cuidado são a casa em que o jogador mora", () => {
    const home = me(fresh());
    expect(petCarePlaces(home)).toEqual(["home"]);
    expect(petCarePlaces({ housing: { ...home.housing, tier: "nice" } })).toEqual(["cobertura"]);
    const moved = ready("home", { pet: owning("gato"), housing: { ...home.housing, tier: "nice" } });
    expect(step(moved, care).events[0]).toMatchObject({ reason: "not_resident" });
    expect(step(at(moved, "cobertura"), { ...care, placeId: "cobertura" }).events[0]).toMatchObject({ type: "ActionDone", petCared: true });
  });

  it("sem a ração em mão, não cuida", () => {
    expect(step(ready("home", { cash: 5, pet: owning("gato") }), care).events[0]).toMatchObject({ reason: "insufficient_money" });
  });

  it("a virada da semana libera o cuidado de novo", () => {
    const done = step(ready("home", { pet: owning("gato") }), care).state;
    expect(me(turn(done), 0).pet.cared).toBe(false);
  });
});

describe("pets: humor, pontos e a vizinha", () => {
  const after = (fields: Partial<PetState>, player: Partial<PlayerState> = {}) => petWeekEnd({ ...me(fresh()), ...player, pet: owning("cachorro", fields) });

  it("período de graça: comprou e encerrou a semana sem cuidar, o humor fica em 3 e rende 3 pontos", () => {
    const bought = step(ready("shopping"), buy("cachorro")).state;
    const next = turn(bought);
    expect(me(next, 0).pet).toMatchObject({ id: "cachorro", mood: 3, points: 3, cared: false });
    expect(next.lastSummary!.players[0].pet).toMatchObject({ id: "cachorro", cared: true, mood: 3, points: 3, left: false });
  });

  it("com cuidado o humor volta a 3; sem cuidado cai 1", () => {
    expect(after({ mood: 1, cared: true }).player.pet.mood).toBe(3);
    expect(after({ mood: 3, cared: false }).player.pet.mood).toBe(2);
    expect(after({ mood: 2, cared: false }).player.pet.mood).toBe(1);
  });

  it("pontos pelo humor do fim da semana: 3 com humor 3, 1 com humor 2, nada com humor 1", () => {
    expect(after({ mood: 3, cared: true }).report).toMatchObject({ mood: 3, points: 3 });
    expect(after({ mood: 3, cared: false }).report).toMatchObject({ mood: 2, points: 1 });
    expect(after({ mood: 2, cared: false }).report).toMatchObject({ mood: 1, points: 0 });
  });

  it("os pontos acumulam até o teto de 30", () => {
    expect(after({ cared: true, points: 28 }).player.pet.points).toBe(30);
    expect(after({ cared: true, points: 30 }).report!.points).toBe(0);
    expect(petPoints({ pet: owning("gato", { points: 30 }) })).toBe(30);
  });

  it("humor 0: vai morar com a vizinha, Estresse +5, sem pontos; os pontos já ganhos ficam", () => {
    const left = after({ mood: 1, cared: false, points: 12 }, { stress: 30 });
    expect(left.report).toMatchObject({ id: "cachorro", left: true, mood: 0, points: 0, leaveStress: 5 });
    expect(left.player.stress).toBe(35);
    expect(left.player.pet).toEqual(pet({ points: 12, gone: ["cachorro"] }));
    expect(petWeekEnd(left.player).report).toBeNull();
  });

  it("três semanas sem cuidado depois da compra: o pet vai embora na terceira virada e o placar explica", () => {
    let state = step(ready("shopping"), buy("gato")).state;
    state = turn(state); // semana da compra: 3, +3
    state = turn(state); // 2, +1
    state = turn(state); // 1, +0
    expect(me(state, 0).pet).toMatchObject({ id: "gato", mood: 1, points: 4 });
    const view = viewFor(state, 0);
    expect(view.players[0].pet).toEqual({ id: "gato", mood: 1 });
    state = turn(state); // 0: vizinha
    expect(me(state, 0).pet).toMatchObject({ id: null, points: 4, gone: ["gato"] });
    expect(state.lastSummary!.players[0].pet).toMatchObject({ left: true });
    expect(scoreOf(me(state, 0)).breakdown.pet).toBe(4);
    expect(viewFor(state, 0).players[0]).toMatchObject({ pet: null, petsGone: 1 });
  });

  it("o pet ativo soma os pontos no placar", () => {
    expect(scoreOf({ ...me(fresh()), pet: owning("gato", { points: 9 }) }).breakdown.pet).toBe(9);
  });
});

describe("pets: perks (só com humor 2 ou mais)", () => {
  const end = (id: PetId, fields: Partial<PetState>, player: Partial<PlayerState> = {}) => petWeekEnd({ ...me(fresh()), happiness: 50, health: 50, stress: 30, ...player, pet: owning(id, fields) });

  it("gato: Felicidade +2 no fim da semana", () => {
    expect(end("gato", { cared: true }).player.happiness).toBe(52);
    expect(end("gato", { mood: 3 }).player.happiness).toBe(52); // humor 2 depois da queda
    expect(end("gato", { mood: 2 }).player.happiness).toBe(50); // humor 1
  });

  it("calopsita: Estresse −2; tartaruga: Saúde +1", () => {
    expect(end("calopsita", { cared: true }).player.stress).toBe(28);
    expect(end("calopsita", { mood: 2 }).player.stress).toBe(30);
    expect(end("tartaruga", { cared: true }).player.health).toBe(51);
    expect(end("tartaruga", { mood: 2 }).player.health).toBe(50);
  });

  it("faixa alta: acima de 70, o ganho do perk vale a metade (pelo menos 1)", () => {
    expect(end("gato", { cared: true }, { happiness: 80 }).player.happiness).toBe(81);
    expect(end("tartaruga", { cared: true }, { health: 90 }).player.health).toBe(91);
    expect(end("gato", { cared: true }, { happiness: 99 }).player.happiness).toBe(100);
  });

  it("a Felicidade passiva somada tem teto de +4 por semana", () => {
    expect(passiveHappinessSources({ id: "gato", mood: 3 })).toEqual([{ source: "pet:gato", amount: 2 }]);
    expect(passiveHappinessSources({ id: "gato", mood: 1 })).toEqual([]);
    expect(passiveHappinessSources({ id: "tartaruga", mood: 3 })).toEqual([]);
    expect(cappedPassiveHappiness([{ source: "planta", amount: 3 }, { source: "pet:gato", amount: 2 }])).toBe(4);
    expect(cappedPassiveHappiness([{ source: "pet:gato", amount: 2 }])).toBe(2);
  });

  it("cachorro: a 1ª viagem a pé da semana custa 1 h a menos, nunca menos de 1 h", () => {
    const state = ready("home", { pet: owning("cachorro") });
    const first = step(state, { type: "Walk", to: "universidade" });
    const plain = step(ready("home"), { type: "Walk", to: "universidade" });
    const base = plain.events[0].type === "Walked" ? plain.events[0].hours : 0;
    expect(first.events[0]).toMatchObject({ type: "Walked", hours: base - 1, petSaved: 1 });
    expect(me(first.state).pet.footWalked).toBe(true);
    const second = step(first.state, { type: "Walk", to: "home" });
    expect(second.events[0]).not.toHaveProperty("petSaved");
  });

  it("cachorro: sem o perk com humor 1, de ônibus ou de carro", () => {
    const sad = step(ready("home", { pet: owning("cachorro", { mood: 1 }) }), { type: "Walk", to: "parque" });
    expect(sad.events[0]).not.toHaveProperty("petSaved");
    const car = ready("home", { pet: owning("cachorro"), transport: { car: true, ticket: false, pass: 0 } });
    const drove = step(car, { type: "Walk", to: "parque", mode: "car" });
    expect(drove.events[0]).not.toHaveProperty("petSaved");
    expect(me(drove.state).pet.footWalked).toBe(false);
  });

  it("cachorro: a viagem de 1 h continua custando 1 h e gasta o perk", () => {
    const state = ready("home", { pet: owning("cachorro") });
    const near = step(state, { type: "Walk", to: "shopping" });
    expect(near.events[0]).toMatchObject({ type: "Walked", hours: 1 });
    expect(near.events[0]).not.toHaveProperty("petSaved");
    expect(me(near.state).pet.footWalked).toBe(true);
  });
});

describe("pets: bots", () => {
  it("pet por perfil; fora da tabela não compra", () => {
    expect(["bot_zen", "bot_estudo", "bot_grana", "equilibrado"].map(botPetChoice)).toEqual(["gato", "calopsita", "tartaruga", "cachorro"]);
    expect(botPetChoice("so_estudar")).toBeNull();
    expect(botPetChoice(null)).toBeNull();
  });

  it("compram nas semanas 2 a 8, com $110 ou mais (mão + banco) e sem dívida", () => {
    const player = { pet: pet(), cash: 110, bank: 0, debt: 0 };
    expect(botWantsPet(player, 1)).toBe(false);
    expect(botWantsPet(player, 2)).toBe(true);
    expect(botWantsPet(player, 8)).toBe(true);
    expect(botWantsPet(player, 9)).toBe(false);
    expect(botWantsPet({ ...player, cash: 109 }, 3)).toBe(false);
    expect(botWantsPet({ ...player, cash: 60, bank: 50 }, 3)).toBe(true);
    expect(botWantsPet({ ...player, debt: 1 }, 3)).toBe(false);
    expect(botWantsPet({ ...player, pet: owning("gato") }, 3)).toBe(false);
  });

  it("cuidam com $20 ou mais em mão, uma vez por semana", () => {
    expect(botWantsCare({ pet: owning("gato"), cash: 20 })).toBe(true);
    expect(botWantsCare({ pet: owning("gato"), cash: 19 })).toBe(false);
    expect(botWantsCare({ pet: owning("gato", { cared: true }), cash: 50 })).toBe(false);
  });

  it("o passo do pet é sempre uma ação legal: compra no Shopping, cuida em casa", () => {
    const shop = ready("shopping", { pet: pet() }, 3);
    expect(petMove(shop, "bot_zen")).toEqual(buy("gato"));
    expect(petMove(shop, "bot_zen", false, { pets: false })).toBeNull();
    const home = ready("home", { pet: owning("gato", { cared: false }) }, 3);
    expect(petMove(home, "bot_zen")).toEqual(care);
    expect(step(home, petMove(home, "bot_zen")!).events[0]).toMatchObject({ type: "ActionDone", petCared: true });
  });

  it("fora de casa, só volta para cuidar quando as horas estão acabando ou ao encerrar a semana", () => {
    const away = ready("parque", { pet: owning("gato", { cared: false }) }, 3);
    expect(petMove(away, "bot_zen")).toBeNull();
    expect(petMove(away, "bot_zen", true)).toMatchObject({ type: "Walk", to: "home" });
    expect(petMove(patch(away, { hours: 4 }), "bot_zen")).toMatchObject({ type: "Walk", to: "home" });
  });

  it("offerBlocker sem a semana não fecha a compra (a interface sempre passa a semana)", () => {
    const offer = findOffer("shopping", "buy_pet_gato")!;
    expect(offerBlocker(me(ready("shopping", {}, 11)), offer)).toBeNull();
    expect(offerBlocker(me(ready("shopping", {}, 11)), offer, 11)).toBe("pet_closed");
  });
});
