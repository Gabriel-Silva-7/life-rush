import { describe, expect, it } from "vitest";
import { rankPlayers, scoreOf } from "../rules";
import type { GameState, PlayerState } from "../rules";
import { hudScoreOf } from "../viewkit/scoreHud";
import { fresh, housing, patch } from "./helpers";

/** Quatro jogadores com atributos diferentes (pontuações distintas, sem empate). */
function spread(): GameState {
  let state = fresh(1);
  const fields: Partial<PlayerState>[] = [
    { health: 50, education: 20, happiness: 40, cash: 300, stress: 10 },
    { health: 80, education: 60, happiness: 70, cash: 900, stress: 10 },
    { health: 30, education: 10, happiness: 20, cash: 0, stress: 60 },
    { health: 60, education: 40, happiness: 50, cash: 500, stress: 10 },
  ];
  fields.forEach((f, index) => (state = patch(state, f, index)));
  return state;
}

describe("hudScoreOf: pontos vêm de scoreOf", () => {
  it("cada atributo em destaque mostra exatamente os pontos da categoria em scoreOf; o total é o score", () => {
    const state = spread();
    for (let index = 0; index < state.players.length; index++) {
      const hud = hudScoreOf(state, index);
      const { score, breakdown } = scoreOf(state.players[index]);
      const byKey = Object.fromEntries(hud.stats.map((stat) => [stat.key, stat]));
      expect(byKey.health.points).toBe(breakdown.health);
      expect(byKey.education.points).toBe(breakdown.education);
      expect(byKey.happiness.points).toBe(breakdown.happiness);
      expect(byKey.health.value).toBe(state.players[index].health);
      expect(hud.total).toBe(score);
      expect(hud.stressPenalty).toBe(-breakdown.stress);
      expect(hud.objective).toBe(breakdown.missions);
      // Carreira também tem selo: os pontos da categoria Carreira.
      expect(byKey.career.points).toBe(breakdown.career);
    }
  });

  it("ordem e rótulos: Saúde, Educação, Felicidade e Carreira, com texto acessível igual ao visível", () => {
    const hud = hudScoreOf(spread(), 0);
    expect(hud.stats.map((stat) => stat.label)).toEqual(["Saúde", "Educação", "Felicidade", "Carreira"]);
    const health = hud.stats[0];
    expect(health.aria).toBe(`Saúde: 50 de 100, vale ${health.points} pts`);
  });

  it("selo do dinheiro: os pontos da categoria dinheiro de scoreOf, no formato “= N pts”", () => {
    const state = spread();
    const hud = hudScoreOf(state, 1);
    const money = scoreOf(state.players[1]).breakdown.money;
    expect(hud.money.points).toBe(money);
    expect(hud.money.text).toBe(`= ${money} pts`);
    expect(hud.money.aria).toBe(`Dinheiro vale ${money} pts`);
    // banco e dívida contam (mão + banco − dívida), como em scoreOf
    const withBank = patch(state, { cash: 100, bank: 400, debt: 50 }, 1);
    expect(hudScoreOf(withBank, 1).money.points).toBe(scoreOf(withBank.players[1]).breakdown.money);
  });

  it("um ponto só: “1 pt”", () => {
    const state = patch(spread(), { cash: 20, bank: 0, debt: 0 }, 0);
    expect(scoreOf(state.players[0]).breakdown.money).toBe(1);
    expect(hudScoreOf(state, 0).money.text).toBe("= 1 pt");
  });

  it("Carreira aparece com o cargo e o selo de pontos da categoria Carreira", () => {
    const state = patch(spread(), { job: { jobId: "atendente", xp: 2, promoted: false } }, 0);
    const career = hudScoreOf(state, 0).stats.find((stat) => stat.key === "career")!;
    expect(career.points).toBe(scoreOf(state.players[0]).breakdown.career);
    expect(career.points).toBe(15);
    expect(career.value).toBeNull();
    expect(career.text).toBe("Atendente");
    expect(career.aria).toBe("Carreira: Atendente, vale 15 pts");
    expect(hudScoreOf(spread(), 0).stats[3]).toMatchObject({ text: "Sem emprego", points: 0 });
    const promoted = patch(spread(), { job: { jobId: "atendente", xp: 7, promoted: true } }, 0);
    expect(hudScoreOf(promoted, 0).stats[3]).toMatchObject({ text: "Atendente (promovido)", points: 30 });
  });
});

