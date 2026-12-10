import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import catalog from "../content/catalog.json";
import eventsData from "../content/events.json";
import map from "../content/map.json";
import { newGame, step, stepRaw } from "../rules";
import type { Action, GameState } from "../rules";
import { drawEvent } from "../rules/events";
import { drawNews } from "../rules/news";
import { drawBelow, nextRandom } from "../rules/rng";
import { at, fresh, me, patch } from "./helpers";

const endTurns = (state: GameState, count: number): GameState => {
  let current = state;
  for (let i = 0; i < count; i++) current = step(current, { type: "EndWeek" }).state;
  return current;
};
/** Resolve o evento pendente do jogador ativo com a primeira opção que a regra aceita. */
function resolveEvent(state: GameState): GameState {
  const player = me(state);
  if (!player.pendingEvent) return state;
  const event = eventsData.events.find((e) => e.id === player.pendingEvent)!;
  for (let optionIndex = 0; optionIndex < event.options.length; optionIndex++) {
    const result = step(state, { type: "ChooseEvent", eventId: event.id, optionIndex });
    if (result.state !== state) return result.state;
  }
  throw new Error("nenhuma opção aceita");
}

describe("partida solo: estado inicial", () => {
  it("abre a semana 1 com humano + 3 bots (4 participantes), 60 h cada, evento pendente para todos e objetivos escondidos (3 distintos + 1 repetição)", () => {
    const start = newGame(1);
    expect(start.contentVersion).toMatchObject({ balance: balance.version, map: map.version, catalog: catalog.version });
    expect(start).toMatchObject({ week: 1, phase: "playing", turn: 0, lastSummary: null, result: null });
    expect(start.players.map((p) => [p.name, p.kind, p.profile])).toEqual([
      ["Você", "human", null],
      ["Bot Grana", "bot", "bot_grana"],
      ["Bot Zen", "bot", "bot_zen"],
      ["Bot Estudo", "bot", "bot_estudo"],
    ]);
    for (const player of start.players) {
      expect(player).toMatchObject({ placeId: "home", hours: balance.hoursPerWeek, hospitalCount: 0, burnoutNext: false, eliminated: false, cash: balance.start.cash, bank: 0, debt: 0 });
      expect(player.housing).toEqual({ tier: "couch", rentDueIn: 4, rentPaid: false, rentLast: null, rentNotice: false, rentArrears: 0, evictionNotice: 0, evicted: false, homeless: false, evictionCard: false });
      expect(player.objective.revealed).toBe(false);
      expect(eventsData.events.map((e) => e.id)).toContain(player.pendingEvent);
    }
    // Os três tipos, distintos, para os três primeiros; o 4º repete exatamente um deles (escolhido pela semente).
    const ids = start.players.map((p) => p.objective.id);
    expect(new Set(ids.slice(0, 3)).size).toBe(3);
    expect(ids.slice(0, 3)).toContain(ids[3]);
    expect(["normal", "rain"]).toContain(start.weather);
  });

  it("usa a ordem do RNG: objetivos (2 amostras; a repetição do 4º participante sai de um fluxo próprio, sem gastar amostra), clima, evento de cada jogador (uma amostra cada), manchete (uma amostra)", () => {
    const seed = 12345;
    let s = seed >>> 0;
    s = drawBelow(s, 3).rngState; // embaralhamento dos objetivos
    s = drawBelow(s, 2).rngState;
    const weather = drawBelow(s, 10_000);
    s = weather.rngState;
    const picks: string[] = [];
    for (let i = 0; i < 4; i++) {
      const draw = drawEvent(s, [], balance.start.cash, 1);
      s = draw.rngState;
      picks.push(draw.id);
    }
    const news = drawNews(s, null);
    s = news.rngState;
    const start = newGame(seed);
    expect(start.news).toBe(news.id);
    expect(start.rngState).toBe(s);
    expect(start.players.map((p) => p.pendingEvent)).toEqual(picks);
    expect(start.weather).toBe(weather.value < 7500 ? "normal" : "rain");
  });

  it("amostra o PRNG do contrato e distribui dentro do intervalo", () => {
    expect(nextRandom(1)).toBe(1_015_568_748);
    let s = 99;
    const counts = [0, 0, 0];
    for (let i = 0; i < 3000; i++) {
      const d = drawBelow(s, 3);
      s = d.rngState;
      counts[d.value]++;
    }
    for (const c of counts) expect(c).toBeGreaterThan(850);
  });
});

