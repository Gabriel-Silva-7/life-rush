// Cena compartilhada pelas vistas A (SVG/GSAP) e C (R3F): geometria do mapa, projeção 3/4 com
// azimute, enquadramento, caminho, volumes dos prédios e oclusão. Não guarda estado de jogo.
import map from "../content/map.json";
import { places } from "../rules";

export type Outfit = "a" | "b";
export type ViewId = "a" | "c";

/** Interface única do boneco, igual nas duas vistas. */
export interface CharacterHandle {
  setOutfit(outfit: Outfit): void;
}

export interface Pt {
  readonly x: number;
  readonly y: number;
}

export type Vec3 = readonly [x: number, y: number, h: number];

// --- Projeção ortográfica lógica ---------------------------------------------------------
// Mundo: (x, y, h) com x à direita, y para o "sul" e h para cima. A câmera olha de 35° de
// elevação e com azimute de -18° (gira para o oeste), o que revela as faces sul e oeste.
// Tela (u, v), v para baixo:
//   u = x·cosφ − y·sinφ      v = sinE·(x·sinφ + y·cosφ) − h·cosE

export const ELEVATION_DEG = 35;
export const AZIMUTH_DEG = -18;
const elevation = (ELEVATION_DEG * Math.PI) / 180;
const azimuth = (AZIMUTH_DEG * Math.PI) / 180;
export const SIN_E = Math.sin(elevation);
export const COS_E = Math.cos(elevation);
export const SIN_P = Math.sin(azimuth);
export const COS_P = Math.cos(azimuth);

export function project(x: number, y: number, h = 0): Pt {
  return { x: x * COS_P - y * SIN_P, y: SIN_E * (x * SIN_P + y * COS_P) - h * COS_E };
}

/** Ponto do chão (h = 0) que projeta em (u, v). */
export function unproject(u: number, v: number): Pt {
  const b = v / SIN_E;
  return { x: u * COS_P + b * SIN_P, y: -u * SIN_P + b * COS_P };
}

/** Quanto maior, mais perto da câmera (usado para ordenar o desenho). */
export function depthOf(x: number, y: number): number {
  return x * SIN_P + y * COS_P;
}

/** Vetor até a câmera, em (x, y, h). */
export const TO_CAMERA: Vec3 = [SIN_P * COS_E, COS_P * COS_E, SIN_E];

export function isFacingCamera(normal: Vec3): boolean {
  return normal[0] * TO_CAMERA[0] + normal[1] * TO_CAMERA[1] + normal[2] * TO_CAMERA[2] > 1e-6;
}

// --- Mapa --------------------------------------------------------------------------------

export const MAP_SIZE = map.layout.size;
/** Base da maquete: lábio de grama, terra e base de madeira (de cima para baixo). */
export const SLAB = { grass: 0.12, earth: 0.38, base: 0.6 } as const;
export const GROUND_THICKNESS = SLAB.grass + SLAB.earth + SLAB.base;
export const WALK_SPEED = 6; // unidades do mapa por segundo (só animação; não muda as horas)

interface MapNode extends Pt {
  readonly id: string;
}

export const mapNodes: readonly MapNode[] = map.layout.nodes;
export const mapEdges = map.layout.edges;

function nodeById(id: string): MapNode {
  const node = mapNodes.find((candidate) => candidate.id === id);
  if (!node) throw new Error(`Nó desconhecido em map.json: ${id}`);
  return node;
}

// --- Cores por vista ---------------------------------------------------------------------

export const palette = {
  paper: "#F7E2C4",
  terracota: "#E89B7A",
  verde: "#7BAE7F",
  verdeEscuro: "#5E8E64",
  creme: "#FBEBD0",
  madeira: "#8A5A44",
  tinta: "#5A4636",
  pele: "#F2C6A0",
} as const;

export type Role =
  | "wall" | "wall2" | "roof" | "trim" | "door" | "glass" | "accent" | "awning" | "sign" | "stone" | "chimney";

type RoleColors = Readonly<Record<Role, string>>;

