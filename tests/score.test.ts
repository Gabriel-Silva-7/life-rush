import { describe, expect, it } from "vitest";
import roles from "../content/roles.json";
import scoring from "../content/scoring.json";
import { equipmentIds, jobs, possibleScore, rankPlayers, rentOnTimeCount, scoreCategories, scoreCategoryIds, scoreOf } from "../rules";
import type { PlayerState, RoleId, ScoreCategoryId } from "../rules";
import { categoryOf, possibleScoreOf } from "../rules/score";
import { fresh, housing, me } from "./helpers";
import { settleRent } from "../rules/rent";

/** Jogador zerado: todas as categorias valem 0, a não ser a que o teste mexe. */
const zero: PlayerState = {
  ...me(fresh(1)),
  cash: 0,
  bank: 0,
  debt: 0,
  health: 0,
  education: 0,
  happiness: 0,
  stress: 0,
  job: null,
  housing: housing("couch", 4),
  equipment: { fridge: false, bed: false, luxuryBed: false },
};
const points = (id: ScoreCategoryId, fields: Partial<PlayerState>) => scoreOf({ ...zero, ...fields }).breakdown[id];

describe("pontuação por categoria", () => {
  it("o jogador zerado tem 0 em tudo", () => {
    const { score, breakdown } = scoreOf(zero);
    expect(score).toBe(0);
    for (const id of scoreCategoryIds) expect(breakdown[id]).toBe(0);
  });

  it("Dinheiro: 1 ponto a cada $12 (mão + banco − dívida), com floor e teto de 90", () => {
    expect(points("money", { cash: 0 })).toBe(0);
    expect(points("money", { cash: 11 })).toBe(0);
    expect(points("money", { cash: 12 })).toBe(1);
    expect(points("money", { cash: 23 })).toBe(1);
    expect(points("money", { cash: 540 })).toBe(45);
    expect(points("money", { cash: 150, bank: 440, debt: 50 })).toBe(45);
    expect(points("money", { cash: 1080 })).toBe(90);
    expect(points("money", { cash: 1079 })).toBe(89);
    expect(points("money", { cash: 1800 })).toBe(90);
    expect(points("money", { cash: 5000, bank: 5000 })).toBe(90);
  });

  it("Dinheiro líquido negativo conta 0", () => {
    expect(points("money", { cash: 0, debt: 150 })).toBe(0);
    expect(points("money", { cash: 100, bank: 20, debt: 150 })).toBe(0);
  });

  it.each(["health", "education", "happiness"] as const)("%s: 4 pontos a cada 5, com floor e teto de 80", (id) => {
    expect(points(id, { [id]: 0 })).toBe(0);
    expect(points(id, { [id]: 4 })).toBe(0);
    expect(points(id, { [id]: 5 })).toBe(4);
    expect(points(id, { [id]: 49 })).toBe(36);
    expect(points(id, { [id]: 50 })).toBe(40);
    expect(points(id, { [id]: 99 })).toBe(76);
    expect(points(id, { [id]: 100 })).toBe(80);
  });

  it("Carreira: 15 por nível do cargo e +15 com promoção, até 60", () => {
    const job = (jobId: string, promoted = false) => ({ job: { jobId, xp: 0, promoted } });
    expect(points("career", { job: null })).toBe(0);
    expect(points("career", job("atendente"))).toBe(15);
    expect(points("career", job("repositor"))).toBe(15);
    expect(points("career", job("instrutor"))).toBe(30);
    expect(points("career", job("monitor", true))).toBe(45);
    expect(points("career", job("produtor"))).toBe(45);
    expect(points("career", job("produtor", true))).toBe(60);
    expect(points("career", job("cargo_que_saiu", true))).toBe(0);
  });

  it("os níveis dos cargos vêm de content/jobs.json", () => {
    expect(Object.fromEntries(jobs.map((job) => [job.id, job.level]))).toEqual({ atendente: 1, repositor: 1, instrutor: 2, monitor: 2, produtor: 3 });
  });

  it("Casa: Quarto 0, Kitnet 16, Cobertura 20, mais 8 por item até 24, e a categoria até 40", () => {
    const home = (tier: PlayerState["housing"]["tier"], fridge = false, bed = false, luxuryBed = false) =>
      points("home", { housing: housing(tier), equipment: { fridge, bed, luxuryBed } });
    expect(home("couch")).toBe(0);
    expect(home("cheap")).toBe(16);
    expect(home("nice")).toBe(20);
    expect(home("couch", true)).toBe(8);
    expect(home("cheap", true, true)).toBe(32);
    expect(home("couch", true, true, true)).toBe(24);
    expect(home("cheap", true, true, true)).toBe(40);
    expect(home("nice", true, true, true)).toBe(40);
  });

  it("Casa: os itens param em 24 pontos e a categoria em 40", () => {
    const many = { ...zero.equipment, a: true, b: true, c: true, d: true, e: true, fridge: true } as PlayerState["equipment"];
    expect(points("home", { housing: housing("couch", 4), equipment: many })).toBe(24);
    expect(points("home", { housing: housing("nice", 4), equipment: many })).toBe(40);
  });

  it("Casa: sem-teto conta 0 e itens bloqueados pelo despejo não pontuam enquanto bloqueados", () => {
    const items = { fridge: true, bed: true, luxuryBed: false };
    expect(points("home", { housing: housing("cheap"), equipment: items })).toBe(32);
    expect(points("home", { housing: housing("cheap", 4, { evicted: true, rentArrears: 50 }), equipment: items })).toBe(16);
    expect(points("home", { housing: housing("couch", 4, { evicted: true, homeless: true, rentArrears: 50 }), equipment: items })).toBe(0);
    // Quitado o aluguel em aberto, os itens voltam a valer.
    expect(points("home", { housing: housing("couch"), equipment: items })).toBe(16);
  });

  it("Pontualidade está ativa: 10 por aluguel pago em dia, até 30", () => {
    expect(scoreCategories.find((category) => category.id === "punctuality")).toMatchObject({ active: true, max: 30, soon: 0 });
    expect(rentOnTimeCount(zero)).toBe(0);
    expect(points("punctuality", { rentOnTime: 0 })).toBe(0);
    expect(points("punctuality", { rentOnTime: 1 })).toBe(10);
    expect(points("punctuality", { rentOnTime: 2 })).toBe(20);
    expect(points("punctuality", { rentOnTime: 3 })).toBe(30);
    expect(points("punctuality", { rentOnTime: 5 })).toBe(30);
    expect(rentOnTimeCount({ rentOnTime: -1 })).toBe(0);
  });

  it("o registro conta o aluguel pago em casa e o cobrado na virada sem multa; o atrasado não conta", () => {
    const due = (fields: Partial<PlayerState>) => ({ ...zero, housing: housing("couch", 1), ...fields });
    expect(settleRent(due({ housing: housing("couch", 1, { rentPaid: true }) })).player.rentOnTime).toBe(1);
    expect(settleRent(due({ bank: 200 })).player.rentOnTime).toBe(1);
    expect(settleRent(due({ cash: 200 })).player.rentOnTime).toBe(1);
    const late = settleRent(due({ cash: 0, bank: 0 }));
    expect(late.rent.late).toBe(true);
    expect(late.player.rentOnTime).toBe(0);
    // Fora da semana do vencimento nada muda; sem-teto não tem aluguel.
    expect(settleRent({ ...zero, rentOnTime: 2, housing: housing("couch", 3) }).player.rentOnTime).toBe(2);
    expect(settleRent({ ...zero, rentOnTime: 2, housing: housing("couch", 1, { homeless: true }) }).player.rentOnTime).toBe(2);
  });

  it("Missões: 20 pelo objetivo secreto cumprido; as globais ficam para depois", () => {
    expect(points("missions", {})).toBe(0);
    expect(points("missions", { objective: { ...zero.objective, done: true } })).toBe(20);
    expect(scoreCategories.find((category) => category.id === "missions")).toMatchObject({ active: true, max: 20, soon: 30 });
  });

  it("Papel vale até 40 pelo papel escolhido; Pet vale os pontos acumulados do pet, até 30", () => {
    expect(scoreCategories.find((category) => category.id === "role")).toMatchObject({ active: true, max: 40, soon: 0 });
    expect(scoreCategories.find((category) => category.id === "pet")).toMatchObject({ active: true, max: 30, soon: 0 });
    expect(points("role", {})).toBe(0);
    const role = (id: RoleId | null, studies: number) => ({ role: { id, offer: ["concurseiro", "sossegado"] as RoleId[], progress: { studies, calmWeeks: 0, shifts: {}, social: 0 } } });
    expect(points("role", role(null, 5))).toBe(0);
    expect(points("role", role("concurseiro", 5))).toBe(5 * roles.roles[0].points);
    expect(points("role", role("concurseiro", 20))).toBe(40);
    expect(points("role", role("sossegado", 20))).toBe(0);
    expect(points("pet", {})).toBe(0);
    const pet = (points: number) => ({ pet: { id: "gato" as const, mood: 3, boughtWeek: 2, cared: false, footWalked: false, points, gone: [] } });
    expect(points("pet", pet(12))).toBe(12);
    expect(points("pet", pet(45))).toBe(30);
  });

  it.each([[0, 0], [20, 0], [22, 0], [23, -1], [25, -1], [26, -2], [50, -10], [60, -13], [100, -26], [110, -30]])(
    "Estresse %i desconta %i (1 a cada 3 acima de 20)",
    (stress, penalty) => {
      expect(points("stress", { stress })).toBe(penalty);
      expect(scoreOf({ ...zero, health: 100, stress: Math.min(stress, 100) }).score).toBe(80 + points("stress", { stress: Math.min(stress, 100) }));
    },
  );

  it("a penalidade de Estresse não passa de −30", () => {
    expect(points("stress", { stress: 200 })).toBe(-30);
  });

  it("o total é a soma das categorias", () => {
    const player: PlayerState = {
      ...zero,
      cash: 615,
      health: 72,
      education: 33,
      happiness: 58,
      stress: 27,
      job: { jobId: "instrutor", xp: 6, promoted: true },
      housing: housing("cheap", 2),
      equipment: { fridge: true, bed: true, luxuryBed: false },
      objective: { ...zero.objective, done: true },
    };
    const { score, breakdown } = scoreOf(player);
    expect(breakdown).toEqual({ money: 51, health: 56, education: 24, happiness: 44, career: 45, home: 32, punctuality: 0, missions: 20, role: 0, pet: 0, stress: -2 });
    expect(score).toBe(51 + 56 + 24 + 44 + 45 + 32 + 20 - 2);
  });

  it("o máximo de cada categoria fecha com a fórmula", () => {
    const { career, home, missions, punctuality } = scoring.categories;
    expect(career.perLevel * career.maxLevel + career.promotion).toBe(career.max);
    // A Casa cheia passa do teto (Cobertura 20 + itens 24 = 44): a categoria para em 40.
    expect(Object.values(home.housing).reduce((a, b) => Math.max(a, b), 0) + home.itemsMax).toBeGreaterThanOrEqual(home.max);
    expect(home.perItem * equipmentIds.length).toBe(home.itemsMax);
    expect(missions.objective + missions.perGlobal * missions.globals).toBe(missions.max);
    expect(punctuality.perRent * punctuality.rents).toBe(punctuality.max);
    expect(Math.max(...jobs.map((job) => job.level))).toBe(career.maxLevel);
  });

  it("total possível: só categorias ativas; com todas ativas, 580", () => {
    expect(possibleScore).toBe(90 + 80 * 3 + 60 + 40 + 30 + 20 + 40 + 30);
    const allActive = scoreCategoryIds.map((id) => categoryOf(id, { ...scoring.categories[id], active: true }, true));
    expect(possibleScoreOf(allActive)).toBe(580);
    const noneActive = scoreCategoryIds.map((id) => categoryOf(id, { ...scoring.categories[id], active: false }));
    expect(possibleScoreOf(noneActive)).toBe(0);
  });

  it("textos de “Como se ganha” e nomes vêm de content/scoring.json", () => {
    expect(scoreCategories.map((category) => category.id)).toEqual(scoring.order);
    for (const category of scoreCategories) {
      const def = scoring.categories[category.id];
      expect(category.label).toBe(def.label);
      expect(category.how).toBe(def.how);
      expect(category.how.length).toBeGreaterThan(10);
    }
    expect(scoreCategories.find((category) => category.id === "stress")?.penalty).toBe(true);
  });

  it("o ranking usa a pontuação nova e o desempate de sempre", () => {
    const result = rankPlayers([{ ...zero, stress: 60, health: 50 }, { ...zero, stress: 10, health: 50 }]);
    expect(result.winner).toBe(1);
    expect(result.ranking.map(({ score, breakdown }) => [score, breakdown.stress])).toEqual([[40, 0], [27, -13]]);
  });
});
