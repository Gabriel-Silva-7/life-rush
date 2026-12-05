// Bairro de exemplo da vista C (demo 3D): projeção, grafo de calçadas, caminhos e câmeras
// (panorâmica e próxima). TS puro, sem three: os testes cobrem rota e enquadramento.
import city from "../content/city.json";

export interface Pt {
  readonly x: number;
  readonly y: number;
}

export interface Rect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface Landmark {
  readonly id: string;
  /** Lugar das regras (home, agencia, universidade) ou null para marco só visual. */
  readonly placeId: string | null;
  readonly label: string;
  readonly rect: Rect;
  readonly height: number;
  readonly door: Pt;
  /** Ponto (com altura) logo acima do qual fica o rótulo: sobre o telhado do próprio marco. */
  readonly labelAt: { readonly x: number; readonly y: number; readonly h: number };
  /** Fileira da frente: o rótulo fica abaixo da porta (nada à frente para confundir). */
  readonly labelBelow?: boolean;
}

export const CITY_SIZE = city.size;
export const landmarks: readonly Landmark[] = city.landmarks;
export const decor: readonly { readonly id: string; readonly rect: Rect; readonly height: number }[] = city.decor;
export const cityTrees = city.trees as readonly { x: number; y: number; size: number; kind: "round" | "pine" }[];
export const roads = city.roads;
/** Solo contínuo da cena (fundo), bem maior que o bairro jogável de CITY_SIZE. */
export const world = city.world;
/** Eixos de todas as ruas (as do bairro jogável mais as de fundo), em ordem crescente. */
export const allHorizontalRoads: readonly number[] = [...roads.horizontal, ...city.extension.horizontal].sort((a, b) => a - b);
export const allVerticalRoads: readonly number[] = [...roads.vertical, ...city.extension.vertical].sort((a, b) => a - b);
export const SIDEWALK_HEIGHT = 0.14;
export const CITY_WALK_SPEED = 14; // unidades por segundo (só animação; as horas vêm das regras)

// --- Projeção ortográfica (elevação e azimute em content/city.json) ----------------------------------
// Duas projeções: paisagem (ruas quase horizontais) e retrato (diagonal mais vertical, para o quadro
// jogável preencher o palco). Cena, rótulos, alvos e oclusão usam sempre a mesma `Projection`.

export interface Projection {
  readonly sinE: number;
  readonly cosE: number;
  readonly sinP: number;
  readonly cosP: number;
}

export function makeProjection(elevationDeg: number, azimuthDeg: number): Projection {
  const e = (elevationDeg * Math.PI) / 180;
  const a = (azimuthDeg * Math.PI) / 180;
  return { sinE: Math.sin(e), cosE: Math.cos(e), sinP: Math.sin(a), cosP: Math.cos(a) };
}

export const LANDSCAPE = makeProjection(city.elevationDeg, city.azimuthDeg);
export const PORTRAIT = makeProjection(city.portrait.elevationDeg, city.portrait.azimuthDeg);

/** Palco mais alto que largo usa a projeção de retrato. */
export function projectionFor(width: number, height: number): Projection {
  return width < height ? PORTRAIT : LANDSCAPE;
}

export function project(x: number, y: number, h = 0, p: Projection = LANDSCAPE): Pt {
  return { x: x * p.cosP - y * p.sinP, y: p.sinE * (x * p.sinP + y * p.cosP) - h * p.cosE };
}

export function unproject(u: number, v: number, p: Projection = LANDSCAPE): Pt {
  const b = v / p.sinE;
  return { x: u * p.cosP + b * p.sinP, y: -u * p.sinP + b * p.cosP };
}

// --- Calçadas e rota -----------------------------------------------------------------------

const half = roads.width / 2 - roads.sidewalk / 2; // distância do eixo da rua ao eixo da calçada
export const sidewalkRows = roads.horizontal.flatMap((c) => [c - half, c + half]);
export const sidewalkCols = roads.vertical.flatMap((c) => [c - half, c + half]);

interface Graph {
  readonly nodes: ReadonlyMap<string, Pt>;
  readonly edges: readonly (readonly [string, string])[];
}

const key = (x: number, y: number) => `${x},${y}`;

function buildGraph(): Graph {
  const nodes = new Map<string, Pt>();
  const edges: [string, string][] = [];
  const add = (x: number, y: number) => {
    nodes.set(key(x, y), { x, y });
    return key(x, y);
  };
  for (const y of sidewalkRows) {
    const xs = new Set<number>(sidewalkCols);
    for (const l of landmarks) if (l.door.y === y) xs.add(l.door.x);
    const sorted = [...xs].sort((a, b) => a - b);
    sorted.forEach((x, i) => {
      const id = add(x, y);
      if (i > 0) edges.push([key(sorted[i - 1], y), id]);
    });
  }
  for (const x of sidewalkCols) {
    sidewalkRows.forEach((y, i) => {
      add(x, y);
      if (i > 0) edges.push([key(x, sidewalkRows[i - 1]), key(x, y)]);
    });
  }
  return { nodes, edges };
}

