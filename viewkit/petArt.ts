// Pet desenhado por cima do interior da moradia: qual animal, em que pose, onde e com que texto alternativo. TS puro,
// testado. Os números vêm de content/pet-art.json; o humor e a casa do pet vêm das regras.
import petArt from "../content/pet-art.json";
import { perkActive, petCarePlaces } from "../rules";
import type { PetId, PlayerView } from "../rules";

export type PetPose = "feliz" | "triste";

interface PetArtDef {
  readonly scale: number;
  readonly at: Readonly<Record<string, readonly [number, number]>>;
  readonly alt: Readonly<Record<PetPose, string>>;
}

const defs = petArt.pets as unknown as Readonly<Record<string, PetArtDef>>;
const scenePlaces: ReadonlySet<string> = new Set(petArt.places);

/** Onde o pet entra na cena: centro inferior do quadro em (x, y), em fração da cena, e a largura em fração da largura. */
export interface PetSpot {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

export interface PetScene {
  readonly id: PetId;
  readonly pose: PetPose;
  /** Nome da arte do pet, relativo à pasta da arte (`pets/pet-gato--feliz`). */
  readonly art: string;
  readonly spot: PetSpot;
  readonly alt: string;
}

/** Pose pelo humor que as regras já usam: feliz enquanto o perk está ativo; abaixo disso, triste. */
export function petPose(pet: Pick<PlayerView["pet"], "id" | "mood">): PetPose {
  return perkActive(pet) ? "feliz" : "triste";
}

export const petPoseArt = (id: PetId, pose: PetPose): string => `pets/pet-${id}--${pose}`;

/** Nome da arte do ícone do pet (`pets/icone-gato`). */
export const petIconArt = (id: PetId): string => `pets/icone-${id}`;

/**
 * O pet na cena deste lugar, ou `null`: só na moradia em que o jogador mora (casa ou cobertura) e que é a casa do pet,
 * e só com pet.
 */
export function petScene(placeId: string, player: PlayerView): PetScene | null {
  const id = player.pet.id;
  if (id === null || !scenePlaces.has(placeId)) return null;
  if (!petCarePlaces(player).includes(placeId)) return null;
  const def = defs[id];
  const at = def?.at[placeId];
  if (!def || !at) return null;
  const pose = petPose(player.pet);
  return { id, pose, art: petPoseArt(id, pose), spot: { x: at[0], y: at[1], scale: def.scale }, alt: def.alt[pose] };
}

/** Texto alternativo da cena com o pet no fim. */
export function sceneAlt(base: string, pet: PetScene | null): string {
  return pet ? `${base} ${pet.alt}` : base;
}

export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export type ObjectFit = "cover" | "contain" | "fill" | "none" | "scale-down";

/**
 * Retângulo em que a imagem aparece de fato dentro da caixa da tag (centralizada, como o `object-position` padrão).
 * `box` é a caixa da tag; `natural`, o tamanho do arquivo. Com `cover` o retângulo pode passar da caixa; com `contain`
 * sobra margem.
 */
export function fittedRect(box: Rect, natural: { readonly width: number; readonly height: number }, fit: ObjectFit): Rect {
  if (natural.width <= 0 || natural.height <= 0 || fit === "fill") return box;
  const sx = box.width / natural.width;
  const sy = box.height / natural.height;
  let scale: number;
  if (fit === "cover") scale = Math.max(sx, sy);
  else if (fit === "contain") scale = Math.min(sx, sy);
  else if (fit === "none") scale = 1;
  else scale = Math.min(1, sx, sy);
  const width = natural.width * scale;
  const height = natural.height * scale;
  return { left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width, height };
}

/** Quadro do pet (quadrado) a partir do retângulo da cena: centro inferior em (x, y), largura = escala × largura. */
export function petRect(scene: Rect, spot: PetSpot): Rect {
  const size = spot.scale * scene.width;
  return {
    left: scene.left + spot.x * scene.width - size / 2,
    top: scene.top + spot.y * scene.height - size,
    width: size,
    height: size,
  };
}
