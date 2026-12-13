import { describe, expect, it } from "vitest";
import { botChoose } from "../rules";
import { AVAILABLE, UNAVAILABLE, chooseFor, strategyById } from "./bot-strategies";
import { SEATS, StuckTracker, THRESHOLDS, analyze, buildReport, gameSeed, lineupFor, renderReport } from "./dominance-report";
import type { GameRecord, PlayerRecord, ReportOptions } from "./dominance-report";
import { PlaytestTracker } from "./playtest-report";
import { quartet, simulate } from "./sim";

const options: ReportOptions = { games: 3, seed: 7, closeMargin: 5 };

function player(seat: number, strategy: string, parts: Partial<PlayerRecord["breakdown"]> = {}, extra: Partial<PlayerRecord> = {}): PlayerRecord {
  const breakdown = { money: 20, health: 20, education: 20, happiness: 20, career: 0, home: 0, punctuality: 0, missions: 0, role: 0, pet: 0, stress: 0, ...parts };
  const score = Object.values(breakdown).reduce((sum, points) => sum + points, 0);
  return { seat, strategy, score, rank: 1, breakdown, objectiveDone: breakdown.missions > 0, objective: { id: "sage", value: 0 }, finalDebt: 0, role: null, hospital: false, burnout: false, stuck: [], pet: { bought: 0, gone: 0, points: breakdown.pet }, prank: { sent: [], received: [], lost: { money: 0, hours: 0, stress: 0 }, spent: 0 }, playtest: new PlaytestTracker(1).finish()[0], choices: [], travel: { tripsByWeek: [], foot: 0, busCash: 0, busTicket: 0, busPass: 0, car: 0, carWeek: null, passBought: 0, passRenewed: 0, minMoneyWeek1: 0, fridgeBought: false, bedBought: false }, ...extra };
}

/** Partida sintética: o lugar 0 vence com os pontos dados; os outros três perdem. */
function game(winner: PlayerRecord, margin = 10): GameRecord {
  const others = [1, 2, 3].map((seat) => player(seat, AVAILABLE[seat].id, { money: 5, health: 5, education: 5, happiness: 5 }));
  return { seed: 1, players: [winner, ...others], winnerSeat: 0, margin, leaderWeek6: 0, finalOrder: [0, 1, 2, 3], finalStandings: [0, 1, 2, 3], news: [] };
}

