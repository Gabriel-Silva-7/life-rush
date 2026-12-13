import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import newspaper from "../content/newspaper.json";
import {
  autoplay, decodeSave, drawNews, effectTextOf, encodeSave, findOffer, headlineById, headlines, hitsTarget, legalActions, newGame, newsMoneyCap, noNewsWeight,
  isMandatory, offerBlocker, offerPrice, offers, turnPreview, SAVE_VERSION, setupSession, soloSeats, startSession, step, stepBot, travelQuote, viewFor, walkExtraWith,
} from "../rules";
import type { GameEvent, GameState, Session } from "../rules";
import { placeById } from "../rules/core";
import { at, endWeek, fresh, me, patch } from "./helpers";

type Rec = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const table = [
  ["Greve no Centro", "O movimento parou e alguns serviços vão abrir mais tarde.", "Agência fechada nesta semana."],
  ["Maré de vento", "O vento espalhou areia e folhas por várias ruas da orla.", "Caminhar a pé demora mais nesta semana."],
  ["Calor de rachar", "A cidade acordou quente e o sol promete acompanhar o dia todo.", "Ações ao ar livre dão −{valor} Saúde nesta semana."],
  ["Semana da leitura", "Bibliotecas e espaços de estudo estão com programação aberta.", "Estudar rende +{valor} Educação nesta semana."],
  ["Pane no pagamento", "O sistema de pagamentos está instável em vários comércios.", "Compras custam +{valor} Dinheiro nesta semana."],
  ["Mutirão de saúde", "A cidade organizou atividades gratuitas de cuidado e movimento.", "Treinar custa −{valor} Dinheiro nesta semana."],
  ["Festival de bairro", "Tem música e apresentações espalhadas pela cidade.", "Atividades de lazer dão +{valor} Felicidade nesta semana."],
  ["Chuva na orla", "Uma chuva persistente deixou as calçadas escorregadias.", "Caminhar a pé demora mais nesta semana."],
  ["Dia de portas abertas", "Espaços culturais recebem visitantes e curiosos.", "Ações culturais custam −{valor} Dinheiro nesta semana."],
] as const;

const typeOf = (id: string | null) => headlineById(id)?.type ?? null;
const withNews = (state: GameState, news: string | null): GameState => ({ ...state, news });

/** As manchetes de cada semana de uma partida inteira jogada pelos bots (o jogador 0 também como bot). */
function newsOfGame(seed: number): (string | null)[] {
  let state = newGame(seed);
  const weeks: (string | null)[] = [state.news];
  for (let guard = 0; guard < 20_000 && state.phase === "playing"; guard++) {
    const result = stepBot(state, state.turn === 0 ? "bot_grana" : undefined);
    for (const event of result.events) if (event.type === "WeekStarted") weeks.push(event.news);
    state = result.state;
  }
  expect(state.phase).toBe("ended");
  return weeks;
}

describe("A Gazeta do Corre: conteúdo", () => {
  it("carrega os 9 textos exatos, cada um com efeito, duração de 1 semana e peso", () => {
    expect(headlines).toHaveLength(9);
    expect(headlines.map((h) => [h.headline, h.text, h.effectText])).toEqual(table.map((row) => [...row]));
    for (const headline of headlines) {
      expect(headline.weeks).toBe(1);
      expect(headline.weight).toBeGreaterThan(0);
      expect(headline.effect.kind).toMatch(/^(closed|walkHours|price|gain)$/);
      expect(effectTextOf(headline)).not.toContain("{valor}");
      // dica de missão: campo opcional, ainda sem uso
      expect(headline.hint === undefined || typeof headline.hint === "string").toBe(true);
    }
    expect(new Set(headlines.map((h) => h.id)).size).toBe(9);
    // a feira na praça saiu: o passeio no parque já é grátis, então ela não mudava nada
    expect(headlineById("feira_praca")).toBeUndefined();
    expect(noNewsWeight).toBeGreaterThan(0);
  });

  it("Maré de vento e Chuva na orla são o mesmo tipo de efeito; as outras sete são tipos distintos", () => {
    expect(typeOf("mare_vento")).toBe(typeOf("chuva_orla"));
    expect(new Set(headlines.map((h) => h.type)).size).toBe(8);
  });

  it("efeitos de dinheiro são pequenos (até o teto) e todo alvo de manchete existe no catálogo", () => {
    expect(newsMoneyCap).toBeLessThanOrEqual(5);
    for (const headline of headlines) {
      const effect = headline.effect;
      if (effect.kind === "price") expect(Math.abs(effect.money)).toBeLessThanOrEqual(newsMoneyCap);
      if (effect.kind === "price" || effect.kind === "gain") expect(offers.some((offer) => hitsTarget(effect.target, offer)), headline.id).toBe(true);
      if (effect.kind === "closed") expect(placeById(effect.placeId), headline.id).toBeDefined();
    }
    expect(newspaper.walkExtraCap).toBe(1);
  });
});

