// Malhas 3D do bairro de exemplo (procedurais, originais). Tudo é geometria real (laterais, telhados,
// escadas, colunas), fundida com cores por vértice: poucas chamadas de desenho e um material só.
import { BoxGeometry, BufferGeometry, Color, ConeGeometry, CylinderGeometry, Float32BufferAttribute, IcosahedronGeometry } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { facesOf } from "../../viewkit/scene";
import type { Volume } from "../../viewkit/scene";
import { FILL, SIDEWALK_HEIGHT, allHorizontalRoads, allVerticalRoads, cityTrees, landmarks, peripheral, roads, world } from "../../viewkit/city";

export const COLORS = {
  grass: "#7FB35A", lot: "#88BD5E", earth: "#9A6A45", base: "#5E3D26", asphalt: "#52525B", curb: "#DCD1BC",
  mark: "#F3E7C8", paving: "#E6CB9E", wood: "#9C6B4A", glass: "#6FC3D8", glassDark: "#3E7C93", stone: "#CDB68F",
  red: "#C8472F", cream: "#F2D2A3", brick: "#C9704F", brick2: "#B35C3E", door: "#5E2F22", trim: "#F4E1BC",
  teal: "#2F6F8F", gold: "#E5A63C", orange: "#EFA24A", green: "#3D8C6A", sign: "#2F7D5C", lilac: "#D9C8E0",
  plum: "#6B5B95", sage: "#CFE3C8", slate: "#5C6B7A", mustard: "#F2BE4F", gray: "#8D8F98",
} as const;

class Parts {
  readonly list: BufferGeometry[] = [];
  private n = 0;

  private paint(geometry: BufferGeometry, hex: string, jitter: number): void {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    if (g.hasAttribute("uv")) g.deleteAttribute("uv");
    const count = g.getAttribute("position").count;
    const base = new Color(hex);
    const colors: number[] = [];
    this.n += 1;
    for (let i = 0; i < count; i += 3) {
      const k = 1 + jitter * Math.sin((i / 3 + this.n * 7) * 12.9898);
      for (let j = 0; j < 3; j++) colors.push(base.r * k, base.g * k, base.b * k);
    }
    g.setAttribute("color", new Float32BufferAttribute(colors, 3));
    this.list.push(g);
  }

  box(x0: number, y0: number, x1: number, y1: number, h0: number, h1: number, hex: string, jitter = 0.04): this {
    const g = new BoxGeometry(x1 - x0, h1 - h0, y1 - y0);
    g.translate((x0 + x1) / 2, (h0 + h1) / 2, (y0 + y1) / 2);
    this.paint(g, hex, jitter);
    return this;
  }

  /** Telhados e frontões a partir dos volumes compartilhados (gable, gableY, pyramid). */
  roof(kind: Volume["kind"], x0: number, y0: number, x1: number, y1: number, h0: number, h1: number, hex: string): this {
    const positions: number[] = [];
    const normals: number[] = [];
    for (const face of facesOf({ kind, x0, y0, x1, y1, h0, h1, role: "roof" })) {
      for (let i = 1; i < face.points.length - 1; i++) {
        for (const [x, y, h] of [face.points[0], face.points[i], face.points[i + 1]]) {
          positions.push(x, h, y);
          normals.push(face.normal[0], face.normal[2], face.normal[1]);
        }
      }
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(positions, 3));
    g.setAttribute("normal", new Float32BufferAttribute(normals, 3));
    this.paint(g, hex, 0.07);
    return this;
  }

  cyl(cx: number, cy: number, r: number, h0: number, h1: number, hex: string, seg = 8, rTop = r): this {
    const g = new CylinderGeometry(rTop, r, h1 - h0, seg);
    g.translate(cx, (h0 + h1) / 2, cy);
    this.paint(g, hex, 0.04);
    return this;
  }

  cone(cx: number, cy: number, r: number, h0: number, h1: number, hex: string, seg = 8): this {
    const g = new ConeGeometry(r, h1 - h0, seg);
    g.translate(cx, (h0 + h1) / 2, cy);
    this.paint(g, hex, 0.06);
    return this;
  }