describe("Walk: tarifa do mapa e recusas idempotentes", () => {
  it("cobra 1 + floor(|zonaA − zonaB| ÷ 2) e mais 1 h na chuva", () => {
    const start = fresh(1);
    const H = balance.hoursPerWeek;
    expect(me(step(start, { type: "Walk", to: "universidade" }).state)).toMatchObject({ placeId: "universidade", hours: H - 2 });
    expect(me(step(start, { type: "Walk", to: "agencia" }).state).hours).toBe(H - 1);
    const rain = { ...start, weather: "rain" as const };
    expect(me(step(rain, { type: "Walk", to: "universidade" }).state).hours).toBe(H - 3);
    expect(step(rain, { type: "Walk", to: "agencia" }).events).toEqual([{ type: "Walked", player: 0, from: "home", to: "agencia", hours: 2 }]);
    expect(start.players[0].placeId).toBe("home"); // entrada intacta
  });

  it("aceita o custo exato e recusa o caro demais devolvendo o mesmo objeto de estado", () => {
    const state = at(fresh(1), "home", {}, 1);
    const rejected = step(state, { type: "Walk", to: "universidade" });
    expect(rejected.state).toBe(state);
    expect(rejected.events).toEqual([{ type: "WalkRejected", player: 0, to: "universidade", reason: "insufficient_hours" }]);
    // só o custo (sem o encerramento automático da semana, que tem teste próprio)
    expect(me(stepRaw(state, { type: "Walk", to: "agencia" }).state)).toMatchObject({ placeId: "agencia", hours: 0 });
  });

  it("recusa destino inexistente e a posição atual sem mudar o estado, e repetir a recusa dá o mesmo resultado", () => {
    const state = fresh(1);
    const unknown = step(state, { type: "Walk", to: "inexistente" });
    expect(unknown.state).toBe(state);
    expect(unknown.events).toEqual([{ type: "WalkRejected", player: 0, to: "inexistente", reason: "unknown_destination" }]);
    const same = step(state, { type: "Walk", to: "home" });
    expect(same.state).toBe(state);
    expect(same.events).toEqual([{ type: "WalkRejected", player: 0, to: "home", reason: "same_place" }]);
    expect(step(same.state, { type: "Walk", to: "home" })).toEqual(same);
  });

  it("nunca deixa as horas negativas, em nenhuma sequência de ações", () => {
    let state = fresh(3);
    const places = ["universidade", "agencia", "mercado", "home", "parque"];
    for (let i = 0; i < 40; i++) {
      state = step(state, { type: "Walk", to: places[i % places.length] }).state;
      state = step(state, { type: "DoAction", placeId: me(state).placeId, actionId: "rest" }).state;
      expect(me(state).hours).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("turno ativo e evento pendente", () => {
  it("só age o jogador do turno: `by` de outro jogador é recusado sem mudar o estado", () => {
    const state = fresh(1);
    for (const action of [
      { type: "Walk", to: "agencia", by: 1 },
      { type: "DoAction", placeId: "home", actionId: "rest", by: 2 },
      { type: "EndWeek", by: 1 },
    ] as const satisfies readonly Action[]) {
      const result = step(state, action);
      expect(result.state).toBe(state);
      expect(result.events[0]).toMatchObject({ reason: "not_your_turn" });
    }
    expect(step(state, { type: "Walk", to: "agencia", by: 0 }).state).not.toBe(state);
  });

  it("evento pendente bloqueia Walk, DoAction e EndWeek até ser respondido; a resposta é única", () => {
    const state = patch(fresh(1), { pendingEvent: "convite_festa" });
    for (const action of [
      { type: "Walk", to: "agencia" },
      { type: "DoAction", placeId: "home", actionId: "rest" },
      { type: "EndWeek" },
    ] as const satisfies readonly Action[]) {
      const result = step(state, action);
      expect(result.state).toBe(state);
      expect(result.events[0]).toMatchObject({ reason: "event_pending" });
    }
    const chosen = step(state, { type: "ChooseEvent", eventId: "convite_festa", optionIndex: 1 });
    expect(me(chosen.state)).toMatchObject({ pendingEvent: null, stress: 22, hours: balance.hoursPerWeek });
    const again = step(chosen.state, { type: "ChooseEvent", eventId: "convite_festa", optionIndex: 1 });
    expect(again.state).toBe(chosen.state);
    expect(again.events[0]).toMatchObject({ type: "EventRejected", reason: "no_event" });
  });

  it("encerrar o turno passa a vez; o último fecha a semana e a semana seguinte abre com o próximo da rotação", () => {
    let state = fresh(1);
    const first = step(state, { type: "EndWeek" });
    expect(first.events).toEqual([{ type: "TurnEnded", player: 0 }, { type: "TurnStarted", player: 1 }]);
    expect(first.state).toMatchObject({ week: 1, turn: 1 });
    state = resolveEvent(first.state);
    state = step(state, { type: "EndWeek" }).state;
    expect(state).toMatchObject({ week: 1, turn: 2 });
    state = resolveEvent(state);
    state = step(state, { type: "EndWeek" }).state;
    expect(state).toMatchObject({ week: 1, turn: 3 });
    state = resolveEvent(state);
    const closed = step(state, { type: "EndWeek" });
    expect(closed.state).toMatchObject({ week: 2, turn: 1, order: [1, 2, 3, 0], phase: "playing" });
    expect(closed.events.map((e) => e.type)).toEqual(["TurnEnded", "WeekEnded", "WeekStarted"]);
    for (const player of closed.state.players) {
      expect(player.hours).toBe(balance.hoursPerWeek);
      expect(player.pendingEvent).not.toBeNull();
    }
  });
});

describe("determinismo", () => {
  const script: readonly Action[] = [
    { type: "Walk", to: "mercado" },
    { type: "DoAction", placeId: "mercado", actionId: "buy_food" },
    { type: "Walk", to: "home" },
    { type: "DoAction", placeId: "home", actionId: "cook" },
    { type: "EndWeek" },
  ];

  function replay(seed: number) {
    let state = newGame(seed);
    const out: unknown[] = [];
    for (let week = 0; week < 3; week++) {
      for (let turn = 0; turn < 4; turn++) {
        state = resolveEvent(state);
        for (const action of script) {
          const result = step(state, action);
          state = result.state;
          out.push(result);
        }
      }
    }
    return { state, out };
  }

  it("a mesma semente e as mesmas entradas repetem estados e eventos", () => {
    expect(replay(1)).toEqual(replay(1));
    expect(replay(1).state.rngState).not.toBe(replay(2).state.rngState);
    expect(replay(1).state.week).toBe(4);
  });

  it("a semana nova gasta exatamente 6 amostras: clima + 4 eventos (um por participante) + manchete", () => {
    const state = fresh(5);
    const closed = endTurns(patch(patch(patch(state, { pendingEvent: null }, 1), { pendingEvent: null }, 2), { pendingEvent: null }, 3), 4);
    expect(closed.week).toBe(2);
    let s = state.rngState;
    for (let i = 0; i < 6; i++) s = nextRandom(s);
    expect(closed.rngState).toBe(s);
  });
});

describe("horas da semana: um parâmetro só (balance.json › hoursPerWeek)", () => {
  it("hoursPerWeek é 30 (reescala de 08/12) e toda semana normal reabre com ele", () => {
    expect(balance.hoursPerWeek).toBe(30);
    const closed = endTurns(fresh(1), 4);
    expect(closed.players.map((p) => p.hours)).toEqual([30, 30, 30, 30]);
  });
});