const graph = buildGraph();

export function doorOf(placeId: string): Pt {
  // Lugares que esta vista não tem (os da cidade aprovada) usam o ponto da casa.
  const landmark = landmarks.find((l) => l.placeId === placeId) ?? landmarks.find((l) => l.placeId === "home");
  if (!landmark) throw new Error(`Lugar sem marco no bairro: ${placeId}`);
  return landmark.door;
}

/** Menor caminho porta a porta, só por calçadas e faixas de pedestre. */
export function cityPath(fromPlaceId: string, toPlaceId: string): readonly Pt[] {
  const start = doorOf(fromPlaceId);
  const goal = doorOf(toPlaceId);
  const startKey = key(start.x, start.y);
  const goalKey = key(goal.x, goal.y);
  const neighbors = new Map<string, string[]>();
  for (const [a, b] of graph.edges) {
    (neighbors.get(a) ?? neighbors.set(a, []).get(a)!).push(b);
    (neighbors.get(b) ?? neighbors.set(b, []).get(b)!).push(a);
  }
  const distance = new Map<string, number>([[startKey, 0]]);
  const previous = new Map<string, string>();
  const open = new Set([startKey]);
  while (open.size > 0) {
    const current = [...open].reduce((best, id) => (distance.get(id)! < distance.get(best)! ? id : best));
    open.delete(current);
    const here = graph.nodes.get(current)!;
    for (const next of neighbors.get(current) ?? []) {
      const there = graph.nodes.get(next)!;
      const candidate = distance.get(current)! + Math.hypot(there.x - here.x, there.y - here.y);
      if (candidate < (distance.get(next) ?? Infinity)) {
        distance.set(next, candidate);
        previous.set(next, current);
        open.add(next);
      }
    }
  }
  if (!distance.has(goalKey)) throw new Error(`Sem caminho de ${fromPlaceId} até ${toPlaceId}`);
  const ids = [goalKey];
  while (ids[0] !== startKey) ids.unshift(previous.get(ids[0])!);
  return ids.map((id) => graph.nodes.get(id)!);
}

export function cityPathLength(path: readonly Pt[]): number {
  return path.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - path[i].x, p.y - path[i].y), 0);
}

export function cityWalkDurationMs(fromPlaceId: string, toPlaceId: string): number {
  return Math.round((cityPathLength(cityPath(fromPlaceId, toPlaceId)) / CITY_WALK_SPEED) * 1000);
}

export interface PathSample extends Pt {
  readonly dx: number;
  readonly dy: number;
}

export function cityPositionOnPath(path: readonly Pt[], t: number): PathSample {
  const target = Math.min(1, Math.max(0, t)) * cityPathLength(path);
  let travelled = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (target <= travelled + seg || i === path.length - 1) {
      const local = seg === 0 ? 0 : Math.min(1, (target - travelled) / seg);
      return { x: a.x + (b.x - a.x) * local, y: a.y + (b.y - a.y) * local, dx: seg === 0 ? 0 : (b.x - a.x) / seg, dy: seg === 0 ? 1 : (b.y - a.y) / seg };
    }
    travelled += seg;
  }
  return { x: path[0].x, y: path[0].y, dx: 0, dy: 1 };
}

// --- Quadro único: câmera fixa, a mesma projeção para cena, rótulos e alvos ------------------------

export interface CityCamera {
  /** Pixels por unidade do mapa. */
  readonly scale: number;
  /** Centro da câmera em (u, v). */
  readonly u: number;
  readonly v: number;
  /** Projeção em uso neste viewport. */
  readonly projection: Projection;
}

/** Reserva em pixels para os rótulos: acima dos telhados e abaixo das entradas. */
export const LABEL_RESERVE = { top: 30, bottom: 34 } as const;
const BODY_HEIGHT = 2.6;

export const playablePlaceIds: readonly string[] = landmarks.flatMap((l) => (l.placeId ? [l.placeId] : []));

