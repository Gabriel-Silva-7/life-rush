import { describe, expect, it } from "vitest";
import { assignRoles, autoplay, botRoleChoice, newGame } from "../rules";
import { botSeats, quartet, seedAt, simulate } from "./sim";

describe("papéis nas partidas automáticas", () => {
  it("simulate: os 4 lugares, o 0 inclusive, jogam a partida inteira com o papel escolhido pelo próprio perfil", () => {
    for (let i = 0; i < 40; i++) {
      const seed = seedAt(i);
      const profiles = quartet(i % 3);
      const { final } = simulate(seed, profiles);
      const expected = assignRoles(seed, botSeats(profiles));
      final.players.forEach((player, seat) => {
        expect(player.role.id).not.toBeNull();
        expect(player.role.id).toBe(expected[seat].id);
        expect(player.role.offer).toEqual(expected[seat].offer);
        expect(player.profile).toBe(profiles[seat]);
      });
    }
  }, 300_000);

  it("simulate: com `setup`, o gancho continua decidindo os papéis", () => {
    const seed = seedAt(0);
    const { final } = simulate(seed, quartet(0), {
      setup: (state) => ({ ...state, players: state.players.map((player) => ({ ...player, role: { ...player.role, id: player.role.offer[1] } })) }),
    });
    for (const player of final.players) expect(player.role.id).toBe(player.role.offer[1]);
  }, 120_000);

  it("autoplay: o jogador 0 escolhe um dos papéis oferecidos pela preferência do perfil, como no automático", () => {
    for (const [seed, profile] of [[11, "bot_estudo"], [5, "bot_grana"], [12, "bot_zen"]] as const) {
      const start = newGame(seed);
      expect(start.players[0].role.id).toBeNull();
      const end = autoplay(start, profile);
      const offer = start.players[0].role.offer;
      expect(end.players[0].role.offer).toEqual(offer);
      expect(offer).toContain(end.players[0].role.id);
      const preferred = botRoleChoice(profile, offer, start.rngState).role;
      expect(end.players[0].role.id).toBe(preferred);
    }
  }, 300_000);

  it("a partida solo de verdade segue abrindo com o lugar humano sem papel", () => {
    for (let i = 0; i < 10; i++) {
      const state = newGame(seedAt(i));
      expect(state.players[0].kind).toBe("human");
      expect(state.players[0].role.id).toBeNull();
      for (const bot of state.players.slice(1)) expect(bot.role.id).not.toBeNull();
    }
  });
});