  ico(cx: number, cy: number, h: number, r: number, hex: string, jitter = 0.1): this {
    const g = new IcosahedronGeometry(r, 0);
    g.translate(cx, h, cy);
    this.paint(g, hex, jitter);
    return this;
  }

  /** Toldo/marquise: laje + babado de faixas alternadas. */
  awning(x0: number, y0: number, x1: number, y1: number, h0: number, h1: number, a: string, b: string, stripes: number): this {
    this.box(x0, y0, x1, y1, h1 - 0.15, h1, a);
    const w = (x1 - x0) / stripes;
    for (let i = 0; i < stripes; i++) this.box(x0 + i * w, y1 - 0.07, x0 + (i + 1) * w, y1, h0, h1, i % 2 ? b : a, 0.02);
    return this;
  }

  merged(): BufferGeometry {
    return mergeGeometries(this.list)!;
  }
}

// --- Chão: solo contínuo, ruas, calçadas, faixas, praça ----------------------------------------------

export function groundGeometry(): BufferGeometry {
  const { x0: X0, y0: Y0, x1: X1, y1: Y1 } = world;
  const p = new Parts();
  // Solo contínuo (espesso, para nunca aparecer vazio por baixo) em toda a cena.
  p.box(X0, Y0, X1, Y1, -4, 0, COLORS.lot, 0.02);

  const s = roads.sidewalk;
  const half = roads.width / 2;
  const hs = allHorizontalRoads;
  const vs = allVerticalRoads;
  // Asfalto
  for (const c of hs) p.box(X0, c - half + s, X1, c + half - s, 0, 0.04, COLORS.asphalt, 0.015);
  for (const c of vs) p.box(c - half + s, Y0, c + half - s, Y1, 0, 0.04, COLORS.asphalt, 0.015);
  // Trechos de calçada entre as ruas (blocos) e quadrados de esquina
  const spans = (centers: readonly number[], lo: number, hi: number) => {
    const out: [number, number][] = [];
    let at = lo;
    for (const c of centers) {
      out.push([at, c - half]);
      at = c + half;
    }
    out.push([at, hi]);
    return out.filter(([a, b]) => b - a > 0.01);
  };
  const spansX = spans(vs, X0, X1);
  const spansY = spans(hs, Y0, Y1);
  for (const c of hs) {
    for (const [a, b] of spansX) {
      p.box(a, c - half, b, c - half + s, 0, SIDEWALK_HEIGHT, COLORS.curb, 0.02);
      p.box(a, c + half - s, b, c + half, 0, SIDEWALK_HEIGHT, COLORS.curb, 0.02);
    }
  }
  for (const c of vs) {
    for (const [a, b] of spansY) {
      p.box(c - half, a, c - half + s, b, 0, SIDEWALK_HEIGHT, COLORS.curb, 0.02);
      p.box(c + half - s, a, c + half, b, 0, SIDEWALK_HEIGHT, COLORS.curb, 0.02);
    }
  }
  // Faixa central tracejada
  for (const c of hs) {
    for (let xx = X0 + 1; xx < X1 - 1; xx += 2.4) {
      if (vs.some((v) => Math.abs(xx + 0.6 - v) < half + 0.8)) continue;
      p.box(xx, c - 0.07, xx + 1.2, c + 0.07, 0.04, 0.05, COLORS.mark, 0);
    }
  }
  for (const c of vs) {
    for (let yy = Y0 + 1; yy < Y1 - 1; yy += 2.4) {
      if (hs.some((h) => Math.abs(yy + 0.6 - h) < half + 0.8)) continue;
      p.box(c - 0.07, yy, c + 0.07, yy + 1.2, 0.04, 0.05, COLORS.mark, 0);
    }
  }
  // Esquinas, faixas de pedestre e postes só onde alguma tela chega (FILL)
  const inFill = (x: number, y: number) => x >= FILL.x0 - 6 && x <= FILL.x1 + 6 && y >= FILL.y0 - 6 && y <= FILL.y1 + 6;
  for (const cx of vs) {
    for (const cy of hs) {
      if (!inFill(cx, cy)) continue;
      const lineA = half - s / 2;
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        const x0 = cx + sx * (half - s);
        const y0 = cy + sy * (half - s);
        p.box(Math.min(x0, x0 + sx * s), Math.min(y0, y0 + sy * s), Math.max(x0, x0 + sx * s), Math.max(y0, y0 + sy * s), 0, SIDEWALK_HEIGHT, COLORS.curb, 0.02);
        const lx = cx + sx * (half - 0.2);
        const ly = cy + sy * (half - 0.2);
        p.cyl(lx, ly, 0.09, SIDEWALK_HEIGHT, 3.4, COLORS.slate, 5);
        p.box(lx - 0.3, ly - 0.15, lx + 0.3, ly + 0.15, 3.4, 3.55, "#FFE9A8", 0);
      }
      for (const sy of [-1, 1]) for (let i = 0; i < 4; i++) p.box(cx - 0.9 + i * 0.5, cy + sy * lineA - 0.5, cx - 0.9 + i * 0.5 + 0.25, cy + sy * lineA + 0.5, 0.04, 0.05, COLORS.mark, 0);
      for (const sx of [-1, 1]) for (let i = 0; i < 4; i++) p.box(cx + sx * lineA - 0.5, cy - 0.9 + i * 0.5, cx + sx * lineA + 0.5, cy - 0.9 + i * 0.5 + 0.25, 0.04, 0.05, COLORS.mark, 0);
    }
  }
  // Praça/parque: gramado, alamedas, fonte e canteiros
  const park = landmarks.find((l) => l.id === "parque")!.rect;
  p.box(park.x0, park.y0, park.x1, park.y1, 0, 0.05, "#8FCB63", 0.02);
  const pcx = (park.x0 + park.x1) / 2;
  const pcy = 16.3;
  p.box(pcx - 0.7, park.y0, pcx + 0.7, park.y1, 0.05, 0.1, COLORS.paving, 0.02);
  p.box(park.x0, pcy - 0.7, park.x1, pcy + 0.7, 0.05, 0.1, COLORS.paving, 0.02);
  p.cyl(pcx, pcy, 3.1, 0.05, 0.12, COLORS.paving, 18);
  p.cyl(pcx, pcy, 1.9, 0.12, 0.62, COLORS.stone, 14);
  p.cyl(pcx, pcy, 1.6, 0.62, 0.66, COLORS.glass, 14);
  p.cyl(pcx, pcy, 0.32, 0.66, 1.9, COLORS.stone, 8);
  p.cyl(pcx, pcy, 0.9, 1.9, 2.1, COLORS.stone, 10, 0.5);
  [["#E86A8F", -2.5, -2.5], ["#F6C84C", 2.5, -2.5], ["#E86A8F", -2.5, 2.5], ["#F6C84C", 2.5, 2.5]].forEach(([hex, dx, dy]) => p.cyl(pcx + (dx as number), pcy + (dy as number), 0.8, 0.12, 0.34, hex as string, 8));
  for (const [dx, dy] of [[-3.4, 0], [3.4, 0], [0, -3.4], [0, 3.4]] as const) {
    p.box(pcx + dx - (dy === 0 ? 0.25 : 0.7), pcy + dy - (dy === 0 ? 0.7 : 0.25), pcx + dx + (dy === 0 ? 0.25 : 0.7), pcy + dy + (dy === 0 ? 0.7 : 0.25), 0.1, 0.55, COLORS.wood);
  }
  return p.merged();
}