/** A: tons de aquarela (lavados, levemente dessaturados). C: tons de maquete (saturados e quentes). */
const roleColors: Readonly<Record<ViewId, Readonly<Record<string, RoleColors>>>> = {
  a: {
    home: { wall: "#F4E3C9", wall2: "#EBD2B0", roof: "#D98466", trim: "#B9967C", door: "#8C6A58", glass: "#A9C7CF", accent: "#E8B38F", awning: "#E89B7A", sign: "#6FA17C", stone: "#D8CBB6", chimney: "#C49A83" },
    agencia: { wall: "#F1DDA6", wall2: "#E3C985", roof: "#8DB594", trim: "#D6A56C", door: "#8C6A58", glass: "#B3D0D6", accent: "#FBF1DC", awning: "#E89B7A", sign: "#6FA17C", stone: "#D8CBB6", chimney: "#C49A83" },
    universidade: { wall: "#E5B9A1", wall2: "#D9A48A", roof: "#7FA3B5", trim: "#F7E9D2", door: "#8A6A58", glass: "#B3D0D6", accent: "#C98F77", awning: "#E89B7A", sign: "#6FA17C", stone: "#EBD9BE", chimney: "#C49A83" },
  },
  c: {
    home: { wall: "#F2D2A3", wall2: "#E7B97F", roof: "#C8472F", trim: "#7A4A32", door: "#5E2F22", glass: "#6FB5D4", accent: "#F29B4B", awning: "#E6532E", sign: "#2F7D5C", stone: "#CDB68F", chimney: "#A5523B" },
    agencia: { wall: "#F2BE4F", wall2: "#D9A02F", roof: "#3D8C6A", trim: "#8A5A2B", door: "#4A2C20", glass: "#6FC3D8", accent: "#FFF1D0", awning: "#E6532E", sign: "#2F7D5C", stone: "#CDB68F", chimney: "#A5523B" },
    universidade: { wall: "#C9704F", wall2: "#B35C3E", roof: "#2F6F8F", trim: "#F4E1BC", door: "#3F2A23", glass: "#7CC5E0", accent: "#E5A63C", awning: "#E6532E", sign: "#2F7D5C", stone: "#E8D2A8", chimney: "#A5523B" },
  },
};

export function colorOf(view: ViewId, placeId: string, role: Role): string {
  return roleColors[view][placeId][role];
}

export const outfitColors: Readonly<Record<Outfit, string>> = { a: "#406681", b: "#855268" };
export const outfitAccent: Readonly<Record<Outfit, string>> = { a: "#F9DC9B", b: "#F9DC9B" };

// --- Volumes dos prédios (primitivas; trocáveis por glTF depois) -------------------------

export type Detail = "shingles" | "bricks" | "stripes" | "panes" | "planks";

export interface Volume {
  /** gable: cumeeira ao longo de x; gableY: ao longo de y; pyramid: ápice no centro. */
  readonly kind: "box" | "gable" | "gableY" | "pyramid";
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly h0: number;
  readonly h1: number;
  readonly role: Role;
  readonly detail?: Detail;
}

const box = (x0: number, y0: number, x1: number, y1: number, h0: number, h1: number, role: Role, detail?: Detail): Volume => ({
  kind: "box", x0, y0, x1, y1, h0, h1, role, detail,
});
const gable = (x0: number, y0: number, x1: number, y1: number, h0: number, h1: number, role: Role, detail?: Detail): Volume => ({
  kind: "gable", x0, y0, x1, y1, h0, h1, role, detail,
});
const gableY = (x0: number, y0: number, x1: number, y1: number, h0: number, h1: number, role: Role, detail?: Detail): Volume => ({
  kind: "gableY", x0, y0, x1, y1, h0, h1, role, detail,
});
const pyramid = (x0: number, y0: number, x1: number, y1: number, h0: number, h1: number, role: Role, detail?: Detail): Volume => ({
  kind: "pyramid", x0, y0, x1, y1, h0, h1, role, detail,
});

