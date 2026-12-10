// Atores do mapa (camada `atores`): peões dos jogadores, veículos e pedestres. TS puro e testado: tamanhos e âncoras
// da arte, a vista de cada veículo pela direção da rua, as rotas do trânsito e das calçadas, e quantos atores podem
// animar em cada nível de qualidade. O componente que desenha fica em views/town/Actors.tsx.
import town from "../content/town.json";
import vehicleAnchors from "../src/assets/town/atores/veiculos/ancoras-veiculos.json";
import type { MapQuality } from "./frameLoop";
import { QUALITY, SPRITES, spriteBox } from "./mapStage";
import type { MapSprite } from "./mapStage";
import { PAWN_HEIGHT, VEHICLE_SIZE } from "./town";
import type { Pt } from "./town";

/** Degrau da ordem pelo pé (pixels): o `z-index` só muda quando o pé cruza um degrau, não a cada quadro. */
const Z_STEP = 4;

/** `z-index` de quem tem o pé em `y` (atores e recortes usam o mesmo degrau). */
export function footZ(y: number): number {
  return Math.floor(y / Z_STEP);
}

// --- Peões --------------------------------------------------------------------------------------------------------

/** Cor do peão pela posição na mesa (a mesma ordem das cores do HUD e do mini-mapa). */
export const PAWN_COLORS = ["terracota", "azul", "mostarda", "salvia"] as const;
export type PawnColor = (typeof PAWN_COLORS)[number];

export function pawnColorOf(index: number): PawnColor {
  return PAWN_COLORS[((index % PAWN_COLORS.length) + PAWN_COLORS.length) % PAWN_COLORS.length];
}

/** Desenho do peão: 56×72, com o pé no centro do anel (28, 64). */
const PAWN_VIEWBOX = [56, 72] as const;
export const PAWN_ANCHOR = [0.5, 64 / 72] as const;
/** Tamanho do peão no mapa (pixels da imagem): a altura é a `pawnHeight` de content/town.json. */
export const PAWN_SIZE: readonly [number, number] = [(PAWN_VIEWBOX[0] * PAWN_HEIGHT) / PAWN_VIEWBOX[1], PAWN_HEIGHT];
/** Coroa do líder e selo de ordem (pixels da imagem). */
export const CROWN_SIZE = 20;
export const ORDER_SIZE = 18;
/** Passo entre peões no mesmo lugar (pixels da imagem): a fila sai da porta para um dos lados, na mesma altura. */
export const PAWN_STEP = [17, 0] as const;

/** Estados do peão desenhados dentro do SVG (grupos `bot`, `offline` e `reconectando`). */
export type PawnState = "bot" | "offline" | "reconectando";
/** Presença no online (mesmos valores do placar): caiu, automático ou saiu. */
export type SeatPresence = "away" | "auto" | "left";

/**
 * Estado do peão: reconectando (a conexão de quem joga caiu e volta sozinha), fora (caiu ou saiu) ou bot (bot da mesa
 * ou humano no automático). `null` = jogador normal.
 */
export function pawnState(kind: "human" | "bot", presence?: SeatPresence | null, reconnecting = false): PawnState | null {
  if (reconnecting) return "reconectando";
  if (presence === "away" || presence === "left") return "offline";
  if (kind === "bot" || presence === "auto") return "bot";
  return null;
}

/**
 * O SVG do peão pronto para ir inline: sem título nem papel (o rótulo fica em quem o contém) e com os `id` dos grupos
 * trocados por `data-part`, para vários peões na mesma página sem `id` repetido. O CSS mostra o estado pelo `data-part`.
 */
export function pawnMarkup(svg: string): string {
  return svg
    .replace(/<title>[\s\S]*?<\/title>/g, "")
    .replace(/\s(role|aria-label)="[^"]*"/g, "")
    .replace(/\sid="([^"]+)"/g, ' data-part="$1"')
    .replace(/<svg\b/, '<svg aria-hidden="true" focusable="false"')
    .trim();
}

