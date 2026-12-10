import { describe, expect, it, vi } from "vitest";
import { places, walkCost } from "../rules";
import {
  IMAGE,
  blockers,
  destinations,
  doorPoint,
  edges,
  nodes,
  occluders,
  townLabelOf,
  townLayout,
  townPath,
  townPathLength,
  townPositionOnPath,
  townWalkDurationMs,
} from "../viewkit/town";
import { walkDurationFor } from "../viewkit/routes";

vi.setConfig({ testTimeout: 30_000 }); // a amostragem de todas as arestas contra todos os prédios é lenta

const inside = (x: number, y: number, [x0, y0, x1, y1]: readonly number[]) => x > x0 && x < x1 && y > y0 && y < y1;

describe("cidade aprovada (vista padrão)", () => {
  it("tem mais de 9 destinos visitáveis, todos lugares das regras, com os ids do catálogo quando definidos", () => {
    expect(destinations.length).toBeGreaterThan(9);
    const ids = destinations.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    const all = ["home", "cobertura", "universidade", "agencia", "mercado", "fastfood", "academia", "parque", "cinema", "clinica", "terminal", "centro_cultural", "padaria", "cafe", "barbearia", "floricultura", "livraria", "lavanderia", "shopping", "revenda", "banco"];
    expect(ids.slice().sort()).toEqual(all.slice().sort());
    for (const id of all) {
      expect(ids, id).toContain(id);
    }
    for (const d of destinations) {
      const place = places.find((p) => p.id === d.id);
      expect(place, `lugar das regras: ${d.id}`).toBeTruthy();
      expect(place!.zone, `zona de ${d.id}`).toBe(d.zone);
    }
    // Os três lugares originais mantêm id e zona.
    expect(places.slice(0, 3).map((p) => [p.id, p.zone])).toEqual([["home", 0], ["agencia", 1], ["universidade", 2]]);
  });

  it("Revenda de carros: 20º lugar, casinha decorativa perto do Terminal, porta ligada ao grafo, fora da fachada", () => {
    const dealer = destinations.find((d) => d.id === "revenda")!;
    expect(townLabelOf("revenda")).toBe("Revenda de carros");
    expect(places.find((p) => p.id === "revenda")).toMatchObject({ label: "Revenda de carros", zone: 1 });
    expect(dealer.zone).toBe(1);
    const door = doorPoint("revenda");
    expect(inside(door.x, door.y, dealer.body)).toBe(false);
    // nenhum outro destino ocupa a área da casinha
    for (const other of destinations) {
      if (other.id === "revenda") continue;
      const overlaps = dealer.rect[0] < other.rect[2] && dealer.rect[2] > other.rect[0] && dealer.rect[1] < other.rect[3] && dealer.rect[3] > other.rect[1];
      expect(overlaps, `sobreposição com ${other.id}`).toBe(false);
    }
    expect(edges.filter(([a, b]) => a === "e_revenda" || b === "e_revenda").length).toBeGreaterThanOrEqual(2);
    expect(townPath("home", "revenda").at(-1)).toEqual(door);
    expect(townPath("revenda", "terminal")[0]).toEqual(door);
  });

  it("Loja de móveis: 19º lugar, id canônico shopping, casinha decorativa perto da torre, porta ligada ao grafo", () => {
    const shop = destinations.find((d) => d.id === "shopping")!;
    expect(townLabelOf("shopping")).toBe("Loja de móveis");
    expect(shop.zone).toBe(0);
    expect(places.find((p) => p.id === "shopping")).toMatchObject({ label: "Loja de móveis", zone: 0 });
    // fica numa casinha que já existia na arte (nenhum outro destino usa a área), com porta fora da fachada
    const home = destinations.find((d) => d.id === "home")!;
    expect(Math.abs((shop.rect[0] + shop.rect[2]) / 2 - (home.rect[0] + home.rect[2]) / 2)).toBeLessThan(200);
    const door = doorPoint("shopping");
    expect(inside(door.x, door.y, shop.body)).toBe(false);
    expect(edges.some(([a, b]) => a === "e_shopping" || b === "e_shopping")).toBe(true);
    // a rota até a loja e de volta pelas calçadas existe e termina na porta
    const route = townPath("home", "shopping");
    expect(route.at(-1)).toEqual(door);
    expect(townPath("shopping", "mercado")[0]).toEqual(door);
    // 1 h da torre (mesma zona), 1 h do Mercado (zona vizinha)
    const cost = (a: string, b: string) => walkCost(places.find((p) => p.id === a)!, places.find((p) => p.id === b)!);
    expect(cost("home", "shopping")).toBe(1);
    expect(cost("shopping", "mercado")).toBe(1);
  });

  it("apartamento e cobertura: mesma torre, mesma zona, nomes próprios e mesmo prédio, sem custo de horas entre si", () => {
    const home = destinations.find((d) => d.id === "home")!;
    const cobertura = destinations.find((d) => d.id === "cobertura")!;
    expect(home.zone).toBe(cobertura.zone);
    expect(townLabelOf("home")).toBe("Apartamento");
    expect(townLabelOf("cobertura")).toBe("Cobertura");
    // Cobertura no topo, apartamento nos andares de baixo, na mesma torre (x sobreposto) e sem se sobrepor.
    expect(cobertura.rect[3]).toBeLessThanOrEqual(home.rect[1]);
    expect(Math.max(home.rect[0], cobertura.rect[0])).toBeLessThan(Math.min(home.rect[2], cobertura.rect[2]));
    const pa = places.find((p) => p.id === "home")!;
    const pb = places.find((p) => p.id === "cobertura")!;
    expect(pa.building).toBeDefined();
    expect(pa.building).toBe(pb.building);
    expect(walkCost(pa, pb)).toBe(0);
    // Chegadas distintas, ambas na calçada da base da torre.
    expect(doorPoint("home")).not.toEqual(doorPoint("cobertura"));
    expect(Math.abs(doorPoint("home").y - doorPoint("cobertura").y)).toBeLessThan(10);
  });

  it("nós, alvos, bloqueadores e oclusores ficam dentro da imagem", () => {
    for (const o of occluders) expect(o.points.length).toBeGreaterThanOrEqual(3);
    for (const d of destinations) {
      const [px, py] = d.pinAt;
      expect(px >= 0 && py >= 0 && px <= IMAGE.width && py <= IMAGE.height, `pino de ${d.id}`).toBe(true);
      const door = doorPoint(d.id);
      expect(inside(door.x, door.y, d.body), `porta de ${d.id} fora do prédio`).toBe(false);
    }
    for (const [x, y] of Object.values(nodes)) {
      expect(x >= 0 && x <= IMAGE.width && y >= 0 && y <= IMAGE.height).toBe(true);
    }
    for (const d of destinations) {
      const [x0, y0, x1, y1] = d.rect;
      expect(x0 >= 0 && y0 >= 0 && x1 <= IMAGE.width && y1 <= IMAGE.height && x0 < x1 && y0 < y1, d.id).toBe(true);
    }
    for (const o of occluders) for (const [x, y] of o.points) expect(x >= 0 && x <= IMAGE.width && y >= 0 && y <= IMAGE.height).toBe(true);
  });

  it("todo destino é alcançável a pé a partir de qualquer outro, pelas calçadas", () => {
    for (const a of destinations) {
      for (const b of destinations) {
        if (a.id === b.id) continue;
        const path = townPath(a.id, b.id);
        expect(path[0]).toEqual(doorPoint(a.id));
        expect(path.at(-1)).toEqual(doorPoint(b.id));
      }
    }
  });

  it("as rotas não atravessam fachadas nem bloqueadores (amostragem a cada 3 px)", () => {
    // Cada aresta do grafo é uma rota possível: testar as arestas cobre todas as combinações.
    const rects = [...destinations.map((d) => d.body), ...blockers];
    for (const [a, b] of edges) {
      const [ax, ay] = nodes[a];
      const [bx, by] = nodes[b];
      const len = Math.hypot(bx - ax, by - ay);
      for (let t = 0; t <= len; t += 3) {
        const x = ax + ((bx - ax) * t) / len;
        const y = ay + ((by - ay) * t) / len;
        for (const r of rects) expect(inside(x, y, r), `${a}→${b} entra em fachada em (${x.toFixed(0)},${y.toFixed(0)})`).toBe(false);
      }
    }
  });

  it("a cobrança por caminhada é a das regras; a duração da animação usa o comprimento da rota", () => {
    const cost = (a: string, b: string) => walkCost(places.find((p) => p.id === a)!, places.find((p) => p.id === b)!);
    expect(cost("home", "mercado")).toBe(1); // zona 0 → 1: 1 + floor(1 ÷ 2)
    expect(cost("mercado", "fastfood")).toBe(1); // zona 1 → 2
    expect(cost("home", "universidade")).toBe(2); // zona 0 → 2: 1 + floor(2 ÷ 2)
    expect(cost("home", "cobertura")).toBe(0); // mesmo prédio
    expect(townWalkDurationMs("home", "cobertura")).toBeGreaterThanOrEqual(400);
    expect(townWalkDurationMs("cafe", "terminal")).toBeGreaterThan(townWalkDurationMs("home", "mercado"));
    expect(walkDurationFor("cidade", "home", "mercado")).toBe(townWalkDurationMs("home", "mercado"));
    const path = townPath("home", "fastfood");
    expect(townPositionOnPath(path, 0)).toMatchObject(doorPoint("home"));
    expect(townPositionOnPath(path, 1)).toMatchObject(doorPoint("fastfood"));
    expect(townPathLength(path)).toBeGreaterThan(800);
  });

  it("áreas clicáveis não se sobrepõem, exceto os dois acessos da mesma torre (que só se tocam)", () => {
    const overlap = (a: readonly number[], b: readonly number[]) =>
      Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
    for (let i = 0; i < destinations.length; i++) {
      for (let j = i + 1; j < destinations.length; j++) {
        const a = destinations[i];
        const b = destinations[j];
        const tower = new Set([a.id, b.id]);
        const area = overlap(a.rect, b.rect);
        if (tower.has("home") && tower.has("cobertura")) expect(area).toBe(0);
        else expect(area, `${a.id} × ${b.id}`).toBeLessThan(0.1 * Math.min(...[a, b].map((d) => (d.rect[2] - d.rect[0]) * (d.rect[3] - d.rect[1]))));
      }
    }
  });

  it("enquadramento: a imagem cobre a tela inteira; só rola o que passa dela", () => {
    const wide = townLayout(1280, 720);
    expect(wide.scale).toBeCloseTo(1280 / IMAGE.width, 6);
    expect(wide.height).toBeCloseTo(720, 0);
    expect(wide.scrollable).toBe(false);
    const portrait = townLayout(375, 667);
    expect(portrait.scale).toBeCloseTo(667 / IMAGE.height, 6);
    expect(portrait.height).toBeCloseTo(667, 0);
    expect(portrait.scrollable).toBe(true);
    expect(portrait.width).toBeGreaterThan(375);
    // proporção preservada
    expect(portrait.width / portrait.height).toBeCloseTo(IMAGE.width / IMAGE.height, 4);
    const ultrawide = townLayout(1920, 800);
    expect(ultrawide.width).toBe(1920);
    expect(ultrawide.height).toBeGreaterThan(800);
  });
});