const volumesByPlace: Readonly<Record<string, readonly Volume[]>> = {
  // Casa pequena: corpo de madeira clara, telhado de duas águas, chaminé e varanda com telhadinho.
  home: [
    box(2.3, 2.2, 5.7, 4.7, 0, 0.18, "stone"),
    box(2.5, 2.4, 5.5, 4.6, 0.18, 1.9, "wall", "planks"),
    gable(2.2, 2.1, 5.8, 4.9, 1.9, 3.75, "roof", "shingles"),
    box(4.7, 2.7, 5.2, 3.2, 2.6, 4.2, "chimney", "bricks"),
    box(4.6, 2.6, 5.3, 3.3, 4.2, 4.35, "trim"),
    box(2.9, 4.6, 5.1, 5.0, 0, 0.22, "stone"),
    box(2.95, 4.9, 3.1, 5.0, 0.22, 1.5, "trim"),
    box(4.9, 4.9, 5.05, 5.0, 0.22, 1.5, "trim"),
    gable(2.8, 4.5, 5.2, 5.1, 1.5, 1.95, "roof", "shingles"),
    box(3.75, 4.6, 4.25, 4.64, 0.22, 1.4, "door"),
    box(2.7, 4.6, 3.3, 4.64, 0.9, 1.5, "glass", "panes"),
    box(4.7, 4.6, 5.3, 4.64, 0.9, 1.5, "glass", "panes"),
    box(2.46, 3.0, 2.5, 3.8, 0.9, 1.5, "glass", "panes"),
  ],
  // Agência de empregos: fachada comercial com vitrine, marquise listrada e placa de anúncios.
  agencia: [
    box(14.2, 2.2, 17.8, 4.8, 0, 2.3, "wall"),
    box(14.1, 2.1, 17.9, 4.9, 2.3, 2.55, "roof"),
    box(14.5, 4.8, 15.55, 4.85, 0.3, 1.85, "glass", "panes"),
    box(16.45, 4.8, 17.5, 4.85, 0.3, 1.85, "glass", "panes"),
    box(15.7, 4.8, 16.3, 4.9, 0.0, 1.7, "door"),
    box(14.3, 4.8, 17.7, 5.8, 1.95, 2.08, "awning"),
    box(14.3, 5.76, 17.7, 5.8, 1.62, 2.08, "awning", "stripes"),
    box(14.25, 5.6, 14.4, 5.75, 0, 1.62, "trim"),
    box(17.6, 5.6, 17.75, 5.75, 0, 1.62, "trim"),
    box(14.0, 4.8, 18.0, 6.0, 0, 0.1, "stone"),
    box(14.7, 4.55, 17.3, 4.72, 2.55, 3.5, "sign"),
    box(14.95, 4.72, 15.55, 4.77, 2.8, 3.3, "accent"),
    box(15.7, 4.72, 16.3, 4.77, 2.8, 3.3, "accent"),
    box(16.45, 4.72, 17.05, 4.77, 2.8, 3.3, "accent"),
    box(14.16, 3.0, 14.2, 4.2, 0.8, 1.8, "glass", "panes"),
  ],
  // Universidade: entrada institucional com pórtico e frontão, alas laterais e torre do relógio.
  universidade: [
    box(7.8, 8.8, 12.2, 12.4, 0, 0.2, "stone"),
    box(8.9, 9.2, 11.1, 11.9, 0.2, 2.3, "wall", "bricks"),
    box(8.0, 9.4, 8.9, 11.7, 0.2, 1.7, "wall2", "bricks"),
    box(11.1, 9.4, 12.0, 11.7, 0.2, 1.7, "wall2", "bricks"),
    box(7.9, 9.3, 9.0, 11.8, 1.7, 1.82, "roof"),
    box(11.0, 9.3, 12.1, 11.8, 1.7, 1.82, "roof"),
    gable(8.8, 9.1, 11.2, 12.0, 2.3, 2.85, "roof", "shingles"),
    box(9.6, 9.7, 10.4, 10.5, 2.3, 3.1, "wall2", "bricks"),
    box(9.75, 10.5, 10.25, 10.54, 2.5, 2.95, "trim"),
    pyramid(9.5, 9.6, 10.5, 10.6, 3.1, 3.8, "roof", "shingles"),
    box(8.6, 11.9, 11.4, 12.7, 0.2, 0.36, "stone"),
    box(9.0, 12.3, 9.22, 12.52, 0.36, 1.95, "trim"),
    box(9.6, 12.3, 9.82, 12.52, 0.36, 1.95, "trim"),
    box(10.2, 12.3, 10.42, 12.52, 0.36, 1.95, "trim"),
    box(10.8, 12.3, 11.02, 12.52, 0.36, 1.95, "trim"),
    box(8.9, 11.9, 11.1, 12.6, 1.95, 2.15, "trim"),
    gableY(8.9, 11.9, 11.1, 12.6, 2.15, 2.65, "accent"),
    box(9.75, 11.9, 10.35, 11.95, 0.36, 1.45, "door"),
    box(9.2, 11.9, 9.6, 11.94, 0.8, 1.7, "glass", "panes"),
    box(10.5, 11.9, 10.9, 11.94, 0.8, 1.7, "glass", "panes"),
    box(8.25, 11.7, 8.65, 11.74, 0.6, 1.4, "glass", "panes"),
    box(11.35, 11.7, 11.75, 11.74, 0.6, 1.4, "glass", "panes"),
    box(8.0, 10.0, 8.04, 11.0, 0.6, 1.4, "glass", "panes"),
  ],
};

