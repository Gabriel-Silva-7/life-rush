import portraits from "../content/portraits.json";

// Retratos dos jogadores: cada lugar da mesa recebe um retrato de `content/portraits.json`, sorteado com a semente da
// partida num fluxo próprio (separado do `rngState` do jogo e do sorteio dos nomes). O retrato não muda nenhuma
// jogada; a mesma semente dá os mesmos retratos, e nenhum se repete na mesa enquanto houver retratos sobrando.

/** Os ids dos retratos, na ordem do conteúdo. */
export const portraitIds: readonly string[] = portraits.map((p) => p.id);

export function isPortraitId(id: unknown): id is string {
  return typeof id === "string" && portraitIds.includes(id);
}

/** Hash de texto em 32 bits (FNV-1a). */
function hashText(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Gerador mulberry32: números em [0, 1). */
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

/** Retrato de cada lugar (0..count-1), pela semente da partida. Sem repetição até o fim da lista. */
export function drawPortraits(seed: number, count: number): string[] {
  const rng = mulberry32(hashText(`${seed >>> 0}:retratos`));
  const ids = [...portraitIds];
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  return Array.from({ length: count }, (_, slot) => ids[slot % ids.length]);
}
