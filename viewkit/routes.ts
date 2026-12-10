import { cityWalkDurationMs } from "./city";
import { LIFT, townWalkDurationMs } from "./town";
import { walkDurationMs, walkPath } from "./scene";
import type { WalkKind } from "./walk";

/** Duração (ms) da animação com movimento reduzido: nada desliza (na cidade o peão salta; o veículo e o elevador só aparecem). */
export const REDUCED_MOTION_MS = 450;

/**
 * Duração da animação de caminhada: cada vista tem o seu mapa; as horas vêm sempre das regras. Na cidade, a subida pelo
 * elevador (mesmo prédio) é curta e não depende da rua.
 */
export function walkDurationFor(view: string | null, from: string, to: string, kind: WalkKind = "foot"): number {
  if (view === "c") return cityWalkDurationMs(from, to);
  if (view === "a") return walkDurationMs(walkPath(from, to));
  if (kind === "lift") return LIFT.ms;
  return townWalkDurationMs(from, to);
}