export interface Tree {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly kind: "round" | "pine";
}

export const trees: readonly Tree[] = [
  { x: 1.0, y: 1.2, size: 1.1, kind: "round" }, { x: 7.8, y: 1.4, size: 0.9, kind: "pine" },
  { x: 11.7, y: 2.6, size: 1.15, kind: "round" }, { x: 19.0, y: 1.6, size: 1.1, kind: "pine" },
  { x: 1.4, y: 8.8, size: 1.2, kind: "round" }, { x: 1.1, y: 12.3, size: 1.0, kind: "pine" },
  { x: 15.9, y: 9.9, size: 1.0, kind: "round" }, { x: 18.4, y: 12.3, size: 1.2, kind: "pine" },
  { x: 18.8, y: 8.0, size: 0.9, kind: "round" }, { x: 14.7, y: 12.9, size: 0.85, kind: "pine" },
];

/** Altura total e raio da copa de uma árvore de tamanho 1. */
export const TREE = { trunkHeight: 0.8, height: 2.2, canopyRadius: 0.75 } as const;

// --- Faces (A desenha como polígonos; C monta a geometria) ------------------------------

export interface Face {
  readonly points: readonly Vec3[];
  /** Para quadriláteros: a→b é a borda de baixo e d→c a de cima (usado nos detalhes). */
  readonly quad: boolean;
  readonly normal: Vec3;
  readonly role: Role;
  readonly detail?: Detail;
}

function normalOf(points: readonly Vec3[], center: Vec3): Vec3 {
  const [p0, p1, p2] = points;
  const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uh = p1[2] - p0[2];
  const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vh = p2[2] - p0[2];
  let nx = uy * vh - uh * vy, ny = uh * vx - ux * vh, nh = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nh) || 1;
  nx /= length; ny /= length; nh /= length;
  const cx = points.reduce((sum, p) => sum + p[0], 0) / points.length - center[0];
  const cy = points.reduce((sum, p) => sum + p[1], 0) / points.length - center[1];
  const ch = points.reduce((sum, p) => sum + p[2], 0) / points.length - center[2];
  return nx * cx + ny * cy + nh * ch < 0 ? [-nx, -ny, -nh] : [nx, ny, nh];
}

export function facesOf(volume: Volume): Face[] {
  const { x0, y0, x1, y1, h0, h1, role, detail } = volume;
  const center: Vec3 = [(x0 + x1) / 2, (y0 + y1) / 2, (h0 + h1) / 2];
  const xm = center[0];
  const ym = center[1];
  const make = (points: Vec3[], withDetail: boolean): Face => ({
    points,
    quad: points.length === 4,
    normal: normalOf(points, center),
    role,
    detail: withDetail ? detail : undefined,
  });

  switch (volume.kind) {
    case "box":
      return [
        make([[x0, y1, h1], [x1, y1, h1], [x1, y0, h1], [x0, y0, h1]], false),
        make([[x0, y1, h0], [x1, y1, h0], [x1, y1, h1], [x0, y1, h1]], true),
        make([[x1, y0, h0], [x0, y0, h0], [x0, y0, h1], [x1, y0, h1]], true),
        make([[x0, y0, h0], [x0, y1, h0], [x0, y1, h1], [x0, y0, h1]], true),
        make([[x1, y1, h0], [x1, y0, h0], [x1, y0, h1], [x1, y1, h1]], true),
      ];
    case "gable":
      return [
        make([[x0, y1, h0], [x1, y1, h0], [x1, ym, h1], [x0, ym, h1]], true),
        make([[x1, y0, h0], [x0, y0, h0], [x0, ym, h1], [x1, ym, h1]], true),
        make([[x0, y1, h0], [x0, y0, h0], [x0, ym, h1]], false),
        make([[x1, y0, h0], [x1, y1, h0], [x1, ym, h1]], false),
      ];
    case "gableY":
      return [
        make([[x0, y0, h0], [x0, y1, h0], [xm, y1, h1], [xm, y0, h1]], true),
        make([[x1, y1, h0], [x1, y0, h0], [xm, y0, h1], [xm, y1, h1]], true),
        make([[x0, y1, h0], [x1, y1, h0], [xm, y1, h1]], false),
        make([[x1, y0, h0], [x0, y0, h0], [xm, y0, h1]], false),
      ];
    case "pyramid":
      return [
        make([[x0, y1, h0], [x1, y1, h0], [xm, ym, h1]], false),
        make([[x1, y0, h0], [x0, y0, h0], [xm, ym, h1]], false),
        make([[x0, y0, h0], [x0, y1, h0], [xm, ym, h1]], false),
        make([[x1, y1, h0], [x1, y0, h0], [xm, ym, h1]], false),
      ];
  }
}

