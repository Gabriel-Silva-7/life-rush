import { describe, expect, it } from "vitest";
import map from "../content/map.json";
import { describeEvent, effectLabels } from "../viewkit/describe";
import { FRIDGE_PLACES, destinationSummary, interiorStage, offerTag, placeNotice, venueById, venueKind, venueText, visibleOffers } from "../viewkit/venues";
import { devText } from "./dev-text";
import { findOffer, offersAt, step, viewFor } from "../rules";
import type { Equipment, GameState, Housing, PlayerState } from "../rules";
import { at, fresh, housing, me, patch } from "./helpers";

describe("conteúdo dos 20 destinos", () => {
  it("todo lugar tem identidade curta e nenhum sobra", () => {
    expect(Object.keys(venueById).sort()).toEqual(map.places.map((place) => place.id).sort());
    for (const venue of Object.values(venueById)) {
      expect(venue.tagline.length).toBeGreaterThan(10);
      expect(venue.about.length).toBeGreaterThan(10);
    }
  });

  it("separa vitrine, serviços e visita sem ação; visita sem ação sempre explica o que falta", () => {
    expect(venueKind("mercado")).toBe("shop");
    expect(venueKind("home")).toBe("actions");
    expect(venueKind("cobertura")).toBe("actions");
    expect(venueKind("shopping")).toBe("store");
    expect(venueKind("agencia")).toBe("actions");
    expect(venueKind("cinema")).toBe("visit");
    for (const place of map.places) {
      if (venueKind(place.id) === "visit") expect(venueById[place.id].about, place.id).toBeTruthy();
    }
    expect([...FRIDGE_PLACES].sort()).toEqual(["cobertura", "home", "mercado"]);
  });

  it("apartamento e cobertura têm arte e posição do selo da geladeira", () => {
    for (const id of ["home", "cobertura"]) {
      expect(venueById[id].artAlt).toBeTruthy();
      expect(venueById[id].fridgeAt).toHaveLength(2);
    }
  });
});

const game = (eq: Partial<Equipment> = {}, tier: Housing["tier"] = "couch", extra: Partial<PlayerState> = {}): GameState =>
  patch(fresh(1), { equipment: { fridge: false, bed: false, luxuryBed: false, ...eq }, housing: housing(tier, 4), ...extra });

describe("estágios do interior (apartamento e cobertura)", () => {
  it("apartamento: quatro combinações independentes de geladeira e cama, uma arte por vez", () => {
    expect(interiorStage("home", me(game()))).toBeNull();
    expect(interiorStage("home", me(game({ fridge: true })))).toBe("geladeira");
    expect(interiorStage("home", me(game({ bed: true })))).toBe("cama");
    expect(interiorStage("home", me(game({ fridge: true, bed: true })))).toBe("geladeira-cama");
    // a cama luxuosa não aparece no apartamento; morando na cobertura o apartamento volta ao estágio base
    expect(interiorStage("home", me(game({ luxuryBed: true })))).toBeNull();
    expect(interiorStage("home", me(game({ fridge: true, bed: true }, "nice")))).toBeNull();
    expect(interiorStage("mercado", me(game({ fridge: true })))).toBeNull();
  });

  it("cobertura: a cama luxuosa só aparece morando lá e depois de comprada", () => {
    expect(interiorStage("cobertura", me(game()))).toBeNull();
    expect(interiorStage("cobertura", me(game({ luxuryBed: true })))).toBeNull(); // comprou mas só visita
    expect(interiorStage("cobertura", me(game({}, "nice")))).toBeNull(); // mora, sem a cama
    expect(interiorStage("cobertura", me(game({ luxuryBed: true }, "nice")))).toBe("cama-luxuosa");
  });

  it("texto e alt mudam por estágio, e a cama não aparece antes de comprada", () => {
    const base = venueText("home", me(game()));
    expect(base.stage).toBeNull();
    expect(base.artAlt).toMatch(/colchão azul no chão/);
    expect(base.artAlt).not.toMatch(/cama de madeira|cama simples/);
    expect(venueText("home", me(game({ fridge: true }))).artAlt).toMatch(/colchão azul continua no chão/);
    expect(venueText("home", me(game({ bed: true }))).artAlt).toMatch(/cama simples de madeira.*vazio/);
    expect(venueText("home", me(game({ fridge: true, bed: true }))).artAlt).toMatch(/geladeira velha.*cama de madeira/);
    expect(venueText("home", me(game({}, "nice"))).about).toMatch(/mora na cobertura/);
    expect(venueText("cobertura", me(game({ luxuryBed: true }, "nice"))).artAlt).toMatch(/cama de casal luxuosa/);
    expect(venueText("cobertura", me(game({ luxuryBed: true }))).artAlt).toMatch(/sofá/);
    expect(venueText("cobertura", me(game())).about).toMatch(/só visita/);
  });

  it("a geladeira de inox é cenário: visitar a cobertura não mostra estoque nem libera a geladeira do jogador", () => {
    expect(venueText("cobertura", me(game())).about).toMatch(/só visita/);
    expect(venueText("cobertura", me(game({}, "nice"))).about).toMatch(/cenário/);
  });
});

