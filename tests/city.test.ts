import { describe, expect, it } from "vitest";
import { places, walkCost } from "../rules";
import {
  CITY_SIZE,
  cityPath,
  cityPathLength,
  cityPositionOnPath,
  cityWalkDurationMs,
  decor,
  allHorizontalRoads,
  allVerticalRoads,
  doorOf,
  isOccluded,
  landmarkExtent,
  landmarks,
  frameCamera,
  FILL,
  LABEL_RESERVE,
  peripheral,
  safeInsets,
  visibleGroundBounds,
  world,
  playablePlaceIds,
  LANDSCAPE,
  PORTRAIT,
  playableRegion,
  projectionFor,
  project,
  sidewalkCols,
  sidewalkRows,
  toPx,
  unproject,
} from "../viewkit/city";
import { walkDurationFor } from "../viewkit/routes";

// Catálogo de destinos da spec de design.
const catalog = ["home", "fastfood", "mercado", "academia", "parque", "universidade", "agencia", "shopping", "centro_cultural"];

describe("bairro 3D de exemplo (vista C)", () => {
  it("tem 48×36 u e os nove destinos do catálogo; só casa, agência e universidade são lugares das regras", () => {
    expect(CITY_SIZE).toEqual({ width: 48, height: 36 });
    expect(landmarks).toHaveLength(9);
    const ids = new Map([["casa", "home"], ["lanchonete", "fastfood"]]);
    expect(landmarks.map((l) => ids.get(l.id) ?? l.id).sort()).toEqual([...catalog].sort());

    const interactive = landmarks.filter((l) => l.placeId !== null);
    expect(interactive.map((l) => l.placeId).sort()).toEqual(["agencia", "home", "universidade"]);
    for (const l of interactive) expect(places.some((place) => place.id === l.placeId)).toBe(true);
    // Os seis marcos visuais não entram nas regras.
    expect(landmarks.filter((l) => l.placeId === null)).toHaveLength(6);
  });

  it("Casa, Agência e Universidade ficam em quarteirões diferentes (a mais de 10 u uma da outra)", () => {
    const [a, b, c] = ["home", "agencia", "universidade"].map(doorOf);
    for (const [p, q] of [[a, b], [a, c], [b, c]]) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(10);
  });

  it("as portas ficam nas calçadas, fora de qualquer prédio", () => {
    for (const l of landmarks) {
      expect(sidewalkRows).toContain(l.door.y);
      for (const other of [...landmarks.map((m) => m.rect), ...decor.map((d) => d.rect)]) {
        const inside = l.door.x > other.x0 && l.door.x < other.x1 && l.door.y > other.y0 && l.door.y < other.y1;
        expect(inside).toBe(false);
      }
    }
  });

  it("as rotas entre os três destinos andam só em calçadas e faixas, sem cortar prédios", () => {
    const pairs = [["home", "agencia"], ["agencia", "universidade"], ["home", "universidade"], ["universidade", "home"]];
    const rects = [...landmarks.map((l) => l.rect), ...decor.map((d) => d.rect)];
    for (const [from, to] of pairs) {
      const path = cityPath(from, to);
      expect(path[0]).toEqual(doorOf(from));
      expect(path.at(-1)).toEqual(doorOf(to));
      const total = cityPathLength(path);
      for (let d = 0; d <= total; d += 0.25) {
        const p = cityPositionOnPath(path, d / total);
        expect(sidewalkRows.includes(p.y) || sidewalkCols.includes(p.x), `${from}→${to} fora da calçada em (${p.x},${p.y})`).toBe(true);
        for (const r of rects) {
          expect(p.x > r.x0 - 0.2 && p.x < r.x1 + 0.2 && p.y > r.y0 - 0.2 && p.y < r.y1 + 0.2, `${from}→${to} dentro de prédio em (${p.x},${p.y})`).toBe(false);
        }
      }
    }
  });

  it("na chegada o boneco não fica atrás de nada; a silhueta de oclusão liga quando algo tapa o caminho", () => {
    for (const proj of [LANDSCAPE, PORTRAIT]) {
      for (const place of ["home", "agencia", "universidade"]) expect(isOccluded(doorOf(place), proj), `chegada em ${place}`).toBe(false);
    }
    const path = cityPath("home", "agencia");
    const total = cityPathLength(path);
    let hidden = 0;
    for (let d = 0; d <= total; d += 0.5) if (isOccluded(cityPositionOnPath(path, d / total))) hidden += 1;
    expect(hidden).toBeGreaterThan(0);
  });

  it("a animação do bairro usa o comprimento da rota; as horas continuam sendo as das regras", () => {
    const home = places.find((p) => p.id === "home")!;
    const agencia = places.find((p) => p.id === "agencia")!;
    const uni = places.find((p) => p.id === "universidade")!;
    expect([walkCost(home, agencia), walkCost(home, uni), walkCost(agencia, uni)]).toEqual([2, 3, 2]);
    expect(cityWalkDurationMs("home", "agencia")).toBeGreaterThan(3000);
    expect(walkDurationFor("c", "home", "agencia")).toBe(cityWalkDurationMs("home", "agencia"));
    expect(walkDurationFor("a", "home", "agencia")).toBe(2000);
  });

  it("projeta e desprojeta com 35° de elevação e azimute de -22°", () => {
    const p = project(30, 12, 0);
    const q = unproject(p.x, p.y);
    expect(q.x).toBeCloseTo(30, 9);
    expect(q.y).toBeCloseTo(12, 9);
  });

  it("o quadro único é fixo por viewport: mostra destinos, entradas e rotas inteiros, na maior escala possível", () => {
    for (const [w, h] of [[1280, 612], [375, 500], [390, 520], [1024, 600]] as const) {
      const cam = frameCamera(w, h);
      expect(frameCamera(w, h)).toEqual(cam); // não depende de estado nem do boneco
      const pad = w < 640 ? 10 : 14;
      const safe = safeInsets(w);
      const inside = (scaleUp: number) =>
        playableRegion(cam.projection).every((p) => {
          const px = toPx({ ...cam, scale: cam.scale * scaleUp }, w, h, p);
          return px.x >= pad - 1 && px.x <= w - pad + 1 && px.y >= safe.top + LABEL_RESERVE.top - 1 && px.y <= h - safe.bottom - LABEL_RESERVE.bottom + 1;
        });
      expect(inside(1), `região visível em ${w}×${h}`).toBe(true);
      expect(inside(1.01), `escala não cresce mais em ${w}×${h}`).toBe(false);
      for (const id of playablePlaceIds) {
        const l = landmarks.find((m) => m.placeId === id)!;
        const e = landmarkExtent(l, cam.projection);
        const tl = toPx(cam, w, h, { x: e.u0, y: e.v0 });
        const br = toPx(cam, w, h, { x: e.u1, y: e.v1 });
        expect(tl.x).toBeGreaterThanOrEqual(0);
        expect(br.x).toBeLessThanOrEqual(w);
        expect(tl.y).toBeGreaterThanOrEqual(0);
        expect(br.y).toBeLessThanOrEqual(h);
      }
    }
    expect(projectionFor(1280, 612)).toBe(LANDSCAPE);
    expect(projectionFor(375, 500)).toBe(PORTRAIT);
    // O quadro cresce com o viewport (nada de maquete minúscula).
    expect(frameCamera(1280, 720).scale).toBeGreaterThan(18);
    expect(frameCamera(375, 667).scale).toBeGreaterThan(8.5);
  });

  it("a cidade cobre a viewport inteira, inclusive atrás do HUD e do painel", () => {
    for (const [w, h] of [[1280, 720], [1920, 1080], [2560, 1080], [375, 667], [390, 844], [412, 915], [768, 1024], [1024, 768], [320, 568]] as const) {
      const g = visibleGroundBounds(w, h);
      expect(g.x0, `x0 em ${w}×${h}`).toBeGreaterThanOrEqual(world.x0);
      expect(g.y0, `y0 em ${w}×${h}`).toBeGreaterThanOrEqual(world.y0);
      expect(g.x1, `x1 em ${w}×${h}`).toBeLessThanOrEqual(world.x1);
      expect(g.y1, `y1 em ${w}×${h}`).toBeLessThanOrEqual(world.y1);
    }
  });

  it("o entorno periférico é só fundo: fora do bairro jogável, das ruas, das calçadas e sem destinos", () => {
    expect(peripheral.length).toBeGreaterThan(10);
    const rects = [...landmarks.map((l) => l.rect), ...decor.map((d) => d.rect)];
    const half = 2;
    const onRoad = (x: number, y: number) =>
      allHorizontalRoads.some((c) => Math.abs(y - c) < half) || allVerticalRoads.some((c) => Math.abs(x - c) < half);
    for (const cell of peripheral) {
      const mapRect = { x0: 0, y0: 0, x1: CITY_SIZE.width, y1: CITY_SIZE.height };
      const overlapsMap = cell.rect.x0 < mapRect.x1 && cell.rect.x1 > mapRect.x0 && cell.rect.y0 < mapRect.y1 && cell.rect.y1 > mapRect.y0;
      expect(overlapsMap, "célula dentro do bairro jogável").toBe(false);
      expect(cell.rect.x0 >= FILL.x0 - 20 && cell.rect.x1 <= FILL.x1 + 20).toBe(true);
      for (const h of cell.houses) {
        for (const [x, y] of [[h.rect.x0, h.rect.y0], [h.rect.x1, h.rect.y0], [h.rect.x1, h.rect.y1], [h.rect.x0, h.rect.y1]] as const) {
          expect(onRoad(x, y), "casa sobre rua ou calçada").toBe(false);
          expect(rects.some((r) => x > r.x0 && x < r.x1 && y > r.y0 && y < r.y1)).toBe(false);
        }
      }
      for (const t of cell.trees) expect(onRoad(t.x, t.y), "árvore sobre rua ou calçada").toBe(false);
    }
    // Os marcos de fundo não viram lugares: continuam só os 9 do catálogo e 3 jogáveis.
    expect(landmarks).toHaveLength(9);
    expect(landmarks.filter((l) => l.placeId !== null)).toHaveLength(3);
  });
});