/** Pontos (em u, v) que o quadro precisa mostrar: os três destinos jogáveis, as entradas e todas as rotas entre eles. */
export function playableRegion(p: Projection = LANDSCAPE): Pt[] {
  const pts: Pt[] = [];
  for (const l of landmarks) {
    if (!l.placeId) continue;
    for (const [x, y] of [[l.rect.x0, l.rect.y0], [l.rect.x1, l.rect.y0], [l.rect.x1, l.rect.y1], [l.rect.x0, l.rect.y1]] as const) {
      pts.push(project(x, y, 0, p), project(x, y, l.height, p));
    }
  }
  for (const from of playablePlaceIds) {
    for (const to of playablePlaceIds) {
      if (from === to) continue;
      for (const q of cityPath(from, to)) pts.push(project(q.x, q.y, 0, p), project(q.x, q.y, BODY_HEIGHT, p));
    }
  }
  return pts;
}

export function regionOf(p: Projection = LANDSCAPE) {
  const pts = playableRegion(p);
  return { u0: Math.min(...pts.map((q) => q.x)), u1: Math.max(...pts.map((q) => q.x)), v0: Math.min(...pts.map((q) => q.y)), v1: Math.max(...pts.map((q) => q.y)) };
}

/** Margens seguras (px) cobertas pelo HUD e pelo painel, que flutuam sobre o 3D. Fixas por classe de tela. */
export function safeInsets(width: number): { top: number; bottom: number } {
  return { top: 64, bottom: width < 640 ? 140 : 84 };
}

/**
 * Câmera fixa de um viewport: a maior escala que ainda mostra inteiros os destinos jogáveis, as entradas e as rotas
 * na área livre do HUD e do painel (mais a reserva dos rótulos). O resto do bairro sangra por trás dos controles e pelas
 * bordas. Não depende do boneco.
 */
export function frameCamera(width: number, height: number): CityCamera {
  const projection = projectionFor(width, height);
  const region = regionOf(projection);
  const boxW = region.u1 - region.u0;
  const boxH = region.v1 - region.v0;
  const pad = width < 640 ? 10 : 14;
  const safe = safeInsets(width);
  const topEdge = safe.top + LABEL_RESERVE.top;
  const availH = height - topEdge - safe.bottom - LABEL_RESERVE.bottom;
  const scale = Math.min((width - 2 * pad) / boxW, availH / boxH);
  const free = availH - boxH * scale;
  const viewTop = region.v0 - (topEdge + free / 2) / scale;
  return { scale, u: (region.u0 + region.u1) / 2, v: viewTop + height / (2 * scale), projection };
}

/** Retângulo do chão (h = 0) coberto pelo viewport nesta câmera: o solo precisa cobri-lo. */
export function visibleGroundBounds(width: number, height: number): Rect {
  const cam = frameCamera(width, height);
  const corners = [[0, 0], [width, 0], [width, height], [0, height]].map(([px, py]) =>
    unproject(cam.u + (px - width / 2) / cam.scale, cam.v + (py - height / 2) / cam.scale, cam.projection),
  );
  return { x0: Math.min(...corners.map((c) => c.x)), y0: Math.min(...corners.map((c) => c.y)), x1: Math.max(...corners.map((c) => c.x)), y1: Math.max(...corners.map((c) => c.y)) };
}

export function toPx(camera: CityCamera, width: number, height: number, p: Pt): Pt {
  return { x: (p.x - camera.u) * camera.scale + width / 2, y: (p.y - camera.v) * camera.scale + height / 2 };
}

/** Caixa na tela (u, v) que cobre o marco inteiro, do chão ao topo. */
export function landmarkExtent(l: Landmark, proj: Projection = LANDSCAPE) {
  const pts = [[l.rect.x0, l.rect.y0], [l.rect.x1, l.rect.y0], [l.rect.x1, l.rect.y1], [l.rect.x0, l.rect.y1]].flatMap(([x, y]) => [project(x, y, 0, proj), project(x, y, l.height, proj)]);
  return { u0: Math.min(...pts.map((p) => p.x)), u1: Math.max(...pts.map((p) => p.x)), v0: Math.min(...pts.map((p) => p.y)), v1: Math.max(...pts.map((p) => p.y)) };
}

// --- Oclusão -------------------------------------------------------------------------------------

/**
 * O corpo do boneco (a ~1 u do chão em `p`) fica atrás de prédio ou árvore, visto da câmera?
 * O raio até a câmera sobe 35° por unidade andada; só conta se ainda estiver abaixo do topo do objeto.
 */