describe("harness de dominância", () => {
  it("a mesma semente gera o mesmo relatório; outra semente gera outro", () => {
    const a = buildReport(options).markdown;
    expect(buildReport(options).markdown).toBe(a);
    expect(buildReport({ ...options, seed: 8 }).markdown).not.toBe(a);
  }, 60_000);

  it("o relatório traz os alertas no topo e lista as estratégias sem mecânica como indisponíveis", () => {
    const { markdown } = buildReport(options);
    expect(markdown.indexOf("## Alertas")).toBeGreaterThan(-1);
    expect(markdown.indexOf("## Alertas")).toBeLessThan(markdown.indexOf("## Placar por lugar"));
    for (const strategy of UNAVAILABLE) expect(markdown).toContain(`${strategy.label}: indisponível nesta versão`);
    expect(UNAVAILABLE.map((strategy) => strategy.id)).toEqual(["so_sorte", "so_sabotar", "so_investir"]);
  }, 60_000);

  it("cada partida tem 4 lugares com estratégias distintas, só entre as disponíveis", () => {
    for (let i = 0; i < 40; i++) {
      const lineup = lineupFor(gameSeed(options.seed, i));
      expect(lineup).toHaveLength(SEATS);
      expect(new Set(lineup.map((strategy) => strategy.id)).size).toBe(SEATS);
      for (const strategy of lineup) expect(strategy.available).toBe(true);
    }
    expect(() => strategyById("so_sorte")).toThrow();
    expect(lineupFor(5)).toEqual(lineupFor(5));
  });

  it("os pesos das estratégias novas ficam fora do conteúdo e escolhem entre ações legais", () => {
    const profiles = AVAILABLE.filter((strategy) => strategy.weights).map((strategy) => strategy.id);
    expect(profiles).toEqual(["equilibrado", "so_estudar", "so_trabalhar"]);
    const result = simulate(1, ["so_estudar", "so_trabalhar", "equilibrado", "grana"], { choose: (state) => chooseFor(strategyById(["so_estudar", "so_trabalhar", "equilibrado", "grana"][state.turn]), state) });
    expect(result.final.phase).toBe("ended");
  }, 60_000);

  it("um gancho de decisão igual ao padrão não muda a partida", () => {
    const plain = simulate(3, quartet(0));
    expect(simulate(3, quartet(0), { choose: (state) => botChoose(state) }).final).toEqual(plain.final);
  }, 60_000);

  describe("alertas", () => {
    const quiet = [game(player(0, "grana", { money: 25, health: 25, education: 25, happiness: 25 }))];

    it("sem excesso, nenhum alerta", () => {
      // Categorias iguais (25% cada) e nenhuma sequência sem saída.
      const records = [
        game(player(0, "grana", { money: 25, health: 25, education: 25, happiness: 25 })),
        game(player(0, "zen", { money: 25, health: 25, education: 25, happiness: 25 })),
        game(player(0, "estudo", { money: 25, health: 25, education: 25, happiness: 25 })),
      ];
      const analysis = analyze(records, options);
      expect(analysis.alerts.filter((alert) => alert.kind === "category")).toEqual([]);
      expect(analysis.alerts.filter((alert) => alert.kind === "stuck")).toEqual([]);
    });

    it("categoria acima de 35% dos pontos do vencedor", () => {
      const heavy = analyze([game(player(0, "grana", { money: 60, health: 10, education: 10, happiness: 20 }))], options);
      expect(heavy.winners.share.money).toBeCloseTo(0.6);
      expect(heavy.alerts.some((alert) => alert.kind === "category" && alert.text.startsWith("Dinheiro"))).toBe(true);
      const edge = analyze([game(player(0, "grana", { money: 35, health: 25, education: 20, happiness: 20 }))], options);
      expect(edge.alerts.some((alert) => alert.kind === "category")).toBe(false);
    });

    it("Carreira, Casa e Missões contam como categoria e a penalidade sai da fração", () => {
      const analysis = analyze([game(player(0, "grana", { money: 10, health: 10, education: 10, happiness: 10, career: 10, home: 10, missions: 40, stress: -5 }))], options);
      expect(analysis.alerts.some((alert) => alert.text.startsWith("Missões"))).toBe(true);
      expect(analysis.alerts.some((alert) => alert.text.startsWith("Carreira"))).toBe(false);
      expect(analysis.winners.share.stress).toBeCloseTo(5 / 100);
      expect(analysis.winners.grossMean).toBe(100);
    });

    it("estratégia acima de 40% de vitórias por partida jogada", () => {
      const records = Array.from({ length: 5 }, (_, i) => game(player(0, i < 3 ? "grana" : "zen")));
      const analysis = analyze(records, options);
      const grana = analysis.byStrategy.find((row) => row.id === "grana")!;
      expect(grana.wins).toBe(3);
      expect(analysis.alerts.some((alert) => alert.kind === "strategy" && alert.text.startsWith("Grana"))).toBe(true);
      expect(analysis.alerts.some((alert) => alert.kind === "strategy" && alert.text.startsWith("Estudo"))).toBe(false);
    });

    it("jogador sem saída por 3 semanas vira alerta, com a conta de quem voltou", () => {
      const stuck = player(1, AVAILABLE[1].id, {}, { stuck: [{ weeks: 3, returned: true }, { weeks: 4, returned: false }] });
      const record = game(player(0, "grana", { money: 25, health: 25, education: 25, happiness: 25 }));
      const analysis = analyze([{ ...record, players: [record.players[0], stuck, ...record.players.slice(2)] }], options);
      expect(analysis.stuck).toMatchObject({ players: 1, episodes: 2, returned: 1, notReturned: 1, longest: 4 });
      expect(analysis.alerts.filter((alert) => alert.kind === "stuck")).toHaveLength(1);
      expect(renderReport(analysis, options)).toContain("1 jogador ficou sem saída");
      expect(analyze(quiet, options).alerts.some((alert) => alert.kind === "stuck")).toBe(false);
    });

    it("partidas apertadas usam o limite dado", () => {
      const records = [2, 4, 5, 9].map((margin) => game(player(0, "grana"), margin));
      const analysis = analyze(records, options);
      expect(analysis.close).toMatchObject({ under: 2, tied: 0, meanMargin: 5, medianMargin: 4.5 });
      expect(analyze(records, { ...options, closeMargin: 10 }).close.under).toBe(4);
    });
  });

  describe("sequência sem saída", () => {
    const run = (observations: readonly boolean[]) => {
      const tracker = new StuckTracker();
      observations.forEach((stuck) => tracker.observe(stuck));
      return tracker.finish();
    };

    it("só conta a partir do limiar e diz se voltou", () => {
      expect(THRESHOLDS.stuckWeeks).toBe(3);
      expect(run([true, true, false, true, true, false])).toEqual([]);
      expect(run([true, true, true, false, false])).toEqual([{ weeks: 3, returned: true }]);
      expect(run([false, true, true, true, true])).toEqual([{ weeks: 4, returned: false }]);
      expect(run([true, true, true, false, true, true, true, true])).toEqual([{ weeks: 3, returned: true }, { weeks: 4, returned: false }]);
    });
  });
});