export function treesGeometry(): BufferGeometry {
  const p = new Parts();
  [...cityTrees, ...peripheral.flatMap((c) => c.trees)].forEach((t, i) => {
    const s = t.size;
    p.cyl(t.x, t.y, 0.13 * s, 0, 1.1 * s, "#7A4E33", 5, 0.09 * s);
    if (t.kind === "pine") {
      [[1.0, 1.1, 1.4, "#2F7A4B"], [1.9, 0.86, 1.3, "#3F8A55"], [2.7, 0.6, 1.2, "#2F7A4B"]].forEach(([y, r, h, hex]) => p.cone(t.x, t.y, (r as number) * s, (y as number) * s, ((y as number) + (h as number)) * s, hex as string, 7));
    } else {
      p.ico(t.x, t.y, 1.9 * s, 1.0 * s, "#6DB35B");
      p.ico(t.x + 0.4 * s, t.y + 0.1 * s, 2.6 * s, 0.62 * s, "#8BC866");
    }
    if (i % 5 === 0) p.box(t.x + 1.3, t.y - 0.3, t.x + 2.0, t.y + 0.3, 0, 0.35, "#E86A8F"); // canteiro
  });
  return p.merged();
}

// --- Prédios ------------------------------------------------------------------------------------

function casa(p: Parts) {
  p.box(3.9, 2.8, 9.1, 6.4, 0, 0.18, COLORS.stone);
  p.box(4.3, 3.1, 8.7, 6.2, 0.18, 3.2, COLORS.cream);
  p.roof("gable", 3.9, 2.7, 9.1, 6.7, 3.2, 5.8, COLORS.red);
  p.box(7.4, 3.5, 8.1, 4.2, 3.8, 6.4, COLORS.brick).box(7.3, 3.4, 8.2, 4.3, 6.4, 6.6, COLORS.stone);
  p.box(4.9, 6.2, 8.1, 7.5, 0, 0.3, COLORS.wood);
  p.box(5.0, 7.3, 5.25, 7.5, 0.3, 2.7, COLORS.trim).box(7.75, 7.3, 8.0, 7.5, 0.3, 2.7, COLORS.trim);
  p.roof("gable", 4.7, 6.1, 8.3, 7.7, 2.7, 3.7, COLORS.red);
  p.box(6.1, 6.2, 6.9, 6.27, 0.3, 2.4, COLORS.door);
  p.box(4.5, 6.2, 5.4, 6.27, 1.1, 2.4, COLORS.glass).box(7.6, 6.2, 8.5, 6.27, 1.1, 2.4, COLORS.glass);
  p.box(4.26, 3.8, 4.3, 4.8, 1.1, 2.4, COLORS.glass);
  p.box(3.6, 7.85, 6.0, 7.95, 0, 0.8, "#FFF6E0").box(7.0, 7.85, 9.4, 7.95, 0, 0.8, "#FFF6E0");
}

