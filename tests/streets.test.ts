import { describe, expect, it } from "vitest";
import { buildStreetGraph, shortestRoute } from "../viewkit/streets";
import type { Xy } from "../viewkit/streets";
import { blockers, destinations, doorPoint, townPath, townPathLength } from "../viewkit/town";

const route = (nodes: Record<string, Xy>, links: [string, string][], from: string, to: string) => {
  const graph = buildStreetGraph(nodes, links);
  const ids = shortestRoute(graph, graph.nodeOf.get(from)!, graph.nodeOf.get(to)!);
  return ids?.map((id) => graph.points.get(id)!);
};
const length = (points: readonly Xy[]) => points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0);

describe("grafo de ruas", () => {
  it("nós no mesmo ponto, de trechos diferentes, são um só", () => {
    // Dois trechos que se encontram no ponto (10, 0) com ids diferentes: sem juntar, não haveria caminho de a até d.
    const nodes = { a: [0, 0], b1: [10, 0], b2: [10, 0], d: [10, 10] } as const;
    const found = route(nodes, [["a", "b1"], ["b2", "d"]], "a", "d");
    expect(found).toBeTruthy();
    expect(length(found!)).toBeCloseTo(20);
  });

  it("onde duas ruas se cruzam há um cruzamento, e o caminho vira ali", () => {
    // Um "x": a→b e c→d se cruzam em (5, 5). De a a c o caminho curto passa pelo cruzamento.
    const nodes = { a: [0, 0], b: [10, 10], c: [0, 10], d: [10, 0] } as const;
    const found = route(nodes, [["a", "b"], ["c", "d"]], "a", "c");
    expect(found).toBeTruthy();
    expect(length(found!)).toBeCloseTo(2 * Math.hypot(5, 5));
  });

  it("um nó que toca o meio de uma rua divide a rua ali", () => {
    const nodes = { a: [0, 0], b: [20, 0], m: [10, 0.3], z: [10, 10] } as const;
    const found = route(nodes, [["a", "b"], ["m", "z"]], "a", "z");
    expect(found).toBeTruthy();
    expect(length(found!)).toBeCloseTo(20, 0);
  });

  it("sem ligação não há rota", () => {
    expect(route({ a: [0, 0], b: [5, 0], c: [50, 50], d: [60, 50] }, [["a", "b"], ["c", "d"]], "a", "d")).toBeUndefined();
  });
});

describe("rotas da cidade sem voltas à toa", () => {
  const pairs = destinations.flatMap((a) => destinations.filter((b) => a.id < b.id).map((b) => [a.id, b.id] as const));

  it("nenhuma rota passa duas vezes pelo mesmo ponto", () => {
    const repeated: string[] = [];
    for (const [a, b] of pairs) {
      const path = townPath(a, b);
      for (let i = 0; i < path.length; i++) {
        for (let j = i + 3; j < path.length; j++) {
          if (Math.hypot(path[i].x - path[j].x, path[i].y - path[j].y) < 2) repeated.push(`${a} → ${b}: refaz (${path[i].x}, ${path[i].y})`);
        }
      }
    }
    expect(repeated).toEqual([]);
  });

  it("as rotas reais não entram nas fachadas, inclusive nos cruzamentos novos", () => {
    const rects = [...destinations.map((d) => d.body), ...blockers];
    const entered: string[] = [];
    for (const [a, b] of pairs) {
      const path = townPath(a, b);
      for (let k = 1; k < path.length; k++) {
        const len = Math.hypot(path[k].x - path[k - 1].x, path[k].y - path[k - 1].y);
        for (let t = 0; t <= len; t += 3) {
          const x = path[k - 1].x + ((path[k].x - path[k - 1].x) * t) / (len || 1);
          const y = path[k - 1].y + ((path[k].y - path[k - 1].y) * t) / (len || 1);
          for (const [x0, y0, x1, y1] of rects) if (x > x0 && x < x1 && y > y0 && y < y1) entered.push(`${a} → ${b} em (${x.toFixed(0)}, ${y.toFixed(0)})`);
        }
      }
    }
    expect(entered).toEqual([]);
  });

  it("as rotas ficaram mais curtas: a soma de todos os pares cai e os trechos da torre não dão a volta no bairro", () => {
    // Antes de ligar os cruzamentos a soma dos 190 pares entre os 20 primeiros lugares era ~165 000 px; cobertura → universidade, ~836 px.
    const total = pairs.filter((pair) => !pair.includes("banco")).reduce((sum, [a, b]) => sum + townPathLength(townPath(a, b)), 0);
    expect(total).toBeLessThan(155_000);
    expect(townPathLength(townPath("cobertura", "universidade"))).toBeLessThan(500);
    expect(townPathLength(townPath("cobertura", "shopping"))).toBeLessThan(400);
  });

  it("o banco chega a todos os lugares pela rua mais direta, sem rodeio", () => {
    const detours: string[] = [];
    for (const other of destinations.filter((d) => d.id !== "banco")) {
      const [p, q] = [doorPoint("banco"), doorPoint(other.id)];
      const ratio = townPathLength(townPath("banco", other.id)) / Math.hypot(p.x - q.x, p.y - q.y);
      if (ratio > 2.5) detours.push(`banco → ${other.id}: ${ratio.toFixed(2)}× a linha reta`);
    }
    expect(detours).toEqual([]);
  });

  it("as pontas são as portas exatas dos lugares", () => {
    for (const [a, b] of pairs) {
      const path = townPath(a, b);
      expect(path[0]).toEqual(doorPoint(a));
      expect(path.at(-1)).toEqual(doorPoint(b));
    }
  });
});