export function isOccluded(p: Pt, proj: Projection = LANDSCAPE): boolean {
  const { sinE, cosE, sinP, cosP } = proj;
  const dx = sinP * cosE;
  const dy = cosP * cosE;
  const body = 1;
  const grow = 0.3;
  // Altura média do volume (o topo do telhado/torre só tapa uma faixa estreita).
  const blockers = [...landmarks.map((l) => ({ rect: l.rect, height: l.height * 0.75 })), ...decor];
  for (const { rect, height } of blockers) {
    let tMin = 0;
    let tMax = Infinity;
    for (const [o, d, lo, hi] of [[p.x, dx, rect.x0 - grow, rect.x1 + grow], [p.y, dy, rect.y0 - grow, rect.y1 + grow]] as const) {
      if (Math.abs(d) < 1e-9) {
        if (o < lo || o > hi) tMax = -1;
        continue;
      }
      const t1 = (lo - o) / d;
      const t2 = (hi - o) / d;
      tMin = Math.max(tMin, Math.min(t1, t2));
      tMax = Math.min(tMax, Math.max(t1, t2));
    }
    if (tMax > tMin && tMax > 0 && body + sinE * tMin < height) return true;
  }
  return cityTrees.some((t) => {
    const along = (t.x - p.x) * dx + (t.y - p.y) * dy;
    if (along <= 0) return false;
    const lateral = Math.hypot(p.x + dx * along - t.x, p.y + dy * along - t.y);
    return lateral < t.size * 0.8 && body + sinE * (along / cosE) < t.size * 2.8;
  });
}

// --- Entorno periférico (fundo, sem destinos) ------------------------------------------------------------

export interface FillerHouse {
  readonly rect: Rect;
  readonly height: number;
  readonly roof: "gable" | "flat";
  readonly tone: number;
}

export interface FillerCell {
  readonly rect: Rect;
  readonly houses: readonly FillerHouse[];
  readonly trees: readonly { x: number; y: number; size: number; kind: "round" | "pine" }[];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Quarteirões de fundo ao redor do bairro: poucas casas baixas e árvores, determinísticos. Não criam destinos
 * e ficam fora da área jogável (CITY_SIZE), das ruas e das calçadas.
 */
/** Faixa do fundo que recebe casas e árvores (o solo e as ruas vão até `world`). */
export const FILL: Rect = { x0: -26, y0: -46, x1: 78, y1: 80 };

function buildPeripheral(): FillerCell[] {
  const half = roads.width / 2;
  const cells: FillerCell[] = [];
  for (let i = 0; i + 1 < allVerticalRoads.length; i++) {
    for (let j = 0; j + 1 < allHorizontalRoads.length; j++) {
      const rect: Rect = { x0: allVerticalRoads[i] + half, x1: allVerticalRoads[i + 1] - half, y0: allHorizontalRoads[j] + half, y1: allHorizontalRoads[j + 1] - half };
      const insideMap = rect.x0 >= 0 && rect.x1 <= CITY_SIZE.width && rect.y0 >= 0 && rect.y1 <= CITY_SIZE.height;
      if (insideMap) continue;
      const cx = (rect.x0 + rect.x1) / 2;
      const cy = (rect.y0 + rect.y1) / 2;
      if (cx < FILL.x0 || cx > FILL.x1 || cy < FILL.y0 || cy > FILL.y1) continue; // fora do que qualquer tela mostra
      const rand = mulberry32(i * 131 + j * 977 + 17);
      const houses: FillerHouse[] = [];
      const park = rand() < 0.22;
      if (!park) {
        const slots = rect.x1 - rect.x0 >= 11 ? 2 : 1;
        const slotW = (rect.x1 - rect.x0 - 2.4) / slots;
        for (let k = 0; k < slots; k++) {
          const w = Math.min(slotW - 0.8, 3.4 + rand() * 1.8);
          const dpt = 3 + rand() * 1.4;
          const x0 = rect.x0 + 1.2 + k * slotW + (slotW - w) / 2;
          const y1 = rect.y1 - 1.4;
          houses.push({ rect: { x0, x1: x0 + w, y0: y1 - dpt, y1 }, height: 2.6 + rand() * 1.4, roof: rand() < 0.7 ? "gable" : "flat", tone: Math.floor(rand() * 5) });
        }
      }
      const trees: { x: number; y: number; size: number; kind: "round" | "pine" }[] = [];
      const want = park ? 6 : 3;
      for (let tries = 0; tries < 40 && trees.length < want; tries++) {
        const x = rect.x0 + 1 + rand() * (rect.x1 - rect.x0 - 2);
        const y = rect.y0 + 1 + rand() * (rect.y1 - rect.y0 - 2);
        if (houses.some((h) => x > h.rect.x0 - 1 && x < h.rect.x1 + 1 && y > h.rect.y0 - 1 && y < h.rect.y1 + 1)) continue;
        trees.push({ x, y, size: 0.8 + rand() * 0.5, kind: rand() < 0.5 ? "pine" : "round" });
      }
      cells.push({ rect, houses, trees });
    }
  }
  return cells;
}

export const peripheral: readonly FillerCell[] = buildPeripheral();