describe("hudScoreOf: posição vem de rankPlayers", () => {
  it("líder, meio e último batem com rankPlayers; a diferença é para o líder (ou, no líder, sobre o 2º)", () => {
    const state = spread();
    const { ranking } = rankPlayers(state.players);
    for (const row of ranking) {
      const hud = hudScoreOf(state, row.player);
      expect(hud.standing.rank).toBe(row.rank);
      expect(hud.standing.of).toBe(4);
    }
    const leader = hudScoreOf(state, ranking[0].player);
    expect(leader.standing.gap).toBe(ranking[0].score - ranking[1].score);
    expect(leader.standing.text).toBe(`1º lugar, +${ranking[0].score - ranking[1].score} pts à frente`);
    const middle = hudScoreOf(state, ranking[1].player);
    expect(middle.standing.text).toBe(`2º lugar, ${ranking[0].score - ranking[1].score} pts atrás do líder`);
    const last = hudScoreOf(state, ranking[3].player);
    expect(last.standing.rank).toBe(4);
    expect(last.standing.gap).toBe(ranking[0].score - ranking[3].score);
    expect(last.standing.text).toBe(`4º lugar, ${ranking[0].score - ranking[3].score} pts atrás do líder`);
  });

  it("empate: a posição segue o desempate de rankPlayers, com o texto de empate", () => {
    // Todos iguais: o desempate final é o índice (o jogador 0 vem antes).
    const state = fresh(1);
    const scores = state.players.map((player) => scoreOf(player).score);
    expect(new Set(scores).size).toBe(1);
    expect(hudScoreOf(state, 0).standing).toEqual({ rank: 1, of: 4, gap: 0, text: "1º lugar, empatado com o 2º" });
    expect(hudScoreOf(state, 2).standing).toEqual({ rank: 3, of: 4, gap: 0, text: "3º lugar, empatado com o líder" });
    // Mesmo total ($125 e $120 rendem os mesmos pontos), mas mais dinheiro: o desempate põe o jogador 3 na frente.
    const tied = patch(fresh(1), { cash: 125 }, 3);
    expect(scoreOf(tied.players[3]).score).toBe(scoreOf(tied.players[0]).score);
    expect(rankPlayers(tied.players).ranking.map((row) => row.player)).toEqual([3, 0, 1, 2]);
    expect(hudScoreOf(tied, 3).standing.text).toBe("1º lugar, empatado com o 2º");
    expect(hudScoreOf(tied, 0).standing.text).toBe("2º lugar, empatado com o líder");
  });
});

describe("hudScoreOf: efeitos ativos", () => {
  it("sem efeito, lista vazia", () => {
    expect(hudScoreOf(fresh(1), 0).effects).toEqual([]);
  });

  it("internado, esgotado e em dívida, com id e texto (só estados que existem nas regras)", () => {
    const state = patch(fresh(1), { hospitalNext: true, burnoutNext: true, debt: 40 }, 0);
    const effects = hudScoreOf(state, 0).effects;
    expect(effects.map((effect) => [effect.id, effect.text])).toEqual([
      ["hospital", "Internado"],
      ["burnout", "Esgotado"],
      ["debt", "Em dívida"],
    ]);
    expect(effects[2].detail).toContain("$40");
  });
});

describe("hudScoreOf: aluguel e despejo na hierarquia do HUD", () => {
  it("o selo do aluguel vem junto (não pontua): VENCE, PAGO, ATRASADO; nada antes do primeiro vencimento", () => {
    expect(hudScoreOf(fresh(1), 0).rent).toBeNull();
    expect(hudScoreOf(patch(fresh(1), { housing: housing("couch", 1) }), 0).rent).toMatchObject({ status: "due", label: "VENCE" });
    expect(hudScoreOf(patch(fresh(1), { housing: housing("couch", 4, { rentLast: "paid" }) }), 0).rent).toMatchObject({ label: "PAGO" });
    expect(hudScoreOf(patch(fresh(1), { housing: housing("couch", 4, { rentLast: "late" }) }), 0).rent).toMatchObject({ label: "ATRASADO" });
  });

  it("aviso de despejo e sem-teto viram efeitos ativos (ícone e nome), o mais grave primeiro", () => {
    const notice = hudScoreOf(patch(fresh(1), { debt: 88, housing: housing("couch", 3, { rentArrears: 88, evictionNotice: 1 }) }), 0);
    expect(notice.effects.map((effect) => [effect.id, effect.text])).toEqual([["eviction", "Aviso de despejo"], ["debt", "Em dívida"]]);
    expect(notice.rent).toMatchObject({ label: "DESPEJO" });
    const street = hudScoreOf(patch(fresh(1), { debt: 88, housing: housing("couch", 2, { rentArrears: 88, evicted: true, homeless: true }) }), 0);
    expect(street.effects.map((effect) => effect.id)).toEqual(["homeless", "debt"]);
    expect(street.effects[0].detail).toMatch(/\$88/);
    expect(street.rent).toMatchObject({ label: "SEM-TETO" });
  });
});
