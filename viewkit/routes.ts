import { cityWalkDurationMs } from "./city";
import { townWalkDurationMs } from "./town";
import { walkDurationMs, walkPath } from "./scene";

/** Duração da animação de caminhada: cada vista tem o seu mapa; as horas vêm sempre das regras. */
export function walkDurationFor(view: string | null, from: string, to: string): number {
  if (view === "c") return cityWalkDurationMs(from, to);
  if (view === "a") return walkDurationMs(walkPath(from, to));
  return townWalkDurationMs(from, to);
}