function mercado(p: Parts) {
  p.box(20.6, 3.0, 27.9, 6.2, 0, 3.4, COLORS.sage);
  p.box(20.4, 2.8, 28.1, 6.4, 3.4, 3.8, COLORS.green);
  p.box(22.4, 5.8, 26.4, 6.1, 3.8, 5.3, COLORS.sign).box(22.7, 6.1, 26.1, 6.15, 4.2, 4.9, COLORS.trim);
  p.awning(20.2, 6.2, 28.3, 7.5, 2.4, 3.1, COLORS.red, COLORS.trim, 10);
  for (const x of [20.3, 23.2, 25.6, 28.0]) p.box(x, 7.3, x + 0.25, 7.5, 0, 2.4, COLORS.slate);
  p.box(21.2, 6.2, 27.3, 6.27, 0.4, 2.3, COLORS.glass).box(23.6, 6.2, 24.8, 6.3, 0, 2.3, COLORS.door);
  p.box(21.0, 6.5, 22.2, 7.2, 0, 0.9, "#E58A2B").box(22.4, 6.5, 23.3, 7.2, 0, 0.8, "#5AA84A").box(25.0, 6.5, 26.2, 7.2, 0, 0.9, "#D24A3A").box(26.4, 6.6, 27.6, 7.2, 0, 0.7, "#E9C646");
  p.box(27.0, 3.2, 27.6, 3.8, 3.8, 4.6, COLORS.gray);
}

function shopping(p: Parts) {
  p.box(36.4, 2.0, 46.1, 6.6, 0, 5.2, COLORS.lilac);
  p.box(36.3, 1.9, 46.2, 6.7, 5.2, 5.6, COLORS.plum);
  // Entrada ampla de vidro a oeste, com marquise e pilares
  p.box(36.8, 6.6, 40.4, 7.6, 0, 4.2, "#7CC5E0", 0.02);
  p.box(36.5, 6.5, 40.7, 7.9, 4.2, 4.5, COLORS.plum);
  for (const x of [36.6, 37.8, 39.2, 40.4]) p.box(x, 7.6, x + 0.3, 7.9, 0, 4.2, COLORS.trim);
  p.box(37.6, 6.6, 39.2, 6.72, 0, 2.8, COLORS.glassDark);
  p.box(41.2, 6.6, 45.6, 6.67, 0.8, 4.2, COLORS.glass);
  p.box(37.0, 5.0, 41.0, 5.3, 5.6, 7.0, COLORS.gold).box(37.3, 5.3, 40.7, 5.36, 5.9, 6.7, COLORS.trim);
  p.cyl(44.2, 7.3, 0.08, 0, 6.2, COLORS.gray, 5).box(44.25, 7.25, 45.1, 7.3, 5.4, 6.2, COLORS.red);
  p.box(41.4, 7.0, 43.6, 7.5, 0, 0.5, "#6DB35B").box(44.6, 7.0, 46.2, 7.5, 0, 0.5, "#6DB35B");
}