describe("A Gazeta do Corre: sorteio", () => {
  it("no máximo 1 manchete por semana e nunca o mesmo tipo em semanas seguidas (cadeia longa do PRNG)", () => {
    let rng = 12345;
    let previous: string | null = null;
    let none = 0;
    const seen = new Set<string>();
    for (let i = 0; i < 5000; i++) {
      const draw = drawNews(rng, previous);
      if (previous !== null && draw.id !== null) expect(typeOf(draw.id)).not.toBe(typeOf(previous));
      if (draw.id === null) none++;
      else seen.add(draw.id);
      rng = draw.rngState;
      previous = draw.id;
    }
    expect(seen.size).toBe(9);
    // há semanas sem manchete
    expect(none).toBeGreaterThan(500);
  });

  it("numa partida inteira: uma manchete (ou nenhuma) por semana, sem repetir tipo, e a mesma semente repete as manchetes", () => {
    for (const seed of [1, 2, 3]) {
      const weeks = newsOfGame(seed);
      expect(weeks).toHaveLength(12);
      for (let i = 1; i < weeks.length; i++) {
        if (weeks[i] !== null && weeks[i - 1] !== null) expect(typeOf(weeks[i])).not.toBe(typeOf(weeks[i - 1]));
      }
    }
    expect(newsOfGame(5)).toEqual(newsOfGame(5));
  });

  it("a manchete sai na abertura da semana, antes de qualquer ação, e é a mesma para todos", () => {
    const state = newGame(4);
    const views = state.players.map((_, index) => viewFor(state, index));
    for (const view of views) expect(view.news).toBe(state.news);
    // nada foi jogado ainda: todos têm as horas cheias e o evento pessoal pendente
    for (const player of state.players) expect(player.hours).toBe(balance.hoursPerWeek);
  });
});