/** Líder pela pontuação ao vivo: só quando há mais de um jogador e ninguém empata no topo. */
export function leaderOf(players: readonly { readonly index: number; readonly score: number }[]): number | null {
  if (players.length < 2) return null;
  const top = Math.max(...players.map((p) => p.score));
  const leaders = players.filter((p) => p.score === top);
  return leaders.length === 1 ? leaders[0].index : null;
}

/** Posição de cada jogador na ordem de jogada (1 = primeiro), só na última semana da partida em andamento. */
export function orderBadges(view: { readonly week: number; readonly weeks: number; readonly phase: string; readonly order: readonly number[] }): ReadonlyMap<number, number> {
  if (view.phase !== "playing" || view.week < view.weeks || view.order.length < 2) return new Map();
  return new Map(view.order.map((player, i) => [player, i + 1]));
}

/** Borda transparente das caixas dos lotes (pixels): o desenho não chega até a borda da imagem. */
const LOT_MARGIN = 6;

/**
 * Um ator com o pé em (`x`, `y`) passaria atrás de algum lote? A camada de lotes fica embaixo da de atores, então quem
 * tem o pé acima do pé do lote e a caixa sobre a dele apareceria por cima do lote.
 */
export function behindLot(x: number, y: number, size: readonly [number, number], anchor: readonly [number, number], lots: readonly MapSprite[] = SPRITES): string | null {
  const left = x - anchor[0] * size[0];
  const top = y - anchor[1] * size[1];
  for (const lot of lots) {
    if (lot.layer !== "lotes" || y >= lot.y) continue;
    const b = spriteBox(lot);
    if (left < b.left + b.width - LOT_MARGIN && left + size[0] > b.left + LOT_MARGIN && top < b.top + b.height - LOT_MARGIN && top + size[1] > b.top + LOT_MARGIN) return lot.id;
  }
  return null;
}

/**
 * Peões no mesmo ponto fazem uma fila a partir dele (pela ordem da mesa: o primeiro fica na porta), para a direita;
 * se a fila da direita passaria atrás de um lote, ela vai para a esquerda.
 */