describe("o que o menu lista e avisa", () => {
  const ids = (state: GameState, placeId: string) => visibleOffers(viewFor(state, 0), placeId).map((o) => o.actionId);

  it("apartamento: sem geladeira só o descanso (cozinhar some) e nenhuma compra; com geladeira entra preparar e comer", () => {
    expect(ids(game(), "home")).toEqual(["rest"]);
    expect(ids(game({ fridge: true }), "home")).toEqual(["rest", "cook"]);
    expect(ids(game({ fridge: true, bed: true, luxuryBed: true }), "home").some((id) => id.startsWith("buy"))).toBe(false);
    expect(ids(game({ fridge: true }, "nice"), "home")).toEqual([]);
  });

  it("cobertura: visitante só vê a mudança; morador vê descansar, preparar e a mudança já feita", () => {
    expect(ids(game({ fridge: true }), "cobertura")).toEqual(["move_nice"]);
    expect(ids(game({}, "nice"), "cobertura")).toEqual(["rest", "move_nice"]);
    expect(ids(game({ fridge: true }, "nice"), "cobertura")).toEqual(["rest", "cook", "move_nice"]);
  });

  it("a loja lista os três bens (e o balcão de pets) e o Mercado a comida e o turno de repositor (job do #5), sempre", () => {
    expect(ids(game(), "shopping")).toEqual(["buy_fridge", "buy_bed", "buy_luxury_bed", "buy_pet_gato", "buy_pet_cachorro", "buy_pet_calopsita", "buy_pet_tartaruga"]);
    expect(ids(game(), "mercado")).toEqual(["buy_food_small", "buy_food", "buy_food_big", "odd_job", "work_shift"]);
  });

  it("avisos indicam onde conseguir o que falta", () => {
    expect(placeNotice(viewFor(game(), 0), "home")).toMatch(/Loja de móveis.*\$90 e 1 h.*Mercado/);
    expect(placeNotice(viewFor(game({ fridge: true }), 0), "home")).toBeNull();
    expect(placeNotice(viewFor(game(), 0), "cobertura")).toMatch(/só visita.*Compre a cama luxuosa na Loja de móveis/);
    expect(placeNotice(viewFor(game({ luxuryBed: true }), 0), "cobertura")).toMatch(/Você já tem a cama luxuosa/);
    expect(placeNotice(viewFor(game({ luxuryBed: true }, "nice", {}), 0), "cobertura")).toMatch(/Loja de móveis/); // mora, sem geladeira
    expect(placeNotice(viewFor(game({ fridge: true }, "nice"), 0), "cobertura")).toBeNull();
  });
});

describe("texto dos eventos de ação", () => {
  it("descreve compra e recusa com os valores reais", () => {
    const start = patch(at(fresh(1), "mercado"), { equipment: { fridge: true, bed: false, luxuryBed: false } });
    const done = step(start, { type: "DoAction", placeId: "mercado", actionId: "buy_food" });
    expect(describeEvent(done.events[0], viewFor(done.state, 0))).toBe("Cesta da semana: −1 h, −$30, geladeira +4 (agora 4/14).");
    const poor = patch(start, { cash: 10 });
    const refused = step(poor, { type: "DoAction", placeId: "mercado", actionId: "buy_food" });
    expect(describeEvent(refused.events[0], viewFor(refused.state, 0))).toBe("Nada mudou. Falta dinheiro em mão: faltam $20.");
    expect(effectLabels(findOffer("home", "rest")!)).toEqual([]); // o descanso mostra os efeitos do nível do sono
    // sem geladeira: a cesta é recusada com explicação e indicação de como comprar
    const noFridge = step(at(fresh(1), "mercado"), { type: "DoAction", placeId: "mercado", actionId: "buy_food" });
    expect(describeEvent(noFridge.events[0], viewFor(noFridge.state, 0))).toMatch(/Nada mudou\. Você ainda não tem onde guardar comida.*geladeira usada na Loja de móveis \(\$90 e 1 h\)/);
    // compra de bem diz o que foi comprado, e repetir é recusado
    const bought = step(at(fresh(1), "shopping"), { type: "DoAction", placeId: "shopping", actionId: "buy_fridge" });
    expect(describeEvent(bought.events[0], viewFor(bought.state, 0))).toBe("Geladeira usada: −1 h, −$90. Comprado: geladeira usada.");
    const again = step(bought.state, { type: "DoAction", placeId: "shopping", actionId: "buy_fridge" });
    expect(describeEvent(again.events[0], viewFor(again.state, 0))).toMatch(/Nada mudou\. Você já comprou/);
  });

  it("descanso e caminhada explicam o bônus de tempo e o custo realmente cobrado", () => {
    const slept = step(game({ bed: true }), { type: "DoAction", placeId: "home", actionId: "rest" });
    expect(describeEvent(slept.events[0], viewFor(slept.state, 0))).toBe(
      "Descansar: −4 h, Saúde +2, Estresse −9. Sono: cama simples, −1 h nas próximas 2 ações ou caminhadas de mais de 1 h (2 cargas).",
    );
    const walked = step(slept.state, { type: "Walk", to: "mercado" });
    expect(describeEvent(walked.events[0], viewFor(walked.state, 0))).toBe("Você foi de Casa para Mercado. Custo: 1 h (−1 h pelo sono).");
    const mattress = step(game(), { type: "DoAction", placeId: "home", actionId: "rest" });
    expect(describeEvent(mattress.events[0], viewFor(mattress.state, 0))).toMatch(/colchão no chão, sem bônus de tempo/);
  });
});