/** Direção até a luz, em (x, y, h): sol quente lateral, vindo da direita (as faces oeste ficam em sombra). */
export const LIGHT: Vec3 = (() => {
  const length = Math.hypot(0.75, 0.3, 0.55);
  return [0.75 / length, 0.3 / length, 0.55 / length] as const;
})();

export function lightFactor(normal: Vec3): number {
  const dot = normal[0] * LIGHT[0] + normal[1] * LIGHT[1] + normal[2] * LIGHT[2];
  return Math.max(0, dot);
}

function channels(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function toHex([r, g, b]: readonly number[]): string {
  return `#${((Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)).toString(16).padStart(6, "0")}`;
}

export function shadeColor(hex: string, factor: number): string {
  return toHex(channels(hex).map((c) => Math.min(255, c * factor)));
}

export function mixColor(a: string, b: string, t: number): string {
  const ca = channels(a);
  const cb = channels(b);
  return toHex(ca.map((c, i) => c + (cb[i] - c) * t));
}

// --- Prédios -----------------------------------------------------------------------------

export interface BuildingModel {
  readonly placeId: string;
  /** Nome do brief (casa, trabalho, universidade); o estado só usa placeId. */
  readonly briefId: string;
  readonly label: string;
  readonly rect: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
  readonly door: Pt;
  readonly nodeId: string;
  /** Rótulo sobre o telhado ou logo abaixo da entrada (quando o telhado cobriria um prédio vizinho). */
  readonly labelAnchor: "top" | "door";
  readonly volumes: readonly Volume[];
  /** Caixa na tela (u, v): cobre o prédio inteiro, do topo ao pé da fachada. */
  readonly extent: { readonly u0: number; readonly u1: number; readonly v0: number; readonly v1: number };
}

export const buildings: readonly BuildingModel[] = map.layout.buildings.map((entry) => {
  const place = places.find((candidate) => candidate.id === entry.placeId);
  const volumes = volumesByPlace[entry.placeId];
  if (!place || !volumes) throw new Error(`Prédio sem lugar ou volumes: ${entry.placeId}`);

  const corners = volumes.flatMap((volume) => facesOf(volume).flatMap((face) => face.points));
  const projected = corners.map(([x, y, h]) => project(x, y, h));
  const door = nodeById(entry.nodeId);
  return {
    placeId: entry.placeId,
    briefId: entry.briefId,
    label: place.label,
    rect: entry.rect,
    door: { x: door.x, y: door.y },
    nodeId: entry.nodeId,
    labelAnchor: entry.placeId === "universidade" ? "door" : "top",
    volumes,
    extent: {
      u0: Math.min(...projected.map((p) => p.x)),
      u1: Math.max(...projected.map((p) => p.x)),
      v0: Math.min(...projected.map((p) => p.y)),
      v1: Math.max(...projected.map((p) => p.y)),
    },
  };
});

/** Lugares sem prédio nesta vista (os novos da cidade) usam o ponto da casa. */
function anchorPlace(placeId: string): string {
  return buildings.some((b) => b.placeId === placeId) ? placeId : "home";
}

export function doorOf(placeId: string): Pt {
  const anchor = anchorPlace(placeId);
  const building = buildings.find((candidate) => candidate.placeId === anchor);
  if (!building) throw new Error(`Lugar sem prédio na cena: ${placeId}`);
  return building.door;
}

// --- Caminho -----------------------------------------------------------------------------

/** Menor caminho porta a porta pelo grafo de nós e arestas de map.json. */
export function walkPath(fromPlaceId: string, toPlaceId: string): readonly Pt[] {
  const start = nodeById(buildings.find((b) => b.placeId === anchorPlace(fromPlaceId))?.nodeId ?? "");
  const goal = nodeById(buildings.find((b) => b.placeId === anchorPlace(toPlaceId))?.nodeId ?? "");

  const distance = new Map<string, number>([[start.id, 0]]);
  const previous = new Map<string, string>();
  const open = new Set<string>([start.id]);
  while (open.size > 0) {
    const current = [...open].reduce((best, id) => (distance.get(id)! < distance.get(best)! ? id : best));
    open.delete(current);
    for (const edge of mapEdges) {
      const neighbor = edge.from === current ? edge.to : edge.to === current ? edge.from : null;
      if (neighbor === null) continue;
      const candidate = distance.get(current)! + edge.length;
      if (candidate < (distance.get(neighbor) ?? Infinity)) {
        distance.set(neighbor, candidate);
        previous.set(neighbor, current);
        open.add(neighbor);
      }
    }
  }
  if (!distance.has(goal.id)) throw new Error(`Sem caminho de ${fromPlaceId} até ${toPlaceId}`);

  const ids = [goal.id];
  while (ids[0] !== start.id) ids.unshift(previous.get(ids[0])!);
  return ids.map((id) => {
    const node = nodeById(id);
    return { x: node.x, y: node.y };
  });
}

export function pathLength(path: readonly Pt[]): number {
  return path.slice(1).reduce((total, point, index) => total + Math.hypot(point.x - path[index].x, point.y - path[index].y), 0);
}

export interface PathSample extends Pt {
  /** Direção do movimento no ponto (vetor unitário); (0, 1) quando parado. */
  readonly dx: number;
  readonly dy: number;
}

export function positionOnPath(path: readonly Pt[], t: number): PathSample {
  const target = Math.min(1, Math.max(0, t)) * pathLength(path);
  let travelled = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const segment = Math.hypot(b.x - a.x, b.y - a.y);
    if (target <= travelled + segment || i === path.length - 1) {
      const local = segment === 0 ? 0 : Math.min(1, (target - travelled) / segment);
      return {
        x: a.x + (b.x - a.x) * local,
        y: a.y + (b.y - a.y) * local,
        dx: segment === 0 ? 0 : (b.x - a.x) / segment,
        dy: segment === 0 ? 1 : (b.y - a.y) / segment,
      };
    }
    travelled += segment;
  }
  const only = path[0];
  return { x: only.x, y: only.y, dx: 0, dy: 1 };
}

