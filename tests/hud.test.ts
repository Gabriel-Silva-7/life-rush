import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import jobsData from "../content/jobs.json";
import { shiftsToPromotion } from "../rules";
import { activeEffects, hudStatLabels, jobStatus, weekCounters } from "../viewkit/hud";
import { destinations, labelAnchor } from "../viewkit/town";

describe("HUD: nomes dos números", () => {
  it("os cinco números têm nome completo em português", () => {
    expect(hudStatLabels).toEqual({ money: "Dinheiro", health: "Saúde", education: "Educação", happiness: "Felicidade", stress: "Estresse" });
  });
});

describe("HUD: emprego e promoção", () => {
  it("sem emprego, manda para a Agência", () => {
    expect(jobStatus(null)).toEqual({ kind: "none", text: "Sem emprego · vá à Agência" });
  });

  it("os turnos da promoção vêm do conteúdo (XP do limiar ÷ XP do turno)", () => {
    expect(shiftsToPromotion).toBe(Math.ceil(jobsData.promotion.xp / jobsData.shift.xp));
    expect(shiftsToPromotion).toBe(6);
  });

  it("cargo, local (nome do mapa) e progresso real", () => {
    const status = jobStatus({ jobId: "atendente", xp: 2, promoted: false });
    expect(status).toMatchObject({ kind: "job", title: "Atendente", place: "Lanchonete", shifts: 2, needed: 6, promoted: false });
    expect(status.text).toBe("Atendente · Lanchonete · 2/6 turnos para promoção");
    expect(jobStatus({ jobId: "monitor", xp: 0, promoted: false }).text).toBe("Monitor · Universidade · 0/6 turnos para promoção");
  });

  it("promovido: diz que foi promovido e o progresso nunca passa do necessário", () => {
    const promoted = jobStatus({ jobId: "repositor", xp: 9, promoted: true });
    expect(promoted).toMatchObject({ kind: "job", promoted: true, shifts: 6 });
    expect(promoted.text).toBe("Repositor · Mercado · promovido");
  });

  it("emprego desconhecido (save de outra versão) é tratado como sem emprego", () => {
    expect(jobStatus({ jobId: "inexistente", xp: 1, promoted: false }).kind).toBe("none");
  });
});

describe("HUD: contadores da semana", () => {
  it("refeições contra o mínimo das regras; lazer só a contagem, com o limite do ganho à parte", () => {
    const counters = weekCounters({ mealsThisWeek: 2, leisureThisWeek: 1 });
    expect(counters.meals).toEqual({ count: 2, required: balance.weekEnd.mealsRequired, met: false });
    expect(counters.leisure).toEqual({ count: 1, limit: balance.gains.leisureLimit });
    expect(weekCounters({ mealsThisWeek: 3, leisureThisWeek: 0 }).meals.met).toBe(true);
    expect(weekCounters({ mealsThisWeek: 5, leisureThisWeek: 0 }).meals.met).toBe(true);
  });
});

describe("HUD: efeitos ativos", () => {
  const base = { burnoutNext: false, hospitalNext: false, debt: 0 };

  it("nenhum efeito quando está tudo normal", () => {
    expect(activeEffects(base)).toEqual([]);
  });

  it("só efeitos que existem nas regras: internação, esgotamento e dívida (a semana curta sem número)", () => {
    expect(activeEffects({ ...base, hospitalNext: true, burnoutNext: true, debt: 5 }).map((e) => e.id)).toEqual(["hospital", "burnout", "debt"]);
    const [hospital] = activeEffects({ ...base, hospitalNext: true });
    expect(hospital).toMatchObject({ label: "Internado" });
    expect(hospital.detail).toBe("Internação: esta semana é mais curta.");
    expect(activeEffects({ ...base, burnoutNext: true })[0].detail).toBe("Esgotamento: esta semana é mais curta.");
    expect(hospital.detail).not.toMatch(/\d/);
  });

  it("dívida vale com dívida positiva; zero não é dívida", () => {
    expect(activeEffects({ ...base, debt: 0 })).toEqual([]);
    expect(activeEffects({ ...base, debt: 1 }).map((e) => e.id)).toEqual(["debt"]);
  });
});

describe("mapa: nomes dos lugares", () => {
  it("o nome fica logo abaixo do prédio, ou onde o conteúdo mandar", () => {
    const home = destinations.find((d) => d.id === "home")!;
    const at = labelAnchor(home);
    expect(at.x).toBe((home.rect[0] + home.rect[2]) / 2);
    expect(at.y).toBeGreaterThan(home.rect[3]);
    expect(labelAnchor({ rect: [0, 0, 10, 10], labelAt: [40, 50] })).toEqual({ x: 40, y: 50 });
  });

  it("todo destino tem âncora dentro da imagem", () => {
    for (const d of destinations) {
      const at = labelAnchor(d);
      expect(at.x).toBeGreaterThan(0);
      expect(at.y).toBeGreaterThan(0);
    }
  });
});
