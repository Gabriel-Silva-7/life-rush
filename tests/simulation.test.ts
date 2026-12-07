import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import { botChoose, newGame, step, viewFor } from "../rules";
import type { GameState } from "../rules";
import { quartet, seedAt, simulate } from "./sim";

// Invariantes da partida (valem para qualquer balanceamento). As METAS de balanceamento (vitórias por perfil, hospital,
// ações por semana) não são testes: saem em `npm run sim`.

function checkInvariants(state: GameState) {
  for (const player of state.players) {
    expect(Number.isInteger(player.hours) && player.hours >= 0).toBe(true);
    expect(player.cash).toBeGreaterThanOrEqual(balance.limits.cash.min);
    expect(player.cash).toBeLessThanOrEqual(balance.limits.cash.max);
    expect(player.bank).toBeGreaterThanOrEqual(balance.limits.bank.min);
    expect(player.bank).toBeLessThanOrEqual(balance.limits.bank.max);
    expect(player.debt).toBeGreaterThanOrEqual(0);
    expect(player.debt).toBeLessThanOrEqual(balance.bank.debtCap);
    for (const key of ["health", "education", "happiness", "stress", "clothes"] as const) {
      expect(player[key]).toBeGreaterThanOrEqual(0);
      expect(player[key]).toBeLessThanOrEqual(100);
    }
    expect(player.fridge).toBeGreaterThanOrEqual(0);
    expect(player.fridge).toBeLessThanOrEqual(14);
  }
}

describe("simulação: invariantes em partidas completas", () => {
  it("12 semanas exatas, sem horas negativas, faixas respeitadas e objetivos (3 distintos + 1 repetição), em 36 partidas de 4 participantes", () => {
    for (let i = 0; i < 36; i++) {
      const profiles = quartet(i % 3);
      let state = newGame(seedAt(i));
      state = { ...state, players: state.players.map((p, k) => ({ ...p, kind: "bot", profile: profiles[k] })) };
      expect(state.players).toHaveLength(4);
      const ids = state.players.map((p) => p.objective.id);
      expect(new Set(ids.slice(0, 3)).size).toBe(3); // os três tipos, distintos
      expect(ids.slice(0, 3)).toContain(ids[3]); // o 4º repete exatamente um dos três
      const weeksStarted = new Set<number>([1]);
      let revealedTooEarly = false;
      for (let guard = 0; guard < 20_000 && state.phase === "playing"; guard++) {
        const choice = botChoose(state);
        state = step({ ...state, rngState: choice.rngState }, { ...choice.action, by: state.turn }).state;
        weeksStarted.add(state.week);
        checkInvariants(state);
        for (const viewer of [0, 1, 2, 3]) {
          const view = viewFor(state, viewer);
          if (view.objective && state.week < balance.objectives.revealWeek) revealedTooEarly = true;
          expect(JSON.stringify(view.players)).not.toContain("objective");
        }
      }
      expect(state).toMatchObject({ phase: "ended", week: balance.weeks });
      expect([...weeksStarted].sort((a, b) => a - b)).toEqual(Array.from({ length: 12 }, (_, k) => k + 1));
      expect(revealedTooEarly).toBe(false);
      expect(state.result?.ranking.map((r) => r.rank)).toEqual([1, 2, 3, 4]);
    }
  }, 300_000);

  it("a mesma semente e os mesmos perfis repetem o resultado; sementes diferentes divergem", () => {
    const a = simulate(seedAt(3), quartet(0));
    expect(simulate(seedAt(3), quartet(0)).final).toEqual(a.final);
    expect(simulate(seedAt(4), quartet(0)).final).not.toEqual(a.final);
  });
});