describe("A Gazeta do Corre: efeitos", () => {
  it("o efeito vale só naquela semana e expira na virada (com aviso no resumo)", () => {
    let state = withNews(at(fresh(1), "academia", { cash: 100 }), "mutirao_saude");
    const train = findOffer("academia", "train")!;
    expect(offerPrice(train, undefined, state.news)).toBe(10);
    const done = step(state, { type: "DoAction", placeId: "academia", actionId: "train" });
    expect(me(done.state).cash).toBe(90);
    // a virada: o resumo diz qual manchete acabou; a semana seguinte nunca repete o tipo
    let events: GameEvent[] = [];
    for (let i = 0; i < 4; i++) {
      const result = step(state, { type: "EndWeek" });
      events = [...events, ...result.events];
      state = result.state;
    }
    const ended = events.find((e) => e.type === "WeekEnded");
    expect(ended?.type === "WeekEnded" && ended.summary.news).toBe("mutirao_saude");
    expect(state.news).not.toBe("mutirao_saude");
    expect(offerPrice(train, undefined, state.news)).toBe(15);
  });

  it("descontos nunca deixam preço negativo; acréscimos têm teto", () => {
    for (const headline of headlines) {
      for (const offer of offers) {
        const price = offerPrice(offer, undefined, headline.id);
        expect(price).toBeGreaterThanOrEqual(0);
        expect(Math.abs(price - offerPrice(offer))).toBeLessThanOrEqual(newsMoneyCap);
      }
    }
    // nenhuma manchete muda o preço do passeio no parque, que é grátis
    for (const headline of headlines) expect(offerPrice(findOffer("parque", "walk_park")!, undefined, headline.id)).toBe(0);
    expect(offerPrice(findOffer("centro_cultural", "culture")!, undefined, "portas_abertas")).toBe(5);
    expect(offerPrice(findOffer("mercado", "buy_food")!, undefined, "pane_pagamento")).toBe(27);
    // o bilhete de ônibus não é compra no comércio
    expect(offerPrice(findOffer("terminal", "buy_ticket")!, undefined, "pane_pagamento")).toBe(offerPrice(findOffer("terminal", "buy_ticket")!));
    // nada de aluguel: o preço do aluguel é o do patamar, com ou sem manchete
    for (const rent of offers.filter((offer) => offer.rent)) {
      for (const headline of headlines) expect(offerPrice(rent, { housing: { tier: "cheap" } }, headline.id)).toBe(offerPrice(rent, { housing: { tier: "cheap" } }));
    }
    // as manchetes de preço só atingem ações com a marca, a ação ou o lazer do alvo: nunca aluguel, pet, bico ou renegociação
    for (const headline of headlines) {
      for (const offer of offers.filter((o) => o.rent || o.petCare || o.pay !== undefined || o.renegotiate)) {
        expect(offerPrice(offer, { housing: { tier: "couch" } }, headline.id), `${headline.id} ${offer.actionId}`).toBe(offerPrice(offer, { housing: { tier: "couch" } }));
      }
    }
  });

  it("ganhos: estudar rende mais Educação, o calor tira Saúde ao ar livre e o festival dá Felicidade no lazer", () => {
    const study = (news: string | null) => step(withNews(at(fresh(1), "universidade", { cash: 100, education: 10 }), news), { type: "DoAction", placeId: "universidade", actionId: "study" });
    const s0 = study(null).events[0];
    const s1 = study("semana_leitura").events[0];
    expect(s0.type === "ActionDone" && s1.type === "ActionDone" && s1.deltas.education - s0.deltas.education).toBe(2);
    const park = (news: string | null) => step(withNews(at(fresh(1), "parque", { health: 50, happiness: 40 }), news), { type: "DoAction", placeId: "parque", actionId: "walk_park" }).events[0];
    const p0 = park(null);
    const hot = park("calor_rachar");
    const fest = park("festival_bairro");
    if (p0.type !== "ActionDone" || hot.type !== "ActionDone" || fest.type !== "ActionDone") throw new Error("ação recusada");
    expect(hot.deltas.health - p0.deltas.health).toBe(-2);
    expect(fest.deltas.happiness - p0.deltas.happiness).toBe(2);
  });

  it("caminhadas: +1 h a pé com a manchete, sem somar com a chuva além de +1 h; ônibus e carro não sentem", () => {
    const actor = { hours: 60, cash: 100, debt: 0, transport: { car: true, ticket: false, pass: 0 }, restBonus: null };
    const home = placeById("home")!;
    const far = placeById("universidade")!;
    const foot = (weather: "normal" | "rain", news: string | null) => travelQuote(actor, weather, home, far, "foot", undefined, news).hours;
    const base = foot("normal", null);
    expect(foot("normal", "mare_vento")).toBe(base + 1);
    expect(foot("normal", "chuva_orla")).toBe(base + 1);
    expect(foot("rain", null)).toBe(base + 1);
    expect(foot("rain", "chuva_orla")).toBe(base + 1);
    expect(walkExtraWith(1, 1)).toBe(1);
    expect(travelQuote(actor, "normal", home, far, "car", undefined, "mare_vento").hours).toBe(travelQuote(actor, "normal", home, far, "car").hours);
    // o motor cobra a mesma cotação
    const walked = step(withNews(fresh(1), "mare_vento"), { type: "Walk", to: "universidade" }).events[0];
    expect(walked.type === "Walked" && walked.hours).toBe(base + 1);
  });

  it("Greve fecha a Agência: candidatura recusada, some das ações legais e os bots seguem jogando", () => {
    const state = withNews(at(fresh(1), "agencia", { job: null }), "greve_centro");
    const apply = offers.find((offer) => offer.kind === "apply")!;
    expect(offerBlocker(me(state), apply, state.week, state.news)).toBe("place_closed");
    expect(offerBlocker(me(state), apply, state.week, null)).toBeNull();
    // o que é obrigatório nunca fecha pela manchete (a mesma regra da pegadinha de fechar lugar)
    for (const offer of offers.filter((o) => isMandatory(o))) {
      const there = withNews(at(fresh(1), offer.placeId, { job: null }), "greve_centro");
      expect(offerBlocker(me(there), offer, there.week, there.news)).not.toBe("place_closed");
    }
    // nem a prévia: o mesmo motivo que o motor dá
    const preview = turnPreview(state, "agencia", "apply_job", apply.job!);
    expect(preview?.blocker?.reason).toBe("place_closed");
    const refused = step(state, { type: "DoAction", placeId: "agencia", actionId: "apply_job", params: { jobId: apply.job! } });
    expect(refused.state).toBe(state);
    expect(refused.events[0]).toMatchObject({ type: "ActionRejected", reason: "place_closed" });
    expect(legalActions(state).some((a) => a.type === "DoAction" && a.placeId === "agencia")).toBe(false);
    // caminhar até lá continua valendo
    expect(step(at(state, "home"), { type: "Walk", to: "agencia" }).events[0].type).toBe("Walked");

    // quatro bots sem emprego, parados na Agência fechada: a semana fecha e ninguém se candidata
    let bots: GameState = { ...state, players: state.players.map((p, i) => ({ ...p, kind: "bot", profile: ["bot_grana", "bot_zen", "bot_estudo", "bot_grana"][i], placeId: "agencia", job: null })) };
    let applied = false;
    for (let guard = 0; guard < 2000 && bots.week === 1; guard++) {
      const result = stepBot(bots);
      applied ||= result.events.some((e) => e.type === "ActionDone" && e.actionId === "apply_job");
      bots = result.state;
    }
    expect(bots.week).toBe(2);
    expect(applied).toBe(false);
  });

  it("partidas inteiras de bots terminam com as manchetes valendo (nada trava)", () => {
    for (const seed of [11, 12, 13, 14]) expect(autoplay(newGame(seed), "bot_zen").phase).toBe("ended");
  });
});

