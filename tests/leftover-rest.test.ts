import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import { step, stepRaw, weekHasRoom } from "../rules";
import { maintain } from "../rules/week";
import type { GameState } from "../rules";
import { describeEvent } from "../viewkit/describe";
import { maintenanceLines } from "../viewkit/flow";
import { moveText } from "../viewkit/lastChance";
import { SEMANA_CHEIA } from "../viewkit/time";
import { viewFor } from "../rules";
import { at, fresh, me, patch } from "./helpers";

// Hora que sobra vira descanso (Estresse −1 por hora na virada), e a semana encerra sozinha quando
// sobra 0 h ou nenhuma ação cabe nas horas que restam (contando a ida a pé).

const settled = (fields: Parameters<typeof patch>[1]) => ({ ...me(fresh(1), 0), mealsThisWeek: 3, leisureThisWeek: 1, ...fields });

describe("hora que sobra vira descanso", () => {
  it("o número vem de content/balance.json", () => {
    expect(balance.leftoverHourStress).toBe(-1);
  });

  it.each([[0, 0], [1, -1], [3, -3]])("com %i h sobrando, a virada alivia %i de Estresse", (hours, relief) => {
    const { report, player } = maintain(settled({ hours, stress: 40 }));
    expect(report.restStress).toBe(relief);
    // depois do descanso vem a pressão da cidade; nada mais muda o Estresse numa semana tranquila
    expect(player.stress).toBe(40 + relief + balance.weekEnd.cityStress);
  });

  it("o alívio para no zero e aparece no resumo da semana sem número de horas", () => {
    const { report } = maintain(settled({ hours: 3, stress: 1 }));
    expect(report.restStress).toBe(-1);
    const lines = maintenanceLines(maintain(settled({ hours: 3, stress: 40 })).report);
    expect(lines[0]).toBe("Descanso do tempo que sobrou: Estresse −3.");
    expect(lines.join(" ")).not.toMatch(/\d+\s?h\b|horas?/);
  });

  it("vale quando o jogador encerra a semana com horas sobrando", () => {
    let state: GameState = patch(fresh(1), { hours: 5, stress: 50, mealsThisWeek: 3, leisureThisWeek: 1 }, 0);
    for (let k = 0; k < state.players.length; k++) state = step({ ...state, players: state.players.map((p, i) => (i === state.turn && i !== 0 ? { ...p, hours: 0 } : p)) }, { type: "EndWeek" }).state;
    expect(state.week).toBe(2);
    expect(state.lastSummary?.players[0].maintenance.restStress).toBe(-5);
  });
});

describe("semana cheia: encerra sozinha", () => {
  it("sem horas depois de uma jogada, a semana encerra sozinha (TurnEnded com auto)", () => {
    const state = at(fresh(1), "parque", {}, 1);
    const result = step(state, { type: "DoAction", placeId: "parque", actionId: "walk_park" });
    expect(result.events.map((event) => event.type)).toContain("TurnEnded");
    expect(result.events.find((event) => event.type === "TurnEnded")).toMatchObject({ player: state.turn, auto: true });
    // a mesma jogada sem o encerramento automático só gasta a hora
    expect(stepRaw(state, { type: "DoAction", placeId: "parque", actionId: "walk_park" }).events.map((event) => event.type)).toEqual(["ActionDone"]);
  });

  it("com horas sobrando mas nenhuma ação cabendo (contando a ida), também encerra; com algo que cabe, não", () => {
    // no Terminal com 1 h e sem dinheiro: nada de graça cabe em 1 h ali, e qualquer ida a pé já passa de 1 h
    const stuck = at(fresh(1), "terminal", { cash: 0 }, 1);
    expect(weekHasRoom(me(stuck), stuck.weather, stuck.news, stuck.week)).toBe(false);
    const room = at(fresh(1), "parque", {}, 1);
    expect(weekHasRoom(me(room), room.weather, room.news, room.week)).toBe(true);
    // com muitas horas, sempre cabe algo
    expect(weekHasRoom(me(fresh(1)), "normal", null, 1)).toBe(true);
  });

  it("a jogada que deixa o jogador sem nada que caiba encerra a semana dele", () => {
    // na praça com 2 h: o passeio (1 h) deixa 1 h, e o passeio de novo ainda cabe; depois dele, 0 h encerra
    let state = at(fresh(1), "parque", {}, 2);
    const first = step(state, { type: "DoAction", placeId: "parque", actionId: "walk_park" });
    expect(first.events.some((event) => event.type === "TurnEnded")).toBe(false);
    state = first.state;
    const second = step(state, { type: "DoAction", placeId: "parque", actionId: "walk_park" });
    expect(second.events.find((event) => event.type === "TurnEnded")).toMatchObject({ auto: true });
  });

  it("o aviso é curto e não cita horas", () => {
    const state = at(fresh(1), "parque", {}, 1);
    const ended = step(state, { type: "DoAction", placeId: "parque", actionId: "walk_park" });
    const event = ended.events.find((item) => item.type === "TurnEnded")!;
    expect(describeEvent(event, viewFor(state, state.turn))).toBe(SEMANA_CHEIA);
    expect(SEMANA_CHEIA).toMatch(/^Semana cheia/);
    expect(SEMANA_CHEIA).not.toMatch(/\d/);
  });

  it("a “Última chance” sugere ações sem horas", () => {
    const text = moveText({ placeId: "universidade", actionId: "study", points: 8, hours: 3 } as never);
    expect(text).toBe("Estudar (Universidade): +8 pontos");
  });
});
