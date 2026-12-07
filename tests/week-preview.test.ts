import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import { previewWeekEnd, step } from "../rules";
import type { GameState, PlayerState, WeekSummary } from "../rules";
import { maintain } from "../rules/week";
import { cityPressureNote, explainsCityPressure, weekEndWarnings } from "../viewkit/flow";
import { fresh, housing, me, patch } from "./helpers";

const end = balance.weekEnd;
const base = (fields: Partial<PlayerState> = {}): PlayerState => ({ ...me(fresh(1), 0), mealsThisWeek: 3, leisureThisWeek: 1, ...fields });

describe("prévia da virada (previewWeekEnd)", () => {
  it("sem pendência não há cobrança nem aviso", () => {
    const preview = previewWeekEnd(base());
    expect(preview).toMatchObject({ mealsMissing: 0, hungerHealth: 0, hungerStress: 0, leisureMissing: false, leisureHappiness: 0, pending: false });
    expect(weekEndWarnings(preview)).toEqual([]);
  });

  it("calcula fome e lazer a partir de content/balance.json, sem número escrito à mão", () => {
    const preview = previewWeekEnd(base({ mealsThisWeek: 1, leisureThisWeek: 0, health: 70, stress: 20, happiness: 60 }));
    expect(preview).toMatchObject({
      mealsRequired: end.mealsRequired,
      mealsEaten: 1,
      mealsMissing: end.mealsRequired - 1,
      hungerHealth: -(end.mealsRequired - 1) * end.hungerHealthPerMissingMeal,
      hungerStress: (end.mealsRequired - 1) * end.hungerStressPerMissingMeal,
      leisureMissing: true,
      leisureHappiness: -end.noLeisureHappiness,
      pending: true,
    });
  });

  it("respeita os limites dos atributos (não promete perder mais do que existe)", () => {
    const preview = previewWeekEnd(base({ mealsThisWeek: 0, leisureThisWeek: 0, health: 5, stress: 98, happiness: 2 }));
    expect(preview).toMatchObject({ hungerHealth: -5, hungerStress: 2, leisureHappiness: -2 });
  });

  it("refeição acima do mínimo não conta como pendência", () => {
    expect(previewWeekEnd(base({ mealsThisWeek: end.mealsRequired + 2 })).pending).toBe(false);
  });

  it("bate com o que a virada realmente aplica, em toda combinação de refeições, lazer e atributos", () => {
    const attributes = [0, 3, 5, 30, 70, 98, 100];
    let checked = 0;
    for (const meals of [0, 1, 2, 3, 5]) {
      for (const leisure of [0, 1, 3]) {
        for (const health of attributes) {
          for (const stress of attributes) {
            for (const happiness of attributes) {
              const player = base({ mealsThisWeek: meals, leisureThisWeek: leisure, health, stress, happiness });
              const preview = previewWeekEnd(player);
              const { report } = maintain(player);
              expect({ m: preview.mealsMissing, h: preview.hungerHealth, s: preview.hungerStress, l: preview.leisureHappiness }).toEqual({
                m: report.mealsMissing,
                h: report.hungerHealth,
                s: report.hungerStress,
                l: report.leisureHappiness,
              });
              checked++;
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it("bate com o resumo da semana de uma partida real, jogador a jogador", () => {
    let state: GameState = fresh(4);
    // Cada jogador chega ao fim da semana com um quadro diferente de refeições e lazer.
    const shapes = [
      { mealsThisWeek: 0, leisureThisWeek: 0 },
      { mealsThisWeek: 1, leisureThisWeek: 2 },
      { mealsThisWeek: 3, leisureThisWeek: 0 },
      { mealsThisWeek: 4, leisureThisWeek: 1 },
    ];
    shapes.forEach((shape, index) => {
      state = patch(state, shape, index);
    });
    const previews = state.players.map((player) => previewWeekEnd(player));
    let summary: WeekSummary | undefined;
    for (let i = 0; i < state.players.length; i++) {
      const result = step(state, { type: "EndWeek" });
      state = result.state;
      for (const event of result.events) if (event.type === "WeekEnded") summary = event.summary;
    }
    expect(summary).toBeDefined();
    summary!.players.forEach((row, index) => {
      expect(row.maintenance).toMatchObject({
        mealsMissing: previews[index].mealsMissing,
        hungerHealth: previews[index].hungerHealth,
        hungerStress: previews[index].hungerStress,
        leisureHappiness: previews[index].leisureHappiness,
      });
    });
    expect(previews.some((preview) => preview.pending)).toBe(true);
  });

  it("não altera o jogador recebido", () => {
    const player = base({ mealsThisWeek: 0, leisureThisWeek: 0 });
    const copy = structuredClone(player);
    previewWeekEnd(player);
    expect(player).toEqual(copy);
  });
});

describe("frases do aviso antes de encerrar", () => {
  it("diz quanto comeu, quanto perde de Saúde e quanto ganha de Estresse, com os números das regras", () => {
    const player = base({ mealsThisWeek: 1, health: 70, stress: 20 });
    const preview = previewWeekEnd(player);
    const lost = (end.mealsRequired - 1) * end.hungerHealthPerMissingMeal;
    const gained = (end.mealsRequired - 1) * end.hungerStressPerMissingMeal;
    expect(weekEndWarnings(preview)).toEqual([`Você comeu 1 de ${end.mealsRequired} refeições: vai perder ${lost} de Saúde e ganhar ${gained} de Estresse.`]);
  });

  it("inclui o lazer só quando falta e a Felicidade realmente cai", () => {
    expect(weekEndWarnings(previewWeekEnd(base({ leisureThisWeek: 0, happiness: 60 })))).toEqual([`Você não teve lazer nesta semana: vai perder ${end.noLeisureHappiness} de Felicidade.`]);
    expect(weekEndWarnings(previewWeekEnd(base({ leisureThisWeek: 0, happiness: 0 })))).toEqual(["Você não teve lazer nesta semana."]);
    expect(weekEndWarnings(previewWeekEnd(base({ leisureThisWeek: 1 })))).toEqual([]);
  });

  it("não deixa a Saúde ou o Estresse sem variação aparecerem na frase", () => {
    const [line] = weekEndWarnings(previewWeekEnd(base({ mealsThisWeek: 2, health: 0, stress: 100 })));
    expect(line).toBe(`Você comeu 2 de ${end.mealsRequired} refeições.`);
  });
});

describe("explicação da pressão da cidade", () => {
  it("só o primeiro resumo da partida a traz, e o valor vem de content/balance.json", () => {
    expect(explainsCityPressure(1)).toBe(true);
    expect(explainsCityPressure(2)).toBe(false);
    expect(cityPressureNote()).toContain(`+${end.cityStress} de Estresse`);
  });
});

describe("prévia da virada: aluguel que vence", () => {
  it("vence hoje e banco e mão cobrem: pendente, sem falta nem multa; o aviso diz que a virada cobra", () => {
    const preview = previewWeekEnd(base({ housing: housing("couch", 1), cash: 30, bank: 60 }));
    expect(preview).toMatchObject({ rentDue: 80, rentShort: 0, rentFine: 0, pending: true });
    expect(weekEndWarnings(preview)).toEqual(["O aluguel de $80 vence hoje: a virada cobra do banco e depois da mão, sem multa (ou pague em casa)."]);
    // a virada cobra exatamente isso
    expect(maintain(base({ housing: housing("couch", 1), cash: 30, bank: 60 })).report).toMatchObject({ rentPaid: 80, rentLate: false });
  });

  it("vence hoje e falta dinheiro: a falta e a multa batem com a virada", () => {
    const player = base({ housing: housing("couch", 1), cash: 20, bank: 10 });
    const preview = previewWeekEnd(player);
    expect(preview).toMatchObject({ rentDue: 80, rentShort: 50, rentFine: 8 });
    expect(weekEndWarnings(preview)[0]).toBe("O aluguel de $80 vence hoje e banco e mão não cobrem tudo: faltam $50, que viram dívida com multa de $8 (e aviso de despejo).");
    expect(maintain(player).report).toMatchObject({ rentLate: true, rentFine: 8, rentToDebt: 58 });
  });

  it("pago em casa, fora da semana ou sem-teto: nada do aluguel", () => {
    for (const home of [housing("couch", 1, { rentPaid: true }), housing("couch", 3), housing("couch", 1, { homeless: true })]) {
      expect(previewWeekEnd(base({ housing: home })), JSON.stringify(home)).toMatchObject({ rentDue: 0, rentShort: 0, pending: false });
    }
  });
});