function lanchonete(p: Parts) {
  p.box(8.4, 15.0, 12.8, 18.4, 0, 3.2, COLORS.orange);
  p.roof("gableY", 8.1, 14.7, 13.1, 18.7, 3.2, 4.9, COLORS.red);
  p.awning(8.2, 18.4, 13.0, 19.5, 2.4, 2.9, COLORS.red, COLORS.trim, 8);
  p.box(8.9, 18.4, 10.9, 18.47, 0.9, 2.3, COLORS.glass).box(11.2, 18.4, 12.2, 18.5, 0, 2.3, COLORS.door);
  p.cyl(13.0, 16.2, 0.12, 0, 4.6, COLORS.gray, 6).box(12.2, 15.9, 13.8, 16.5, 4.6, 5.8, "#E6532E").box(12.5, 16.5, 13.5, 16.56, 5.0, 5.5, COLORS.trim);
  p.box(9.0, 15.6, 9.6, 16.2, 4.6, 5.6, COLORS.gray);
  p.box(8.2, 19.0, 10.9, 19.9, 0, 0.1, COLORS.paving);
  for (const x of [9.0, 10.3]) {
    p.cyl(x, 19.5, 0.1, 0.1, 1.0, COLORS.slate, 5).cyl(x, 19.5, 0.45, 1.0, 1.1, COLORS.trim, 8);
    p.cyl(x, 19.5, 0.08, 1.1, 2.4, COLORS.slate, 5).cone(x, 19.5, 1.05, 2.3, 2.9, x === 9.0 ? COLORS.red : COLORS.gold, 8);
  }
}

function universidade(p: Parts) {
  p.box(36.0, 12.8, 47.0, 19.0, 0, 0.25, COLORS.stone);
  p.box(39.6, 13.6, 43.6, 18.2, 0.25, 5.2, COLORS.brick);
  p.box(36.6, 14.0, 39.6, 18.0, 0.25, 3.6, COLORS.brick2).box(43.6, 14.0, 46.6, 18.0, 0.25, 3.6, COLORS.brick2);
  p.roof("gable", 36.3, 13.8, 39.9, 18.2, 3.6, 4.8, COLORS.teal).roof("gable", 43.3, 13.8, 46.9, 18.2, 3.6, 4.8, COLORS.teal);
  p.roof("gable", 39.3, 13.4, 43.9, 18.5, 5.2, 6.8, COLORS.teal);
  p.box(40.8, 14.4, 42.4, 16.0, 6.8, 9.6, COLORS.brick2).roof("pyramid", 40.6, 14.2, 42.6, 16.2, 9.6, 11.2, COLORS.teal).box(41.0, 16.0, 42.2, 16.06, 7.6, 8.9, COLORS.trim);
  p.box(39.4, 18.2, 43.8, 19.2, 0.25, 0.4, COLORS.stone);
  for (let i = 0; i < 5; i++) p.box(39.7 + i * 0.82, 18.7, 40.1 + i * 0.82, 19.1, 0.4, 4.4, COLORS.trim);
  p.box(39.5, 18.4, 43.7, 19.2, 4.4, 4.8, COLORS.trim).roof("gableY", 39.5, 18.4, 43.7, 19.2, 4.8, 6.0, COLORS.gold);
  p.box(39.1, 19.55, 44.1, 19.9, 0, 0.2, COLORS.stone).box(39.2, 19.3, 44.0, 19.6, 0, 0.35, COLORS.stone).box(39.3, 19.1, 43.9, 19.4, 0, 0.5, COLORS.stone);
  p.box(41.0, 18.2, 42.3, 18.27, 0.5, 2.9, COLORS.door);
  for (const x of [37.2, 38.5, 44.2, 45.5]) p.box(x, 18.0, x + 0.7, 18.07, 1.0, 2.5, COLORS.glass);
  for (const y of [14.8, 16.4]) p.box(36.56, y, 36.6, y + 1.0, 1.0, 2.5, COLORS.glass);
  for (const x of [40.0, 42.4]) p.box(x, 18.2, x + 0.7, 18.27, 3.0, 4.3, COLORS.glass);
}

