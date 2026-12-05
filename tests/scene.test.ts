import { describe, expect, it } from "vitest";
import map from "../content/map.json";
import { places } from "../rules";
import {
  BOUNDS,
  buildings,
  computeFrame,
  doorOf,
  facesOf,
  isBehind,
  isBodyPointHidden,
  isFacingCamera,
  occluders,
  pathLength,
  positionOnPath,
  project,
  unproject,
  walkDurationMs,
  walkPath,
} from "../viewkit/scene";
import type { Volume } from "../viewkit/scene";

const cube: Volume = { kind: "box", x0: 0, y0: 0, x1: 1, y1: 1, h0: 0, h1: 1, role: "wall" };

describe("geometria compartilhada A/C", () => {
  it("mantém o mapa de 20×14, os prédios do brief e o mapeamento para os placeIds das regras", () => {
    expect(map.layout.size).toEqual({ width: 20, height: 14 });
    expect(buildings.map(({ briefId, placeId, rect }) => ({ briefId, placeId, rect }))).toEqual([
      { briefId: "casa", placeId: "home", rect: { x0: 2, y0: 2, x1: 6, y1: 5 } },
      { briefId: "trabalho", placeId: "agencia", rect: { x0: 14, y0: 2, x1: 18, y1: 5 } },
      // 2ª rodada: universidade subiu 1 u (y 9..12) para a entrada ficar na face sul.
      { briefId: "universidade", placeId: "universidade", rect: { x0: 8, y0: 9, x1: 12, y1: 12 } },
    ]);
    expect(buildings.map((b) => b.door)).toEqual([{ x: 4, y: 6 }, { x: 16, y: 6 }, { x: 10, y: 13 }]);
    for (const building of buildings) {
      expect(places.some((place) => place.id === building.placeId)).toBe(true);
    }
  });

  it("declara arestas com o comprimento real", () => {
    const nodes = new Map(map.layout.nodes.map((node) => [node.id, node]));
    for (const edge of map.layout.edges) {
      const a = nodes.get(edge.from)!;
      const b = nodes.get(edge.to)!;
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBe(edge.length);
    }
  });

  it("caminha porta a porta; a trilha da universidade contorna o prédio pelo oeste", () => {
    expect(walkPath("home", "agencia")).toEqual([{ x: 4, y: 6 }, { x: 7, y: 6 }, { x: 10, y: 6 }, { x: 16, y: 6 }]);
    expect(walkPath("home", "universidade")).toEqual([{ x: 4, y: 6 }, { x: 7, y: 6 }, { x: 7, y: 13 }, { x: 10, y: 13 }]);
    expect(pathLength(walkPath("home", "agencia"))).toBe(12);
    expect(pathLength(walkPath("home", "universidade"))).toBe(13);
    expect(walkPath("universidade", "home").at(-1)).toEqual(doorOf("home"));
    expect(walkDurationMs(walkPath("home", "agencia"))).toBe(2000);

    const path = walkPath("home", "universidade");
    expect(positionOnPath(path, 0)).toMatchObject({ x: 4, y: 6 });
    expect(positionOnPath(path, 3 / 13)).toMatchObject({ x: 7, y: 6 });
    expect(positionOnPath(path, 1)).toMatchObject({ x: 10, y: 13 });
  });

  it("projeta e desprojeta com a câmera de 35° e azimute de -18°", () => {
    const p = project(7, 11, 0);
    expect(unproject(p.x, p.y).x).toBeCloseTo(7, 9);
    expect(unproject(p.x, p.y).y).toBeCloseTo(11, 9);
    expect(project(0, 0, 1).y).toBeLessThan(project(0, 0, 0).y); // altura sobe na tela
  });

  it("revela as faces sul, oeste e de cima, e esconde norte e leste", () => {
    const faces = facesOf(cube);
    const facing = faces.filter((f) => isFacingCamera(f.normal)).map((f) => f.normal.map((n) => Math.round(n)).join(","));
    expect(facing.sort()).toEqual(["-1,0,0", "0,0,1", "0,1,0"]);
  });

  it("a entrada da universidade (face sul) fica de frente para a câmera e o ponto de chegada não fica atrás de nada", () => {
    const door = doorOf("universidade");
    expect(door.y).toBeGreaterThan(buildings.find((b) => b.placeId === "universidade")!.rect.y1);
    for (const home of ["home", "agencia", "universidade"]) {
      const at = doorOf(home);
      expect(occluders.some((o) => isBehind(at, o))).toBe(false);
    }
    // Cruzando a trilha atrás da universidade o boneco passa atrás dela (oclusão esperada).
    expect(isBehind({ x: 10, y: 6 }, occluders.find((o) => o.id === "b-universidade")!)).toBe(true);
  });

  it("o boneco inteiro fica visível da cruz até a chegada em Casa→Universidade e Agência→Universidade", () => {
    const cruz = { x: 10, y: 6 };
    const routes: [string, string, boolean][] = [["home", "universidade", false], ["agencia", "universidade", true]];
    for (const [from, to, startAtCruz] of routes) {
      const path = walkPath(from, to);
      const total = pathLength(path);
      let startT = 0;
      if (startAtCruz) {
        let travelled = 0;
        for (let i = 1; i < path.length && !(path[i - 1].x === cruz.x && path[i - 1].y === cruz.y); i++) {
          travelled += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
        }
        startT = travelled / total;
      }
      for (let t = startT; t <= 1.0001; t += 0.01) {
        const p = positionOnPath(path, t);
        for (const h of [0.15, 1.0, 2.0, 2.6]) {
          expect(isBodyPointHidden(p, h), `${from}→${to} t=${t.toFixed(2)} h=${h}`).toBe(false);
        }
        expect(occluders.some((o) => o.circle && isBehind(p, o)), `árvore à frente em ${from}→${to} t=${t.toFixed(2)}`).toBe(false);
      }
    }
  });

  it("enquadra o mapa inteiro em 1280×720 e 375×667 com alvos de toque ≥ 44 px", () => {
    // Palco = viewport menos o HUD compacto e o painel (valores medidos no navegador).
    for (const [width, height] of [[1280, 612], [375, 500]] as const) {
      const frame = computeFrame(width, height);
      expect(frame.view.u).toBeLessThanOrEqual(BOUNDS.u0 + 1e-9);
      expect(frame.view.u + frame.view.w).toBeGreaterThanOrEqual(BOUNDS.u1 - 1e-9);
      expect(frame.view.v).toBeLessThanOrEqual(BOUNDS.v0 + 1e-9);
      expect(frame.view.v + frame.view.h).toBeGreaterThanOrEqual(BOUNDS.v1 - 1e-9);
      for (const { extent } of buildings) {
        const topLeft = frame.toPx({ x: extent.u0, y: extent.v0 });
        const bottomRight = frame.toPx({ x: extent.u1, y: extent.v1 });
        expect(topLeft.x).toBeGreaterThanOrEqual(0);
        expect(topLeft.y).toBeGreaterThanOrEqual(0);
        expect(bottomRight.x).toBeLessThanOrEqual(width);
        expect(bottomRight.y).toBeLessThanOrEqual(height);
        expect(bottomRight.x - topLeft.x).toBeGreaterThanOrEqual(44);
        expect(bottomRight.y - topLeft.y).toBeGreaterThanOrEqual(44);
      }
    }
    // Margem lateral de 16 px no retrato: o mapa inteiro cabe em 375 − 2·16 px.
    const portrait = computeFrame(375, 500);
    expect(portrait.scale).toBeCloseTo((375 - 32) / (BOUNDS.u1 - BOUNDS.u0), 5);
  });

  it("lugares que o mapa pequeno não desenha usam a âncora da casa em vez de falhar", () => {
    expect(doorOf("cobertura")).toEqual(doorOf("home"));
    expect(walkPath("mercado", "agencia")).toEqual(walkPath("home", "agencia"));
    expect(walkPath("universidade", "lavanderia").at(-1)).toEqual(doorOf("home"));
  });
});
