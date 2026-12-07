import { describe, expect, it } from "vitest";
import { clockModel, slicePath } from "../viewkit/clock";

const hoursOf = (model: ReturnType<typeof clockModel>, kind: string) =>
  model.slices.filter((slice) => slice.kind === kind).reduce((sum, slice) => sum + (slice.to - slice.from), 0);

describe("relógio: fatias", () => {
  it("semana cheia: só as horas que restam, o círculo inteiro", () => {
    const model = clockModel(60);
    expect(model.slices).toEqual([{ kind: "left", from: 0, to: 60 }]);
    expect(model.missing).toBe(0);
  });

  it("horas gastas ficam no começo e as que restam no fim, sempre somando 60", () => {
    const model = clockModel(42);
    expect(model.slices).toEqual([
      { kind: "spent", from: 0, to: 18 },
      { kind: "left", from: 18, to: 60 },
    ]);
  });

  it("a prévia começa onde as horas gastas acabam: primeiro a caminhada, depois a ação", () => {
    const model = clockModel(42, { walk: 3, action: 4 });
    expect(model.slices).toEqual([
      { kind: "spent", from: 0, to: 18 },
      { kind: "walk", from: 18, to: 21 },
      { kind: "action", from: 21, to: 25 },
      { kind: "left", from: 25, to: 60 },
    ]);
    expect(model.missing).toBe(0);
  });

  it("só caminhada, ou só ação, não deixam fatia vazia", () => {
    expect(clockModel(30, { walk: 2, action: 0 }).slices.map((slice) => slice.kind)).toEqual(["spent", "walk", "left"]);
    expect(clockModel(30, { walk: 0, action: 5 }).slices.map((slice) => slice.kind)).toEqual(["spent", "action", "left"]);
  });

  it("o que não cabe vai só até onde há horas, e o resto vira `missing`", () => {
    const model = clockModel(3, { walk: 3, action: 4 });
    expect(hoursOf(model, "walk")).toBe(3);
    expect(hoursOf(model, "action")).toBe(0);
    expect(hoursOf(model, "left")).toBe(0);
    expect(model.missing).toBe(4);
    const noWalk = clockModel(3, { walk: 0, action: 5 });
    expect(hoursOf(noWalk, "action")).toBe(3);
    expect(noWalk.missing).toBe(2);
  });

  it("sem horas, o círculo é todo de horas gastas e qualquer prévia fica por conta de `missing`", () => {
    const model = clockModel(0, { walk: 1, action: 1 });
    expect(model.slices).toEqual([{ kind: "spent", from: 0, to: 60 }]);
    expect(model.missing).toBe(2);
  });

  it("valores fora do círculo são limitados (nunca negativos nem acima de 60)", () => {
    expect(clockModel(75).left).toBe(60);
    expect(clockModel(-4).left).toBe(0);
    expect(clockModel(10, { walk: -3, action: 2 }).slices.map((slice) => slice.kind)).toEqual(["spent", "action", "left"]);
  });

  it("a soma das fatias é sempre o total da semana", () => {
    for (const left of [0, 1, 17, 30, 48, 59, 60]) {
      for (const preview of [null, { walk: 1, action: 0 }, { walk: 2, action: 6 }, { walk: 0, action: 40 }]) {
        const model = clockModel(left, preview);
        expect(model.slices.reduce((sum, slice) => sum + (slice.to - slice.from), 0), `${left} ${JSON.stringify(preview)}`).toBe(60);
      }
    }
  });
});

describe("relógio: caminho SVG", () => {
  it("meio círculo gasta o ângulo certo: de 0 h a 30 h termina na base, no sentido horário", () => {
    expect(slicePath(0, 30)).toBe("M50 50L50 4A46 46 0 0 1 50 96Z");
  });

  it("um quarto marca o arco pequeno; mais de meio, o grande", () => {
    expect(slicePath(0, 15)).toContain("A46 46 0 0 1 96 50");
    expect(slicePath(0, 45)).toContain("A46 46 0 1 1 4 50");
  });

  it("o círculo inteiro vira um caminho fechado de dois arcos (um arco só não fecha)", () => {
    const path = slicePath(0, 60);
    expect(path.match(/A/g)).toHaveLength(2);
    expect(path.startsWith("M50 4")).toBe(true);
  });

  it("fatia vazia ou total inválido não desenham nada", () => {
    expect(slicePath(10, 10)).toBe("");
    expect(slicePath(12, 3)).toBe("");
    expect(slicePath(0, 5, 0)).toBe("");
  });

  it("as fatias vizinhas se encontram no mesmo ponto", () => {
    const point = (path: string, which: "start" | "end") => {
      const numbers = path.match(/-?\d+(\.\d+)?/g)!.map(Number);
      // M cx cy L x0 y0 A r r flag flag x1 y1 Z
      return which === "start" ? [numbers[2], numbers[3]] : [numbers.at(-2), numbers.at(-1)];
    };
    expect(point(slicePath(0, 18), "end")).toEqual(point(slicePath(18, 21), "start"));
    expect(point(slicePath(18, 21), "end")).toEqual(point(slicePath(21, 60), "start"));
  });
});
