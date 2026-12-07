// Cidade aprovada (vista padrão): arte pré-renderizada de 1672×941 px. Destinos, rotas e oclusores vivem em
// content/town.json, em pixels da imagem. TS puro (sem React), testado; o estado do jogo continua nas regras.
import town from "../content/town.json";
import { cityPathLength, cityPositionOnPath } from "./city";
import { buildStreetGraph, shortestRoute } from "./streets";
import type { StreetGraph, Xy } from "./streets";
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
  /** Onde o nome do lugar fica no mapa (centro do texto, em pixels da imagem). Sem isto, logo abaixo do prédio. */
  readonly labelAt?: readonly [number, number];
  /** Ponta do pino no mapa, quando não é o ponto do nome (pixels da imagem). */
  readonly pinTip?: readonly [number, number];
  /** Categoria do pino do lugar no mapa. */
  readonly category: PinCategory;
}

export type PinCategory = "casa" | "trabalho" | "estudo" | "comida" | "lazer" | "saude" | "compras" | "servicos";

/** Nome da categoria, para leitor de tela. */
export const CATEGORY_LABEL: Readonly<Record<PinCategory, string>> = {
  casa: "moradia",
  trabalho: "trabalho",
  estudo: "estudo",
  comida: "comida",
  lazer: "lazer",
  saude: "saúde",
  compras: "compras",
  servicos: "serviços",
};

export const IMAGE = town.image;
export const destinations: readonly TownDestination[] = town.destinations as unknown as TownDestination[];
export const nodes = town.nodes as unknown as Readonly<Record<string, readonly [number, number]>>;
export const edges = town.edges as unknown as readonly (readonly [string, string])[];
export const blockers = town.blockers as unknown as readonly Rect4[];
export const occluders = town.occluders as unknown as readonly { readonly id: string; readonly points: readonly (readonly [number, number])[] }[];
export const PAWN_HEIGHT = town.pawnHeight;
export const VEHICLE_SIZE = town.vehicles as unknown as Readonly<Record<"bus" | "car", { readonly width: number; readonly height: number }>>;
/** Duração da subida pelo elevador entre lugares do mesmo prédio, e tamanho da cabine (pixels da imagem). */
export const LIFT = town.lift as unknown as { readonly ms: number; readonly cabin: readonly [number, number] };
export const MIN_WALK_MS = 400;

/** Distância entre a base do prédio e o centro do nome no mapa (pixels da imagem). */
const LABEL_GAP = 12;

/** Centro do nome do lugar no mapa (pixels da imagem): o ponto do conteúdo, ou logo abaixo do prédio. */
export function labelAnchor(dest: Pick<TownDestination, "rect" | "labelAt">): Pt {
  if (dest.labelAt) return { x: dest.labelAt[0], y: dest.labelAt[1] };
  return { x: (dest.rect[0] + dest.rect[2]) / 2, y: dest.rect[3] + LABEL_GAP };
}

/** Ponta do pino do lugar (pixels da imagem): o ponto próprio do conteúdo, ou o mesmo ponto do nome no mapa. */
export function pinTip(dest: Pick<TownDestination, "rect" | "labelAt" | "pinTip">): Pt {
  return dest.pinTip ? { x: dest.pinTip[0], y: dest.pinTip[1] } : labelAnchor(dest);
}

export const PIN_SIZE = town.stage.pins as unknown as { readonly phone: readonly [number, number]; readonly desktop: readonly [number, number]; readonly collide: number };
export const MINIMAP = town.stage.minimap as unknown as { readonly size: readonly [number, number]; readonly playerColors: readonly string[] };

/** Cor de cada jogador (anel do retrato no HUD, ponto no mini-mapa), pelo índice na mesa. */
export function playerColor(index: number): string {
  return MINIMAP.playerColors[index % MINIMAP.playerColors.length];
}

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

let streets: StreetGraph | undefined;
/** Grafo de ruas de content/town.json com os cruzamentos ligados (montado uma vez). */
function streetGraph(): StreetGraph {
  return (streets ??= buildStreetGraph(nodes as unknown as Readonly<Record<string, Xy>>, edges));
}

/** Menor caminho porta a porta pelas calçadas e faixas (grafo de content/town.json, com os cruzamentos ligados). */
export function townPath(fromPlaceId: string, toPlaceId: string): readonly Pt[] {
  const graph = streetGraph();
  const start = (destinationOf(fromPlaceId) ?? destinationOf(town.spawn)!).door;
  const goal = (destinationOf(toPlaceId) ?? destinationOf(town.spawn)!).door;
  const ids = shortestRoute(graph, graph.nodeOf.get(start)!, graph.nodeOf.get(goal)!);
  if (!ids) throw new Error(`Sem caminho de ${fromPlaceId} até ${toPlaceId}`);
  // As pontas são as portas exatas (o grafo as arredonda a meio pixel).
  return ids.map((id, i) => {
    const [x, y] = i === 0 ? nodes[start] : i === ids.length - 1 ? nodes[goal] : graph.points.get(id)!;
    return { x, y };
  });
}

export const townPathLength = cityPathLength;
export const townPositionOnPath = cityPositionOnPath;

/** Pontos de partida e de chegada da subida (ou descida) pela torre: o pino de cada lugar, na altura do andar dele. */
export function townLiftPath(fromPlaceId: string, toPlaceId: string): readonly [Pt, Pt] {
  const at = (id: string): Pt => {
    const [x, y] = (destinationOf(id) ?? destinationOf(town.spawn)!).pinAt;
    return { x, y };
  };
  return [at(fromPlaceId), at(toPlaceId)];
}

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