export function walkDurationMs(path: readonly Pt[]): number {
  return Math.round((pathLength(path) / WALK_SPEED) * 1000);
}

// --- Oclusão -----------------------------------------------------------------------------

export interface Occluder {
  readonly id: string;
  /** Retângulo no chão (prédio) ou círculo (árvore). */
  readonly rect?: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
  readonly circle?: { readonly x: number; readonly y: number; readonly r: number };
}

export const occluders: readonly Occluder[] = [
  ...buildings.map((b) => ({
    id: `b-${b.placeId}`,
    rect: { x0: b.rect.x0 - 0.2, y0: b.rect.y0 - 0.2, x1: b.rect.x1 + 0.2, y1: b.rect.y1 + 0.2 },
  })),
  ...trees.map((t, index) => ({ id: `t-${index}`, circle: { x: t.x, y: t.y, r: TREE.canopyRadius * t.size * 0.8 } })),
];

/** O ponto do chão `p` fica atrás do objeto, vendo da câmera? (raio de p até a câmera atravessa o objeto) */
export function isBehind(p: Pt, occluder: Occluder): boolean {
  const dx = SIN_P;
  const dy = COS_P;
  if (occluder.circle) {
    const { x, y, r } = occluder.circle;
    const t = (x - p.x) * dx + (y - p.y) * dy;
    if (t <= 0) return false;
    return Math.hypot(p.x + dx * t - x, p.y + dy * t - y) < r;
  }
  const { x0, y0, x1, y1 } = occluder.rect!;
  let tMin = 0;
  let tMax = Infinity;
  for (const [origin, dir, lo, hi] of [[p.x, dx, x0, x1], [p.y, dy, y0, y1]] as const) {
    if (Math.abs(dir) < 1e-9) {
      if (origin < lo || origin > hi) return false;
      continue;
    }
    const t1 = (lo - origin) / dir;
    const t2 = (hi - origin) / dir;
    tMin = Math.max(tMin, Math.min(t1, t2));
    tMax = Math.min(tMax, Math.max(t1, t2));
  }
  return tMax > tMin && tMax > 0;
}