describe("A Gazeta do Corre: save", () => {
  const session = (): Session => startSession(setupSession(soloSeats(), 3)).session;

  it("a manchete ativa vai para o save e volta igual", () => {
    let s = session();
    s = { ...s, game: { ...s.game!, news: "greve_centro" } };
    const parsed = decodeSave(encodeSave(s, 0)!);
    expect(parsed).toMatchObject({ ok: true, contentChanged: false });
    if (parsed.ok) expect(parsed.session.game!.news).toBe("greve_centro");
  });

  it("migra v9 → v10: sem manchete na semana em andamento nem no resumo; o original não muda", () => {
    expect(SAVE_VERSION).toBeGreaterThanOrEqual(14);
    const s = session();
    const game = { ...(s.game as unknown as Rec) };
    delete game.news;
    delete game.order;
    const summary = endWeek(fresh(3)).lastSummary as unknown as Rec;
    const { news: dropped, ...legacySummary } = summary;
    void dropped;
    const v9 = { saveVersion: 9, contentVersion: s.game!.contentVersion, name: null, seenWeek: 0, session: { ...s, game: { ...game, lastSummary: legacySummary } } };
    const text = JSON.stringify(v9);
    const parsed = decodeSave(text);
    expect(parsed).toMatchObject({ ok: true, from: 9 });
    if (!parsed.ok) return;
    expect(parsed.session.game!.news).toBeNull();
    expect(parsed.session.game!.lastSummary!.news).toBeNull();
    expect(JSON.stringify(v9)).toBe(text);
  });

  it("manchete que não existe: com o mesmo conteúdo é save danificado; com outro conteúdo a semana segue sem ela", () => {
    const s = session();
    const bad = { ...s, game: { ...s.game!, news: "manchete_antiga" } };
    expect(decodeSave(encodeSave(bad, 0)!)).toMatchObject({ ok: false, refusal: "corrupt" });
    const raw = JSON.parse(encodeSave(bad, 0)!);
    const old = { ...raw.contentVersion, catalog: raw.contentVersion.catalog - 1 };
    const changed = { ...raw, contentVersion: old, session: { ...raw.session, game: { ...raw.session.game, contentVersion: old } } };
    const parsed = decodeSave(JSON.stringify(changed));
    expect(parsed).toMatchObject({ ok: true, contentChanged: true });
    if (parsed.ok) expect(parsed.session.game!.news).toBeNull();
  });

  it("save com a Feira na praça (manchete que saiu) abre como semana sem manchete, sem mudar a versão do save", () => {
    const s = session();
    const summary = endWeek(fresh(3)).lastSummary!;
    const old = { ...s, game: { ...s.game!, news: "feira_praca", lastSummary: { ...summary, news: "feira_praca" } } };
    const text = encodeSave(old, 0)!;
    expect(JSON.parse(text).saveVersion).toBe(SAVE_VERSION);
    const parsed = decodeSave(text);
    expect(parsed).toMatchObject({ ok: true, from: SAVE_VERSION, contentChanged: false });
    if (!parsed.ok) return;
    expect(parsed.session.game!.news).toBeNull();
    expect(parsed.session.game!.lastSummary!.news).toBeNull();
    // o resto da partida fica como foi gravado
    expect({ ...parsed.session.game!, news: "feira_praca", lastSummary: { ...parsed.session.game!.lastSummary!, news: "feira_praca" } }).toEqual(old.game);
    // gravado de novo, abre igual
    expect(decodeSave(encodeSave(parsed.session, 0)!)).toMatchObject({ ok: true, session: parsed.session });
  });

  it("o patch de helpers deixa a manchete de lado (base previsível)", () => {
    expect(fresh(1).news).toBeNull();
    expect(patch(fresh(1), { cash: 1 }).news).toBeNull();
  });
});