export function spreadPawns<T extends { readonly index: number }>(pawns: readonly (T & Pt)[], lots: readonly MapSprite[] = SPRITES): (T & Pt)[] {
  const groups = new Map<string, (T & Pt)[]>();
  for (const p of pawns) {
    const key = `${p.x}_${p.y}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const at = (p: Pt, side: number, i: number): Pt => ({ x: p.x + side * i * PAWN_STEP[0], y: p.y + i * PAWN_STEP[1] });
  return pawns.map((p) => {
    const group = groups.get(`${p.x}_${p.y}`)!;
    if (group.length < 2) return p;
    const sorted = [...group].sort((a, b) => a.index - b.index);
    const clear = (side: number) => sorted.every((_, i) => behindLot(at(p, side, i).x, at(p, side, i).y, PAWN_SIZE, PAWN_ANCHOR, lots) === null);
    const side = clear(1) || !clear(-1) ? 1 : -1;
    return { ...p, ...at(p, side, sorted.indexOf(p)) };
  });
}

// --- Veículos -----------------------------------------------------------------------------------------------------

export type VehicleKind = "bus" | "car" | "taxi";
/** Vistas desenhadas: `sw` (descendo, de frente) e `nw` (subindo, de costas). As outras duas são o espelho. */
export type VehicleView = "sw" | "nw";

export interface Facing {
  readonly view: VehicleView;
  /** Espelhado em torno da âncora (`scaleX(-1)`): indo para a direita. */
  readonly mirror: boolean;
}

const VEHICLE_FILE: Readonly<Record<VehicleKind, string>> = { bus: "ator-onibus", car: "ator-carro", taxi: "ator-taxi" };
/** Abaixo disto (componente do vetor unitário), a direção é ambígua e a vista anterior continua: nada pisca na troca. */
const FACING_DEAD_ZONE = 0.2;

/**
 * Vista e espelho pela direção do movimento na tela: descendo à esquerda (SW) é o desenho `sw`; descendo à direita (SE),
 * o `sw` espelhado; subindo à esquerda (NW), o `nw`; subindo à direita (NE), o `nw` espelhado. Quase na horizontal (ou na
 * vertical), a metade que não dá para decidir fica como estava.
 */
export function facingOf(dx: number, dy: number, prev?: Facing): Facing {
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return prev ?? { view: "sw", mirror: false };
  const ux = dx / len;
  const uy = dy / len;
  const view: VehicleView = prev && Math.abs(uy) < FACING_DEAD_ZONE ? prev.view : uy >= 0 ? "sw" : "nw";
  const mirror = prev && Math.abs(ux) < FACING_DEAD_ZONE ? prev.mirror : ux > 0;
  return { view, mirror };
}

export interface VehicleArt {
  /** Nome do arquivo (sem extensão), em src/assets/town/atores/veiculos. */
  readonly file: string;
  /** Tamanho no mapa (pixels da imagem). */
  readonly size: readonly [number, number];
  readonly anchor: readonly [number, number];
}

/** Arquivo, tamanho e âncora de uma vista: a largura é a pegada de content/town.json (táxi = carro); a altura segue o desenho. */
export function vehicleArt(kind: VehicleKind, view: VehicleView): VehicleArt {
  const file = `${VEHICLE_FILE[kind]}-${view}`;
  const art = (vehicleAnchors as unknown as Record<string, { tamanho: readonly [number, number]; ancora: readonly [number, number] }>)[file];
  const width = VEHICLE_SIZE[kind === "bus" ? "bus" : "car"].width;
  return { file, size: [width, (width * art.tamanho[1]) / art.tamanho[0]], anchor: art.ancora };
}

// --- Rotas ----------------------------------------------------------------------------------------------------------

export interface Route {
  readonly points: readonly Pt[];
  /** Distância acumulada até cada ponto. */
  readonly at: readonly number[];
  readonly length: number;
}

export function makeRoute(points: readonly (readonly [number, number])[] | readonly Pt[]): Route {
  const pts: Pt[] = points.map((p) => (Array.isArray(p) ? { x: p[0], y: p[1] } : (p as Pt)));
  const at = [0];
  for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  return { points: pts, at, length: at[at.length - 1] ?? 0 };
}

/** Ponto a `d` pixels do começo da rota (preso às pontas). */
export function pointAt(route: Route, d: number): Pt {
  const { points, at, length } = route;
  if (points.length === 0) return { x: 0, y: 0 };
  if (d <= 0 || length === 0) return points[0];
  if (d >= length) return points[points.length - 1];
  let lo = 0;
  let hi = at.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (at[mid] <= d) lo = mid;
    else hi = mid;
  }
  const seg = at[hi] - at[lo];
  const t = seg === 0 ? 0 : (d - at[lo]) / seg;
  return { x: points[lo].x + (points[hi].x - points[lo].x) * t, y: points[lo].y + (points[hi].y - points[lo].y) * t };
}

/** Distância à frente e atrás usada na direção: os degraus curtos do traçado não viram o veículo. */
const HEADING_REACH = 22;

/** Direção da rota em `d`, suavizada pelos trechos vizinhos (vetor unitário). */
export function headingAt(route: Route, d: number, reach = HEADING_REACH): Pt {
  const a = pointAt(route, d - reach);
  const b = pointAt(route, d + reach);
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  return len < 1e-9 ? { x: 0, y: 1 } : { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
}

/** Ponto deslocado para a direita (`side` > 0) ou a esquerda da direção, em pixels. */
function beside(p: Pt, heading: Pt, offset: number): Pt {
  return { x: p.x - heading.y * offset, y: p.y + heading.x * offset };
}

// --- Trânsito e pedestres -------------------------------------------------------------------------------------------

interface ActorsConfig {
  readonly speed: number;
  readonly pedestrianSpeed: number;
  readonly fps: number;
  readonly sidewalk: number;
  readonly traffic: readonly { readonly id: string; readonly kind: VehicleKind; readonly lane: number; readonly offset: number; readonly path: readonly (readonly [number, number])[] }[];
  readonly pedestrians: readonly { readonly id: string; readonly look: number; readonly side: number; readonly offset: number; readonly path: readonly (readonly [number, number])[] }[];
}

const ACTORS = town.stage.actors as unknown as ActorsConfig;
export const TRAFFIC_SPEED = ACTORS.speed;
export const PEDESTRIAN_SPEED = ACTORS.pedestrianSpeed;
export const PEDESTRIAN_FPS = ACTORS.fps;
/** Uma pessoa: um quadro de 24×40 da tira de 4, na escala de 0,55. */
export const PEDESTRIAN_FRAME = { size: [24 * 0.55, 40 * 0.55] as const, anchor: [0.5, 38 / 40] as const, frames: 4 } as const;
/** Pedestres no máximo, mesmo com folga no orçamento. */
export const MAX_PEDESTRIANS = 10;
/** Distância (pixels) em que o veículo aparece no começo e some no fim da rota. */
const FADE = 36;

export interface TrafficRoute {
  readonly id: string;
  readonly kind: VehicleKind;
  readonly lane: number;
  readonly offset: number;
  readonly route: Route;
}

export interface PedestrianRoute {
  readonly id: string;
  readonly look: number;
  readonly side: number;
  readonly offset: number;
  readonly route: Route;
}

export const TRAFFIC: readonly TrafficRoute[] = ACTORS.traffic.map((t) => ({ id: t.id, kind: t.kind, lane: t.lane, offset: t.offset, route: makeRoute(t.path) }));
export const PEDESTRIANS: readonly PedestrianRoute[] = ACTORS.pedestrians.map((p) => ({ id: p.id, look: p.look, side: p.side, offset: p.offset, route: makeRoute(p.path) }));

export interface TrafficPose extends Pt {
  /** Direção do movimento (vetor unitário, suavizado). */
  readonly dx: number;
  readonly dy: number;
  readonly facing: Facing;
  readonly opacity: number;
}

/** Onde o veículo de uma rota está no instante `ms`: anda a velocidade constante, some no fim e volta no começo. */
export function trafficAt(t: TrafficRoute, ms: number, prev?: Facing, speed = TRAFFIC_SPEED): TrafficPose {
  const { route } = t;
  const loop = route.length / speed;
  const phase = loop > 0 ? (((ms / 1000 / loop + t.offset) % 1) + 1) % 1 : 0;
  const d = phase * route.length;
  const heading = headingAt(route, d);
  const p = beside(pointAt(route, d), heading, t.lane);
  const opacity = Math.max(0, Math.min(1, d / FADE, (route.length - d) / FADE));
  return { x: p.x, y: p.y, dx: heading.x, dy: heading.y, facing: facingOf(heading.x, heading.y, prev), opacity };
}

/** Onde o pedestre está no instante `ms`: vai e volta pela calçada, sempre do mesmo lado da rua. */
export function pedestrianAt(p: PedestrianRoute, ms: number, speed = PEDESTRIAN_SPEED, sidewalk = ACTORS.sidewalk): Pt {
  const { route } = p;
  const span = route.length / speed;
  const phase = span > 0 ? (((ms / 1000 / (2 * span) + p.offset) % 1) + 1) % 1 : 0;
  const d = (phase < 0.5 ? phase * 2 : 2 - phase * 2) * route.length;
  return beside(pointAt(route, d), headingAt(route, d), p.side * sidewalk);
}

export interface AmbientPlan {
  /** O trânsito anda (`false`: os veículos ficam parados onde estão). */
  readonly moving: boolean;
  readonly traffic: readonly TrafficRoute[];
  readonly pedestrians: readonly PedestrianRoute[];
}

/**
 * O que o ambiente mostra: com movimento reduzido, nada anda (os veículos ficam parados e os pedestres somem); em
 * qualidade baixa, sem pedestres. Tudo cabe no orçamento de elementos animados do nível, já descontados os
 * `reserved` (peão andando, veículo da viagem).
 */
export function ambientPlan(quality: MapQuality, reducedMotion: boolean, reserved = 0): AmbientPlan {
  if (reducedMotion) return { moving: false, traffic: TRAFFIC, pedestrians: [] };
  const profile = QUALITY[quality];
  let budget = Math.max(0, profile.maxElementosAnimados - reserved);
  const traffic = TRAFFIC.slice(0, budget);
  budget -= traffic.length;
  const pedestrians = profile.pedestres ? PEDESTRIANS.slice(0, Math.min(MAX_PEDESTRIANS, budget)) : [];
  return { moving: true, traffic, pedestrians };
}
