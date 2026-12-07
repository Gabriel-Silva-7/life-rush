import { describe, expect, it } from "vitest";
import { eventDefs, eventWeight, inEventWindow, newGame, objectiveIds, step, viewFor } from "../rules";
import type { PlayerState } from "../rules";
import { assignObjectives, maxObjectiveHolders, objectiveMet } from "../rules/objectives";
import { drawBelow, nextRandom } from "../rules/rng";
import { seedAt } from "./sim";

// Sorteio dos objetivos com 4 participantes: os três primeiros distintos (spec de
// design) e a 4ª vaga repete exatamente UM dos três tipos, escolhido pela semente, sem lugar fixo e sem gastar RNG.

const seeds = (n: number) => Array.from({ length: n }, (_, i) => seedAt(i));

describe("objetivos de 4 participantes", () => {
  it("a mesma semente dá sempre os mesmos objetivos", () => {
    for (const seed of seeds(20)) {
      expect(assignObjectives(seed, 4)).toEqual(assignObjectives(seed, 4));
      expect(newGame(seed).players.map((p) => p.objective.id)).toEqual(newGame(seed).players.map((p) => p.objective.id));
    }
  });

  it("os três primeiros são distintos e a 4ª vaga repete exatamente um dos três tipos (todos os tipos existem)", () => {
    for (const seed of [...seeds(200), 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
      const ids = assignObjectives(seed, 4).ids;
      expect(ids).toHaveLength(4);
      expect(new Set(ids.slice(0, 3))).toEqual(new Set(objectiveIds));
      expect(ids.slice(0, 3)).toContain(ids[3]);
      expect(new Set(ids).size).toBe(3);
      expect(ids.filter((id) => id === ids[3])).toHaveLength(2); // exatamente uma repetição
    }
  });

  it("entre várias sementes a repetição varia: nos três tipos e sem lugar fixo (não é sempre o do 1º lugar)", () => {
    const types = new Set<string>();
    const holders = new Set<number>();
    for (const seed of seeds(200)) {
      const ids = assignObjectives(seed, 4).ids;
      types.add(ids[3]);
      holders.add(ids.slice(0, 3).indexOf(ids[3]));
    }
    expect(types).toEqual(new Set(objectiveIds));
    expect(holders).toEqual(new Set([0, 1, 2]));
    // Sementes vizinhas (?seed=1, 2, 3…) também variam, não só as espalhadas.
    const neighbours = new Set(Array.from({ length: 30 }, (_, seed) => assignObjectives(seed, 4).ids[3]));
    expect(neighbours.size).toBe(3);
  });

  it("a distribuição entre os três tipos é equilibrada (cada lugar de 1 a 3 repete em cerca de 1/3)", () => {
    const count = [0, 0, 0];
    for (const seed of seeds(900)) {
      const ids = assignObjectives(seed, 4).ids;
      count[ids.slice(0, 3).indexOf(ids[3])]++;
    }
    for (const c of count) expect(c).toBeGreaterThan(240);
  });

  it("não avança nem usa o RNG principal: os 3 primeiros e o estado do RNG são os mesmos de 3 participantes", () => {
    for (const seed of seeds(50)) {
      const four = assignObjectives(seed, 4);
      const three = assignObjectives(seed, 3);
      expect(four.ids.slice(0, 3)).toEqual(three.ids);
      expect(four.rngState).toBe(three.rngState);
      // o sorteio original: 2 amostras (n = 3 e n = 2)
      expect(three.rngState).toBe(nextRandom(nextRandom(seed >>> 0)));
    }
  });

  it("newGame de 4: clima e sorteios ponderados da semana 1 preservam a ordem do RNG", () => {
    for (const seed of seeds(20)) {
      const state = newGame(seed);
      const afterObjectives = nextRandom(nextRandom(seed >>> 0));
      const weather = drawBelow(afterObjectives, 10_000);
      expect(state.weather).toBe(weather.value < 7500 ? "normal" : "rain");
      let s = weather.rngState;
      for (const player of state.players) {
        // Cada evento entra com o peso que a mão do jogador dá a ele (0 = fora do sorteio).
        const eligible = eventDefs.filter((def) => inEventWindow(def, 1)).map((def) => ({ id: def.id, weight: eventWeight(def, player.cash) })).filter((def) => def.weight > 0);
        const draw = drawBelow(s, eligible.reduce((total, def) => total + def.weight, 0));
        s = draw.rngState;
        let remaining = draw.value;
        const event = eligible.find(({ weight }) => (remaining -= weight) < 0);
        expect(player.pendingEvent).toBe(event?.id);
        expect(player.recentEvents).toEqual([event?.id]);
      }
      // por fim, a manchete do jornal (uma amostra)
      s = nextRandom(s);
      expect(state.rngState).toBe(s);
      expect(state.players).toHaveLength(4);
    }
  });

  it.each([
    ["sage", "education", 60],
    ["bonvivant", "happiness", 88],
    ["saver", "money", 1300],
  ] as const)("valida o limiar do objetivo %s", (id, field, threshold) => {
    const player = newGame(1).players[0];
    const state = { ...player, objective: { ...player.objective, id } };
    // O dinheiro do objetivo de poupar é mão mais banco, menos dívida.
    const set = (value: number): PlayerState => (field === "money" ? { ...state, cash: value, bank: 0, debt: 0 } : { ...state, [field]: value });
    expect(objectiveMet(set(threshold - 1))).toBe(false);
    expect(objectiveMet(set(threshold))).toBe(true);
    if (field === "money") {
      expect(objectiveMet({ ...state, cash: 100, bank: threshold, debt: 100 })).toBe(true);
      expect(objectiveMet({ ...state, cash: 0, bank: threshold, debt: 1 })).toBe(false);
    }
  });

  it("recusa mais de 4 participantes (só um objetivo pode se repetir)", () => {
    expect(maxObjectiveHolders).toBe(4);
    expect(() => assignObjectives(1, 5)).toThrow();
    expect(assignObjectives(1, 1).ids).toHaveLength(1);
    expect(assignObjectives(1, 2).ids).toHaveLength(2);
  });

  it("a repetição nunca vaza pela projeção: viewFor não traz objetivo alheio nem o próprio antes da semana 4", () => {
    for (const seed of seeds(20)) {
      const state = newGame(seed);
      for (let viewer = 0; viewer < 4; viewer++) {
        const view = viewFor(state, viewer);
        expect(view.objective).toBeNull();
        expect(JSON.stringify(view)).not.toMatch(/"sage"|"bonvivant"|"saver"/);
      }
    }
    expect(step(newGame(1), { type: "EndWeek", by: 3 }).events[0]).toMatchObject({ reason: "not_your_turn" });
  });
});
