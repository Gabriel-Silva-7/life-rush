// Contrato das camadas do mapa (content/town.json → `stage`): ordem, quem recebe toque, ordenação por y e o que cada
// nível de qualidade anima. TS puro; o componente que monta as camadas fica em views/town/MapStage.tsx.
import town from "../content/town.json";
import type { MapQuality } from "./frameLoop";

export type LayerId = "base" | "lotes" | "props" | "ambiente" | "atores" | "estados" | "luz" | "pins";

export interface MapLayer {
  readonly id: LayerId;
  readonly z: number;
  readonly kind: "image" | "sprites" | "effects" | "overlay" | "dom";
  readonly pointerEvents: "none" | "auto";
  readonly order?: "y";
  readonly motion?: "reducible";
  readonly occlusion?: "cutouts";
  readonly anchoredTo?: "place";
  readonly blend?: "multiply";
}

/** Um desenho posicionado no mapa: (`x`, `y`) é o pé; `anchor` diz onde o pé fica dentro da imagem (0..1). */
export interface MapSprite {
  readonly id: string;
  readonly layer: "lotes" | "props" | "atores" | "estados";
  readonly file: string;
  readonly x: number;
  readonly y: number;
  readonly anchor: readonly [number, number];
  /** Tamanho no mapa (pixels da imagem base). */
  readonly size: readonly [number, number];
  /** Lugar a que o desenho pertence: o lote que é o prédio do lugar, ou o selo da camada `estados`. */
  readonly placeId?: string;
  /** Situação da cidade em que o desenho aparece (sem isto, sempre). */
  readonly when?: SpriteCondition;
}

/** Situações da cidade que ligam desenhos: `festa` é a semana de festa (rifa, quermesse). */
export type SpriteCondition = "festa";

export interface QualityProfile {
  readonly pedestres: boolean;
  readonly ondas: boolean;
  readonly nuvens: boolean;
  readonly maxElementosAnimados: number;
}

const stage = town.stage as unknown as {
  readonly layers: readonly MapLayer[];
  readonly camera: { readonly maxScale: number; readonly focusMs: number };
  readonly quality: Readonly<Record<MapQuality, QualityProfile>>;
  readonly cutouts: { readonly enabled: boolean; readonly polygons: readonly { readonly id: string; readonly points: readonly (readonly [number, number])[] }[] };
  readonly sprites: readonly MapSprite[];
};

export const MAP_SIZE = { width: town.image.width, height: town.image.height } as const;
export const MAP_LAYERS: readonly MapLayer[] = [...stage.layers].sort((a, b) => a.z - b.z);
export const CAMERA = stage.camera;
export const QUALITY = stage.quality;
export const CUTOUTS = stage.cutouts;
export const SPRITES = stage.sprites;

export function layerOf(id: LayerId): MapLayer {
  const layer = MAP_LAYERS.find((l) => l.id === id);
  if (!layer) throw new Error(`Camada desconhecida: ${id}`);
  return layer;
}

/** Ordem de desenho: quem tem o pé mais acima fica atrás; empate, pela ordem de entrada (estável). */
export function sortByFoot<T extends { readonly y: number }>(items: readonly T[]): T[] {
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => a.item.y - b.item.y || a.i - b.i)
    .map(({ item }) => item);
}

/** Canto superior esquerdo e tamanho de um desenho no mapa, a partir do pé e da âncora. */
export function spriteBox(s: Pick<MapSprite, "x" | "y" | "anchor" | "size">): { left: number; top: number; width: number; height: number } {
  const [w, h] = s.size;
  return { left: s.x - s.anchor[0] * w, top: s.y - s.anchor[1] * h, width: w, height: h };
}

/** Desenhos que valem agora: os sem condição e os da situação ligada. */
export function visibleSprites(active: ReadonlySet<SpriteCondition>, sprites: readonly MapSprite[] = SPRITES): MapSprite[] {
  return sprites.filter((s) => s.when === undefined || active.has(s.when));
}

export function spritesOf(layer: MapSprite["layer"], sprites: readonly MapSprite[] = SPRITES): MapSprite[] {
  const own = sprites.filter((s) => s.layer === layer);
  return layerOf(layer).order === "y" ? sortByFoot(own) : own;
}

export type AmbientEffect = "pedestres" | "ondas" | "nuvens";

/** Efeitos de ambiente que podem rodar: nenhum com movimento reduzido; senão, os ligados no nível de qualidade. */
export function ambientEffects(quality: MapQuality, reducedMotion: boolean): AmbientEffect[] {
  if (reducedMotion) return [];
  const profile = QUALITY[quality];
  return (["pedestres", "ondas", "nuvens"] as const).filter((k) => profile[k]);
}
