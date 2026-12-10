import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import { actionPreview, decodeSave, encodeSave, findOffer, leisureRepeatBps, sessionFromGame, step, v12ToV13 } from "../rules";
import type { GameState } from "../rules";
import { at, fresh, me, patch } from "./helpers";

const walk = { type: "DoAction", placeId: "parque", actionId: "walk_park" } as const;

/** Faz o passeio na praça, com atributos no meio da faixa (sem ganho reduzido nem teto). */
function park(state: GameState): GameState {
  const result = step(state, walk);
  expect(result.events[0]?.type).toBe("ActionDone");
  return result.state;
}

const midway = (state: GameState) => at(state, "parque", { health: 40, happiness: 40, stress: 50, hours: balance.hoursPerWeek });

describe("lazer decrescente", () => {
  it("a 1ª vez na semana dá o efeito cheio, a 2ª metade e a 3ª nada (inclusive o alívio de Estresse)", () => {
    expect(balance.leisureRepeat.bps).toEqual([10000, 5000, 0]);
    let state = midway(fresh(1));
    const deltas: number[][] = [];
    for (let i = 0; i < 3; i++) {
      const before = me(state);
      state = park(state);
      const after = me(state);
      deltas.push([after.health - before.health, after.happiness - before.happiness, after.stress - before.stress]);
    }
    // Passeio: Saúde +1, Felicidade +2, Estresse −4. Metade arredonda em direção a zero.
    expect(deltas).toEqual([[1, 2, -4], [0, 1, -2], [0, 0, 0]]);
    expect(me(state).leisureUses).toEqual({ walk_park: 3 });
    // A marca de lazer continua contando todas as vezes.
    expect(me(state).leisureThisWeek).toBe(3);
  });

  it("a contagem é por ação: outra ação de lazer começa cheia", () => {
    let state = midway(fresh(1));
    state = park(park(state));
    state = patch(state, { placeId: "centro_cultural", cash: 100 });
    const before = me(state);
    const culture = step(state, { type: "DoAction", placeId: "centro_cultural", actionId: "culture" });
    expect(me(culture.state).happiness - before.happiness).toBe(6);
  });

  it("vale para passeio, exposição, academia e descanso na praça; descansar em casa e estudar não diminuem", () => {
    const used = { leisureUses: { walk_park: 1, culture: 1, train: 1, rest_park: 1, rest: 5, study: 5 } };
    for (const id of ["walk_park", "rest_park"]) expect(leisureRepeatBps(used, findOffer("parque", id)!)).toBe(5000);
    expect(leisureRepeatBps(used, findOffer("centro_cultural", "culture")!)).toBe(5000);
    expect(leisureRepeatBps(used, findOffer("academia", "train")!)).toBe(5000);
    expect(leisureRepeatBps(used, findOffer("home", "rest")!)).toBe(10000);
    expect(leisureRepeatBps(used, findOffer("universidade", "study")!)).toBe(10000);
  });

  it("a prévia mostra o efeito real desta vez", () => {
    const offer = findOffer("parque", "walk_park")!;
    const first = midway(fresh(1));
    const second = park(first);
    const third = park(second);
    const nominal = (state: GameState) => Object.fromEntries(actionPreview(me(state), state.weather, offer).attributes.map((change) => [change.attribute, change.nominal]));
    expect(nominal(first)).toEqual({ health: 1, happiness: 2, stress: -4 });
    expect(nominal(second)).toEqual({ happiness: 1, stress: -2 });
    expect(nominal(third)).toEqual({});
  });

  it("a contagem zera na semana seguinte", () => {
    let state = park(midway(fresh(1)));
    expect(me(state, 0).leisureUses).toEqual({ walk_park: 1 });
    for (let k = 0; k < state.players.length; k++) state = step(state, { type: "EndWeek" }).state;
    expect(state.week).toBe(2);
    expect(me(state, 0).leisureUses).toEqual({});
  });

  it("save v12 → v13: cada jogador ganha a contagem vazia; o save novo abre de novo", () => {
    const raw = { saveVersion: 12, session: { seed: 1, game: { players: [{ name: "a" }, { name: "b", leisureUses: { culture: 1 } }] } } };
    expect(v12ToV13(raw)).toMatchObject({ saveVersion: 13, session: { game: { players: [{ name: "a", leisureUses: {} }, { name: "b", leisureUses: { culture: 1 } }] } } });
    expect(v12ToV13({ saveVersion: 12, session: { game: { players: [1] } } })).toBeNull();
    const state = park(midway(fresh(1)));
    const decoded = decodeSave(encodeSave(sessionFromGame(state, 1), 0)!);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) expect(decoded.session.game?.players[0].leisureUses).toEqual({ walk_park: 1 });
  });
});