function academia(p: Parts) {
  p.box(3.4, 27.0, 7.4, 31.0, 0, 5.4, "#4C98B5", 0.02);
  for (const x of [3.4, 5.3, 7.1]) p.box(x, 31.0, x + 0.3, 31.3, 0, 5.4, COLORS.slate);
  p.box(3.2, 26.8, 7.6, 31.2, 5.4, 5.7, COLORS.gold);
  p.box(7.5, 27.6, 11.6, 31.0, 0, 3.6, COLORS.glass, 0.02).box(7.3, 27.4, 11.8, 31.2, 3.6, 3.85, COLORS.slate);
  for (const x of [7.5, 9.5, 11.3]) p.box(x, 31.0, x + 0.3, 31.3, 0, 3.6, COLORS.slate);
  p.box(7.2, 31.0, 8.4, 31.08, 0, 2.5, COLORS.glassDark);
  p.box(6.6, 31.0, 9.2, 31.9, 3.0, 3.2, COLORS.gold).box(6.7, 31.7, 6.95, 31.9, 0, 3.0, COLORS.slate).box(8.9, 31.7, 9.15, 31.9, 0, 3.0, COLORS.slate);
  p.box(4.4, 28.5, 6.6, 28.8, 6.0, 6.3, COLORS.slate).box(4.2, 28.3, 4.6, 29.0, 5.8, 6.5, COLORS.slate).box(6.4, 28.3, 6.8, 29.0, 5.8, 6.5, COLORS.slate);
}

function centroCultural(p: Parts) {
  p.box(20.2, 25.8, 28.3, 31.2, 0, 0.3, COLORS.stone);
  p.box(21.0, 26.2, 27.7, 30.3, 0.3, 5.4, "#E9DCC0");
  p.box(20.8, 26.0, 27.9, 30.5, 5.4, 5.7, COLORS.teal);
  p.cyl(24.3, 28.2, 2.4, 5.7, 6.5, COLORS.teal, 14, 2.1).cone(24.3, 28.2, 2.1, 6.5, 8.2, "#3F86A8", 14).cyl(24.3, 28.2, 0.12, 8.2, 8.9, COLORS.gold, 5);
  for (let i = 0; i < 6; i++) p.box(21.5 + i * 1.05, 30.4, 21.95 + i * 1.05, 30.85, 0.3, 4.8, COLORS.trim);
  p.box(21.2, 30.2, 27.6, 31.0, 4.8, 5.2, COLORS.trim).roof("gableY", 21.2, 30.2, 27.6, 31.0, 5.2, 6.6, COLORS.gold);
  p.box(20.9, 31.0, 27.9, 31.8, 0, 0.18, COLORS.stone).box(21.0, 30.9, 27.8, 31.3, 0, 0.36, COLORS.stone);
  p.box(23.7, 30.3, 24.9, 30.37, 0.36, 3.0, COLORS.door);
  p.box(21.0, 26.5, 21.04, 29.0, 1.2, 4.2, COLORS.glass);
  p.box(21.0, 30.3, 21.5, 30.34, 1.4, 4.0, "#C8472F").box(27.2, 30.3, 27.7, 30.34, 1.4, 4.0, "#C8472F");
}

