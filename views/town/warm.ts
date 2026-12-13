import { visibleSprites } from "../../viewkit/mapStage";
import { warmArt } from "../../viewkit/preload";
import { townArt } from "./ArtPicture";

// O que a cidade desenha no primeiro quadro, para pedir antes de ela abrir: o mapa e os lotes visíveis, no 1× (o 2×
// continua vindo depois, só quando a tela pede).

/** Nomes da arte da primeira tela da cidade: o mapa primeiro, depois os lotes. */
export function townFirstFrame(): string[] {
  return ["litoral", ...new Set(visibleSprites(new Set()).map((s) => s.file))];
}

/** Aquece a primeira tela da cidade. Resolve com quantas artes ficaram prontas; uma falha não interrompe as outras. */
export async function warmTownArt(): Promise<number> {
  const results = await Promise.all(townFirstFrame().map((key) => warmArt(townArt.get(key), 1)));
  return results.filter(Boolean).length;
}