describe("subtítulo da lista de Destinos", () => {
  const summary = (id: string, state: GameState = game()) => destinationSummary(viewFor(state, state.turn), id);

  it("deriva o tipo de cada ação dos dados dela", () => {
    const tag = (placeId: string, actionId: string) => offerTag(offersAt(placeId).find((offer) => offer.actionId === actionId)!);
    expect(tag("agencia", "apply_job")).toBe("trabalho");
    expect(tag("fastfood", "work_shift")).toBe("trabalho");
    expect(tag("fastfood", "eat_fast")).toBe("comida");
    expect(tag("mercado", "buy_food")).toBe("comida");
    expect(tag("home", "cook")).toBe("comida");
    expect(tag("home", "rest")).toBe("moradia");
    expect(tag("cobertura", "move_nice")).toBe("moradia");
    expect(tag("universidade", "study")).toBe("estudo");
    expect(tag("parque", "walk_park")).toBe("lazer");
    expect(tag("centro_cultural", "culture")).toBe("lazer");
    expect(tag("academia", "train")).toBe("saude");
    expect(tag("shopping", "buy_bed")).toBe("compras");
    expect(tag("terminal", "buy_ticket")).toBe("transporte");
    expect(tag("revenda", "buy_car")).toBe("transporte");
  });

  it("junta os tipos do lugar sem repetir, trabalho primeiro", () => {
    expect(summary("agencia").text).toBe("Trabalho");
    expect(summary("fastfood").text).toBe("Trabalho · comida");
    expect(summary("mercado").text).toBe("Trabalho · comida");
    expect(summary("academia").text).toBe("Trabalho · saúde");
    expect(summary("universidade").text).toBe("Trabalho · estudo");
    expect(summary("centro_cultural").text).toBe("Trabalho · lazer");
    expect(summary("parque").text).toBe("Lazer · saúde");
    expect(summary("shopping").text).toBe("Compras");
    expect(summary("terminal").text).toBe("Transporte");
    expect(summary("revenda").text).toBe("Transporte");
    expect(summary("banco")).toEqual({ text: "Banco", empty: false });
  });

  it("o subtítulo não é escrito por lugar: nenhum destino guarda o seu, e todo lugar com ação ganha um", () => {
    for (const [id, venue] of Object.entries(venueById)) expect(venue, id).not.toHaveProperty("summary");
    for (const place of map.places) {
      const { text, empty } = summary(place.id);
      expect(text.length, place.id).toBeGreaterThan(0);
      if (!empty) expect(text, place.id).toMatch(/^[A-ZÀ-Ý]/);
    }
  });

  it("moradia e cozinha seguem o que o jogador pode usar", () => {
    expect(summary("home").text).toBe("Moradia"); // sem geladeira, “cozinhar” não aparece
    expect(summary("home", game({ fridge: true })).text).toBe("Comida · moradia");
    expect(summary("cobertura").text).toBe("Moradia"); // visita: só a mudança
    expect(summary("cobertura", game({ fridge: true }, "nice")).text).toBe("Comida · moradia");
  });

  it("o apartamento deixado para trás fica sem ações, como um lugar vazio", () => {
    expect(summary("home", game({}, "nice"))).toEqual({ text: "Sem serviços", empty: true });
  });
});

describe("lugares sem nenhuma ação", () => {
  const emptyIds = ["cinema", "clinica", "padaria", "cafe", "barbearia", "floricultura", "livraria", "lavanderia"];

  it("os oito lugares vazios têm o texto neutro e o estado vazio, e nenhum outro lugar (com a moradia padrão)", () => {
    const state = game();
    for (const place of map.places) {
      const result = destinationSummary(viewFor(state, state.turn), place.id);
      expect(result.empty, place.id).toBe(emptyIds.includes(place.id));
      if (result.empty) expect(result.text).toBe("Sem serviços");
    }
  });

  it("o texto neutro e o aviso do lugar não usam palavras de rascunho", () => {
    expect(destinationSummary(viewFor(game(), 0), "cinema").text).not.toMatch(devText);
    for (const id of emptyIds) expect(venueById[id].about, id).not.toMatch(devText);
  });
});