function agencia(p: Parts) {
  p.box(37.5, 26.5, 45.5, 30.4, 0, 3.9, COLORS.mustard);
  p.box(37.3, 26.3, 45.7, 30.6, 3.9, 4.2, COLORS.green);
  p.box(38.0, 30.4, 41.0, 30.47, 0.4, 2.9, COLORS.glass).box(43.4, 30.4, 45.2, 30.47, 0.4, 2.9, COLORS.glass).box(41.5, 30.4, 43.0, 30.52, 0, 2.4, COLORS.door);
  p.awning(37.5, 30.4, 45.5, 31.6, 2.5, 3.15, "#E6532E", COLORS.trim, 16);
  p.box(37.7, 31.35, 37.95, 31.6, 0, 2.5, COLORS.slate).box(45.05, 31.35, 45.3, 31.6, 0, 2.5, COLORS.slate);
  p.box(39.3, 29.4, 43.7, 29.7, 4.2, 5.7, COLORS.sign);
  p.box(39.6, 29.7, 40.4, 29.76, 4.5, 5.4, COLORS.trim).box(40.7, 29.7, 41.5, 29.76, 4.5, 5.4, COLORS.orange).box(41.8, 29.7, 42.6, 29.76, 4.5, 5.4, COLORS.trim);
  p.box(44.0, 31.6, 45.2, 31.7, 0, 1.5, "#FFF6E0").box(44.05, 31.7, 45.15, 31.75, 0.6, 1.4, COLORS.green);
  p.box(37.46, 27.4, 37.5, 29.4, 0.9, 2.9, COLORS.glass);
}

function decor(p: Parts) {
  // Casa vizinha
  p.box(11.0, 3.6, 13.2, 6.4, 0, 2.8, "#BFD7E6").roof("gable", 10.8, 3.4, 13.4, 6.6, 2.8, 4.6, "#6B7A8F").box(11.8, 6.4, 12.4, 6.46, 0, 2.1, COLORS.door).box(11.1, 6.4, 11.6, 6.46, 1.0, 2.0, COLORS.glass);
  // Casas geminadas baixas (não escondem o que está atrás)
  p.box(1.4, 13.8, 6.0, 18.2, 0, 3.2, "#E8C5A8");
  p.roof("gable", 1.2, 13.6, 3.8, 18.4, 3.2, 4.9, "#8A5A44").roof("gable", 3.6, 13.6, 6.2, 18.4, 3.2, 4.9, "#6B7A8F");
  p.box(2.2, 18.2, 3.0, 18.27, 0, 2.2, COLORS.door).box(4.4, 18.2, 5.2, 18.27, 0, 2.2, COLORS.door);
  p.box(1.7, 18.2, 2.1, 18.26, 1.2, 2.4, COLORS.glass).box(3.3, 18.2, 3.9, 18.26, 1.2, 2.4, COLORS.glass).box(5.4, 18.2, 5.8, 18.26, 1.2, 2.4, COLORS.glass);
}

const FILLER_WALLS = ["#F2D2A3", "#CFE3C8", "#D9C8E0", "#E7B97F", "#BFD7E6"];
const FILLER_ROOFS = ["#C8472F", "#6B5B95", "#2F6F8F", "#B35C3E", "#5C6B7A"];

/** Casas baixas do entorno (fundo). Sem janelas detalhadas: só volume, telhado e porta. */
function fillerHouses(p: Parts) {
  for (const cell of peripheral) {
    for (const h of cell.houses) {
      const { x0, y0, x1, y1 } = h.rect;
      p.box(x0, y0, x1, y1, 0, h.height, FILLER_WALLS[h.tone]);
      if (h.roof === "gable") p.roof("gable", x0 - 0.3, y0 - 0.3, x1 + 0.3, y1 + 0.3, h.height, h.height + 1.3, FILLER_ROOFS[h.tone]);
      else p.box(x0 - 0.15, y0 - 0.15, x1 + 0.15, y1 + 0.15, h.height, h.height + 0.3, FILLER_ROOFS[h.tone]);
      const cx = (x0 + x1) / 2;
      p.box(cx - 0.35, y1, cx + 0.35, y1 + 0.06, 0, 1.9, COLORS.door);
      p.box(x0 + 0.5, y1, x0 + 1.1, y1 + 0.05, 1.0, 2.0, COLORS.glass);
    }
  }
}

export function buildingsGeometry(): BufferGeometry {
  const p = new Parts();
  casa(p);
  mercado(p);
  shopping(p);
  lanchonete(p);
  universidade(p);
  academia(p);
  centroCultural(p);
  agencia(p);
  decor(p);
  fillerHouses(p);
  return p.merged();
}
