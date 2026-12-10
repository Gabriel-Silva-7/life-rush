import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import catalog from "../content/catalog.json";
import { hoursCheck, leisureCheck, mealsCheck, rentCheck, rentPending, step, weekChecklist } from "../rules";
import type { ChecklistPlayer, HousingTier } from "../rules";
import { weekCheckText, weekChecklistText } from "../viewkit/flow";
import { at, fresh, housing as home, me, patch } from "./helpers";

const required = balance.weekEnd.mealsRequired;
// Moradia com aluguel acima de zero (para o item do aluguel ter o que cobrar).
const paidTier = (Object.keys(balance.rent.byTier) as HousingTier[]).find((tier) => balance.rent.byTier[tier] > 0)!;

/** Jogador mínimo para a lista, com a moradia completa (aluguel pago ou não, sem-teto ou não). */
function player(fields: Partial<ChecklistPlayer> & { rentPaid?: boolean; homeless?: boolean; tier?: HousingTier; rentDueIn?: number } = {}): ChecklistPlayer {
  const { rentPaid = false, homeless = false, tier = paidTier, rentDueIn = 4, ...rest } = fields;
  return { hours: 0, mealsThisWeek: required, leisureThisWeek: 1, housing: home(tier, rentDueIn, { rentPaid, homeless }), ...rest };
}

describe("checagens do resumo da semana", () => {
  it("refeição: pendente com menos que o exigido, some quando a semana está alimentada", () => {
    expect(mealsCheck(player({ mealsThisWeek: 0 }))).toEqual({ id: "meals", missing: required, required });
    expect(mealsCheck(player({ mealsThisWeek: required - 1 }))).toEqual({ id: "meals", missing: 1, required });
    expect(mealsCheck(player({ mealsThisWeek: required }))).toBeNull();
    expect(mealsCheck(player({ mealsThisWeek: required + 2 }))).toBeNull();
  });

  it("lazer: pendente sem nenhum lazer na semana", () => {
    expect(leisureCheck(player({ leisureThisWeek: 0 }))).toEqual({ id: "leisure" });
    expect(leisureCheck(player({ leisureThisWeek: 1 }))).toBeNull();
  });

  it("horas: pendente com qualquer hora sobrando", () => {
    expect(hoursCheck(player({ hours: 8 }))).toEqual({ id: "hours", hours: 8 });
    expect(hoursCheck(player({ hours: 1 }))).toEqual({ id: "hours", hours: 1 });
    expect(hoursCheck(player({ hours: 0 }))).toBeNull();
  });

  it("aluguel pago, fora da semana ou sem-teto: não aparece", () => {
    expect(rentCheck(player({ rentDueIn: 1, rentPaid: true }))).toBeNull();
    expect(rentCheck(player({ rentDueIn: 3 }))).toBeNull();
    expect(rentCheck(player({ rentDueIn: 1, homeless: true }))).toBeNull();
    expect(weekChecklist(player({ rentDueIn: 1, rentPaid: true, hours: 5, mealsThisWeek: 0 })).map((item) => item.id)).toEqual(["meals", "hours"]);
  });

  it("numa partida de verdade: aparece na semana do vencimento e some depois de “Pagar aluguel” em casa", () => {
    const due = at(patch(fresh(1), { housing: { ...me(fresh(1)).housing, rentDueIn: 1 } }), "home", { cash: 200 }, 60);
    expect(rentPending(me(due))).toBe(true);
    expect(weekChecklist(me(due)).find((item) => item.id === "rent")).toEqual({ id: "rent", amount: balance.rent.byTier.couch });
    const paid = step(due, { type: "DoAction", placeId: "home", actionId: "pay_rent" }).state;
    expect(weekChecklist(me(paid)).some((item) => item.id === "rent")).toBe(false);
  });

  it("aluguel ligado: pendente só na semana do vencimento, sem pagamento e com valor acima de zero", () => {
    expect(rentCheck(player({ rentPaid: false, rentDueIn: 1 }))).toEqual({ id: "rent", amount: balance.rent.byTier[paidTier] });
    expect(rentPending(player({ rentPaid: true, rentDueIn: 1 }))).toBe(false);
    expect(rentPending(player({ rentPaid: false, rentDueIn: 2 }))).toBe(false);
    const freeTier = (Object.keys(balance.rent.byTier) as HousingTier[]).find((tier) => balance.rent.byTier[tier] === 0);
    if (freeTier) expect(rentPending(player({ rentPaid: false, rentDueIn: 1, tier: freeTier }))).toBe(false);
  });

  it("a lista junta os pendentes na ordem refeição, lazer, aluguel, horas; semana em dia = lista vazia", () => {
    const all = player({ mealsThisWeek: 2, leisureThisWeek: 0, rentPaid: false, rentDueIn: 1, hours: 8 });
    expect(weekChecklist(all).map((item) => item.id)).toEqual(["meals", "leisure", "rent", "hours"]);
    expect(weekChecklist(player())).toEqual([]);
  });
});

describe("texto do resumo ao lado do botão", () => {
  it("frases curtas, com singular e plural, separadas por vírgula", () => {
    expect(weekCheckText({ id: "meals", missing: 1, required })).toBe("falta 1 refeição");
    expect(weekCheckText({ id: "meals", missing: 2, required })).toBe("faltam 2 refeições");
    expect(weekCheckText({ id: "leisure" })).toBe("sem lazer");
    expect(weekCheckText({ id: "rent", amount: 80 })).toBe("aluguel vence hoje");
    expect(weekCheckText({ id: "hours", hours: 8 })).toBe("tempo sobrando");
    const list = weekChecklist(player({ mealsThisWeek: required - 1, rentPaid: false, rentDueIn: 1, hours: 8 }));
    expect(weekChecklistText(list)).toBe("falta 1 refeição, aluguel vence hoje, tempo sobrando");
    expect(weekChecklistText([])).toBe("tudo em dia");
  });
});

describe("descansar em casa é uma ação comum", () => {
  const rest = { type: "DoAction", placeId: "home", actionId: "rest" } as const;
  const restHours = catalog.offers.find((offer) => offer.placeId === "home" && offer.actionId === "rest")!.hours;

  it("gasta as horas do descanso, reduz o Estresse e não encerra o turno nem a semana", () => {
    const before = patch(fresh(1), { stress: 40 });
    const after = step(before, rest).state;
    expect(me(after).hours).toBe(me(before).hours - restHours);
    expect(me(after).stress).toBeLessThan(40);
    expect(after.week).toBe(before.week);
    expect(after.turn).toBe(before.turn);
    expect(after.phase).toBe("playing");
  });

  it("com cama o Estresse cai mais (bônus de móveis que o jogo já tem)", () => {
    const base = patch(fresh(1), { stress: 40 });
    const floor = me(step(base, rest).state).stress;
    const bed = me(step(patch(base, { equipment: { ...me(base).equipment, bed: true } }), rest).state).stress;
    expect(bed).toBeLessThan(floor);
  });
});