// --- Enquadramento -----------------------------------------------------------------------

/** Reserva em pixels para os rótulos (~26 px): acima dos telhados e abaixo da entrada da universidade. */
export const LABEL_RESERVE_PX = { top: 34, bottom: 34 } as const;

function computeBounds() {
  const { width, height } = MAP_SIZE;
  const points: Pt[] = [];
  for (const [x, y] of [[0, 0], [width, 0], [width, height], [0, height]] as const) {
    points.push(project(x, y, 0), project(x, y, -GROUND_THICKNESS));
  }
  for (const building of buildings) {
    points.push({ x: building.extent.u0, y: building.extent.v0 }, { x: building.extent.u1, y: building.extent.v1 });
  }
  for (const tree of trees) {
    points.push(project(tree.x, tree.y, TREE.height * tree.size));
  }
  return {
    u0: Math.min(...points.map((p) => p.x)),
    u1: Math.max(...points.map((p) => p.x)),
    v0: Math.min(...points.map((p) => p.y)),
    v1: Math.max(...points.map((p) => p.y)) + 0.1,
  };
}

export const BOUNDS = computeBounds();

export interface Frame {
  readonly width: number;
  readonly height: number;
  /** Pixels por unidade do mapa (na horizontal). */
  readonly scale: number;
  /** Região visível em (u, v); usada como viewBox da vista A e no alvo da câmera da vista C. */
  readonly view: { readonly u: number; readonly v: number; readonly w: number; readonly h: number };
  toPx(point: Pt): Pt;
}

export function computeFrame(width: number, height: number): Frame {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const boxW = BOUNDS.u1 - BOUNDS.u0;
  const boxH = BOUNDS.v1 - BOUNDS.v0;
  // Margem lateral de ~16 px no celular (12 px no desktop) e reserva de rótulos, iguais nas duas vistas.
  const pad = w < 640 ? 16 : 12;
  const { top, bottom } = LABEL_RESERVE_PX;
  const scale = Math.min((w - 2 * pad) / boxW, (h - top - bottom) / boxH);
  const viewW = w / scale;
  // Em retrato o bairro sobe: a sobra vertical fica embaixo, perto do painel de ação.
  const anchor = w / h < 0.8 ? 0.4 : 0.5;
  const free = h - top - bottom - boxH * scale;
  const view = {
    u: BOUNDS.u0 - (viewW - boxW) / 2,
    v: BOUNDS.v0 - (top + free * anchor) / scale,
    w: viewW,
    h: h / scale,
  };
  return {
    width: w,
    height: h,
    scale,
    view,
    toPx: (point) => ({ x: (point.x - view.u) * scale, y: (point.y - view.v) * scale }),
  };
}

// --- Visibilidade do corpo -----------------------------------------------------------------

/** Altura da superfície superior do volume em (x, y), ou null fora da pegada. */
function topAt(v: Volume, x: number, y: number): number | null {
  if (x < v.x0 || x > v.x1 || y < v.y0 || y > v.y1) return null;
  const rise = v.h1 - v.h0;
  const ridgeY = 1 - Math.abs(y - (v.y0 + v.y1) / 2) / ((v.y1 - v.y0) / 2);
  const ridgeX = 1 - Math.abs(x - (v.x0 + v.x1) / 2) / ((v.x1 - v.x0) / 2);
  switch (v.kind) {
    case "box":
      return v.h1;
    case "gable":
      return v.h0 + rise * ridgeY;
    case "gableY":
      return v.h0 + rise * ridgeX;
    case "pyramid":
      return v.h0 + rise * Math.min(ridgeX, ridgeY);
  }
}

/** Um ponto do corpo (no chão em `p`, à altura `h`) fica atrás de algum volume de prédio? Marcha o raio até a câmera. */
export function isBodyPointHidden(p: Pt, h: number): boolean {
  for (let t = 0.05; t < 30; t += 0.05) {
    const x = p.x + TO_CAMERA[0] * t;
    const y = p.y + TO_CAMERA[1] * t;
    const height = h + TO_CAMERA[2] * t;
    for (const b of buildings) {
      for (const v of b.volumes) {
        if (v.h1 - v.h0 <= 0.2) continue;
        const top = topAt(v, x, y);
        if (top !== null && height >= v.h0 && height <= top) return true;
      }
    }
  }
  return false;
}
