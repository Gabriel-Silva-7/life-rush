// Cidade aprovada (vista padrão): arte pré-renderizada de 1672×941 px. Destinos, rotas e oclusores vivem em
// content/town.json, em pixels da imagem. TS puro (sem React), testado; o estado do jogo continua nas regras.
import town from "../content/town.json";
import { cityPathLength, cityPositionOnPath } from "./city";
import type { PathSample, Pt } from "./city";

export type { PathSample, Pt };

export type Rect4 = readonly [x0: number, y0: number, x1: number, y1: number];

export interface TownDestination {
  /** placeId das regras (content/map.json). */
  readonly id: string;
  /** Nome na cena (o apartamento simples chama-se “Apartamento”; a regra o chama de “Casa”). */
  readonly label: string;
  readonly note?: string;
  /** Área clicável e de destaque (silhueta do prédio). */
  readonly rect: Rect4;
  /** Pegada sólida do prédio: nenhuma rota entra nela. */
  readonly body: Rect4;
  /** Nó da calçada onde o boneco chega. */
  readonly door: string;
  readonly zone: number;
  /** Onde o pino de destaque fica (sobre a entrada ou o topo do prédio). */
  readonly pinAt: readonly [number, number];
}

export const IMAGE = town.image;
export const destinations: readonly TownDestination[] = town.destinations as unknown as TownDestination[];
export const nodes = town.nodes as unknown as Readonly<Record<string, readonly [number, number]>>;
export const edges = town.edges as unknown as readonly (readonly [string, string])[];
export const blockers = town.blockers as unknown as readonly Rect4[];
export const occluders = town.occluders as unknown as readonly { readonly id: string; readonly points: readonly (readonly [number, number])[] }[];
export const PAWN_HEIGHT = town.pawnHeight;
export const MIN_WALK_MS = 400;

export function destinationOf(placeId: string): TownDestination | undefined {
  return destinations.find((d) => d.id === placeId);
}

/** Nome do lugar na cena (ou nenhum). */
export function townLabelOf(placeId: string): string | undefined {
  return destinationOf(placeId)?.label;
}

/** Ponto de chegada (pés do boneco). Lugar desconhecido volta ao ponto inicial. */
export function doorPoint(placeId: string): Pt {
  const dest = destinationOf(placeId) ?? destinationOf(town.spawn)!;
  const [x, y] = nodes[dest.door];
  return { x, y };
}

/** Menor caminho porta a porta pelas calçadas e faixas (grafo de content/town.json). */
export function townPath(fromPlaceId: string, toPlaceId: string): readonly Pt[] {
  const start = (destinationOf(fromPlaceId) ?? destinationOf(town.spawn)!).door;
  const goal = (destinationOf(toPlaceId) ?? destinationOf(town.spawn)!).door;
  const neighbors = new Map<string, string[]>();
  for (const [a, b] of edges) {
    (neighbors.get(a) ?? neighbors.set(a, []).get(a)!).push(b);
    (neighbors.get(b) ?? neighbors.set(b, []).get(b)!).push(a);
  }
  const dist = new Map<string, number>([[start, 0]]);
  const prev = new Map<string, string>();
  const open = new Set([start]);
  while (open.size > 0) {
    const current = [...open].reduce((best, id) => (dist.get(id)! < dist.get(best)! ? id : best));
    open.delete(current);
    const [cx, cy] = nodes[current];
    for (const next of neighbors.get(current) ?? []) {
      const [nx, ny] = nodes[next];
      const candidate = dist.get(current)! + Math.hypot(nx - cx, ny - cy);
      if (candidate < (dist.get(next) ?? Infinity)) {
        dist.set(next, candidate);
        prev.set(next, current);
        open.add(next);
      }
    }
  }
  if (!dist.has(goal)) throw new Error(`Sem caminho de ${fromPlaceId} até ${toPlaceId}`);
  const ids = [goal];
  while (ids[0] !== start) ids.unshift(prev.get(ids[0])!);
  return ids.map((id) => ({ x: nodes[id][0], y: nodes[id][1] }));
}

export const townPathLength = cityPathLength;
export const townPositionOnPath = cityPositionOnPath;

export function townWalkDurationMs(fromPlaceId: string, toPlaceId: string): number {
  return Math.max(MIN_WALK_MS, Math.round((cityPathLength(townPath(fromPlaceId, toPlaceId)) / town.walkSpeed) * 1000));
}

// --- Enquadramento por viewport ------------------------------------------------------------------------

export interface TownLayout {
  /** Pixels de tela por pixel da imagem. */
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  /** A imagem cobre a tela inteira (como `cover`); o que passa da tela rola e acompanha o boneco. */
  readonly scrollable: boolean;
}

export function townLayout(viewWidth: number, viewHeight: number): TownLayout {
  const scale = Math.max(viewWidth / IMAGE.width, viewHeight / IMAGE.height);
  const width = IMAGE.width * scale;
  const height = IMAGE.height * scale;
  return { scale, width, height, scrollable: width > viewWidth + 1 || height > viewHeight + 1 };
}
