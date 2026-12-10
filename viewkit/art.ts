// Arte raster em duas densidades (1× e 2×) e dois formatos (AVIF e WebP de reserva). TS puro: recebe o mapa de
// arquivos que o empacotador encontrou e a lista de nomes com versão 2× liberada, e decide o que servir.

export type ArtFormat = "avif" | "webp";
export type ArtLevel = 1 | 2;

/** Ordem de preferência: o navegador usa o primeiro formato que souber ler. */
export const ART_FORMATS: readonly ArtFormat[] = ["avif", "webp"];
const MIME: Record<ArtFormat, string> = { avif: "image/avif", webp: "image/webp" };

export interface ArtSet {
  /** Nome sem extensão, relativo à pasta da arte (ex.: `litoral`, `interior/home--cama`). */
  readonly key: string;
  readonly x1: Readonly<Partial<Record<ArtFormat, string>>>;
  /** Versão 2×: só existe quando o nome está liberado e há ao menos um arquivo 2×. */
  readonly x2: Readonly<Partial<Record<ArtFormat, string>>> | null;
}

export interface ArtSource {
  readonly type: string;
  readonly format: ArtFormat;
  readonly url: string;
}

const FILE = /^(.+?)(@2x)?\.(avif|webp)$/;

/**
 * Monta o índice da arte. `files` liga o caminho de cada arquivo (com o prefixo `root`) à URL servida. Um nome só
 * entra se tiver o 1×; o 2× só entra se o nome estiver em `dense` e o arquivo existir. Assim nenhuma URL aponta para
 * arquivo ausente.
 */
export function buildArtIndex(files: Readonly<Record<string, string>>, dense: readonly string[], root: string): ReadonlyMap<string, ArtSet> {
  const x1 = new Map<string, Partial<Record<ArtFormat, string>>>();
  const x2 = new Map<string, Partial<Record<ArtFormat, string>>>();
  for (const [path, url] of Object.entries(files)) {
    if (!path.startsWith(root)) continue;
    const match = FILE.exec(path.slice(root.length).replace(/^\/+/, ""));
    if (!match) continue;
    const [, key, double, format] = match;
    const bucket = double ? x2 : x1;
    bucket.set(key, { ...bucket.get(key), [format]: url });
  }
  const allowed = new Set(dense);
  const index = new Map<string, ArtSet>();
  for (const [key, set] of x1) {
    const dbl = allowed.has(key) ? x2.get(key) : undefined;
    index.set(key, { key, x1: set, x2: dbl && Object.keys(dbl).length > 0 ? dbl : null });
  }
  return index;
}

/** Nomes liberados para 2× que não têm arquivo 2× (ou nem 1×): o índice os ignora. */
export function missingDense(index: ReadonlyMap<string, ArtSet>, dense: readonly string[]): string[] {
  return dense.filter((key) => !index.get(key)?.x2);
}

/** Fontes por formato na densidade pedida; um formato sem 2× continua no 1×. */
export function artSources(set: ArtSet, level: ArtLevel): ArtSource[] {
  return ART_FORMATS.flatMap((format) => {
    const url = (level === 2 ? set.x2?.[format] : undefined) ?? set.x1[format];
    return url ? [{ type: MIME[format], format, url }] : [];
  });
}

/** URL da tag img (reserva quando nenhuma fonte serve): WebP, senão o que houver. */
export function artFallback(set: ArtSet, level: ArtLevel): string {
  const sources = artSources(set, level);
  return (sources.find((s) => s.format === "webp") ?? sources[0]).url;
}

/**
 * A tela pede mais pixels do que o 1× tem? `shownWidth` em px CSS, `naturalWidth` do 1×. Uma folga de 5% evita trocar
 * de arquivo por diferenças que não aparecem.
 */
export function needsDense(set: ArtSet, shownWidth: number, devicePixelRatio: number, naturalWidth: number): boolean {
  if (!set.x2 || naturalWidth <= 0 || shownWidth <= 0) return false;
  return shownWidth * devicePixelRatio > naturalWidth * 1.05;
}

/**
 * O 2× a pré-carregar: o do mesmo formato que o navegador escolheu para o 1× (por `currentSrc`). Se esse formato não
 * tem 2×, nada muda na tela e não há o que baixar. Sem `currentSrc` conhecido, o primeiro formato com 2×.
 */
export function denseUrlFor(set: ArtSet, currentSrc: string): string | null {
  if (!set.x2) return null;
  const chosen = ART_FORMATS.find((format) => {
    const url = set.x1[format];
    return url !== undefined && currentSrc !== "" && (currentSrc === url || currentSrc.endsWith(url));
  });
  if (chosen) return set.x2[chosen] ?? null;
  return artSources({ ...set, x1: {} }, 2)[0]?.url ?? null;
}

/**
 * `srcset` de um formato com as duas densidades (“a.webp 1x, a@2x.webp 2x”), para imagens pequenas em que o próprio
 * navegador escolhe o arquivo. Sem 2× daquele formato, só o 1×; sem o formato, `null`.
 */
export function artSrcSet(set: ArtSet, format: ArtFormat): string | null {
  const one = set.x1[format];
  if (!one) return null;
  const two = set.x2?.[format];
  return two ? `${one} 1x, ${two} 2x` : `${one} 1x`;
}
