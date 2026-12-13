// Carregamento antecipado de código e de arte. TS puro com o carregador injetado: o navegador usa `Image`, os testes
// passam um duplo. Nada aqui lança: uma arte ou um pedaço de código que não chegou só deixa de estar adiantado, e a
// tela que precisar dele tenta de novo por conta própria.

import { ART_FORMATS, artSources } from "./art";
import type { ArtFormat, ArtLevel, ArtSet } from "./art";

/** Baixa e decodifica uma imagem; resolve quando ela está pronta para desenhar e rejeita se falhar. */
export type ImageLoader = (url: string) => Promise<void>;

export interface Warmer {
  /** Pede a imagem uma vez só (pedidos repetidos reaproveitam o primeiro). `true` quando ficou pronta, `false` se falhou. */
  readonly warm: (url: string) => Promise<boolean>;
  /** Quantas URLs já foram pedidas e não falharam (para testes e diagnóstico). */
  readonly size: () => number;
}

/**
 * Fila de aquecimento de imagens. Uma URL que falhou sai do registro: um pedido seguinte tenta de novo (a rede pode
 * ter voltado). O carregador nunca derruba quem chamou, nem quando lança de forma síncrona.
 */
export function createWarmer(load: ImageLoader): Warmer {
  const seen = new Map<string, Promise<boolean>>();
  const warm = (url: string): Promise<boolean> => {
    const known = seen.get(url);
    if (known) return known;
    let started: Promise<void>;
    try {
      started = load(url);
    } catch (error) {
      started = Promise.reject(error);
    }
    const done = started.then(
      () => true,
      () => {
        seen.delete(url);
        return false;
      },
    );
    seen.set(url, done);
    return done;
  };
  return { warm, size: () => seen.size };
}

/**
 * URL que um `<picture>` com AVIF e WebP de reserva escolheria: o AVIF quando o navegador sabe ler e o arquivo existe,
 * senão o WebP (ou o que houver). Na densidade pedida; um formato sem 2× continua no 1×, como em `artSources`.
 */
export function pickArtUrl(set: ArtSet, level: ArtLevel, avif: boolean): string {
  const sources = artSources(set, level);
  const usable = (format: ArtFormat) => format !== "avif" || avif;
  const order = ART_FORMATS.filter(usable);
  for (const format of order) {
    const source = sources.find((s) => s.format === format);
    if (source) return source.url;
  }
  return sources[0].url;
}

/**
 * Código carregado sob demanda que pode ser pedido antes da hora. `load` é chamado uma vez; se falhar, o próximo pedido
 * tenta de novo. `current()` devolve o que já chegou (sem esperar), para a tela desenhar na hora quando já está pronto.
 */
export interface Preloadable<T> {
  readonly load: () => Promise<T>;
  readonly current: () => T | undefined;
}

export function preloadable<T>(factory: () => Promise<T>): Preloadable<T> {
  let value: T | undefined;
  let pending: Promise<T> | null = null;
  const load = (): Promise<T> => {
    if (pending) return pending;
    const attempt = factory().then(
      (result) => {
        value = result;
        return result;
      },
      (error: unknown) => {
        if (pending === attempt) pending = null;
        throw error;
      },
    );
    pending = attempt;
    return attempt;
  };
  return { load, current: () => value };
}

/** Pede vários módulos em segundo plano, sem deixar uma falha virar erro sem tratamento. */
export function warmModules(modules: readonly Preloadable<unknown>[]): Promise<boolean[]> {
  return Promise.all(modules.map((m) => m.load().then(() => true, () => false)));
}

type IdleScheduler = {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
  setTimeout: (cb: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
};

/** Roda `task` quando a página estiver ociosa (ou depois de `fallbackMs`, sem `requestIdleCallback`). Devolve o cancelamento. */
export function whenIdle(task: () => void, host: IdleScheduler, fallbackMs = 200): () => void {
  if (host.requestIdleCallback) {
    const id = host.requestIdleCallback(task, { timeout: 2000 });
    return () => host.cancelIdleCallback?.(id);
  }
  const id = host.setTimeout(task, fallbackMs);
  return () => host.clearTimeout(id);
}

/** O mínimo de uma imagem na página para saber se ela já terminou (com sucesso ou não). */
export interface ImageLike {
  readonly complete: boolean;
  addEventListener(type: "load" | "error", listener: () => void, options?: { once?: boolean }): void;
}

/**
 * Resolve quando as imagens dadas terminaram de carregar, com sucesso ou com erro (uma arte quebrada não segura a fila).
 * Serve para adiantar a próxima tela só depois que a atual já está completa, sem disputar a rede com ela.
 */
export function imagesSettled(images: Iterable<ImageLike>): Promise<void> {
  const pending = [...images].filter((img) => !img.complete);
  return Promise.all(
    pending.map(
      (img) =>
        new Promise<void>((resolve) => {
          img.addEventListener("load", () => resolve(), { once: true });
          img.addEventListener("error", () => resolve(), { once: true });
        }),
    ),
  ).then(() => undefined);
}

/** Conexão em que adiantar arte não compensa: economia de dados ligada ou rede de 2G. */
export function saveDataOn(conn: { readonly saveData?: boolean; readonly effectiveType?: string } | undefined): boolean {
  if (!conn) return false;
  return conn.saveData === true || ["slow-2g", "2g"].includes(conn.effectiveType ?? "");
}

// --- Navegador ---

// AVIF de 1×1 px: se decodifica, o navegador lê AVIF.
const AVIF_PROBE =
  "data:image/avif;base64,AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAANZtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAAA+gABAAAAAAAAACAAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABhdjAxAAAAAA5waXRtAAAAAAABAAAAVmlwcnAAAAA4aXBjbwAAAAxhdjFDgSACAAAAABRpc3BlAAAAAAAAAAEAAAABAAAAEHBpeGkAAAAAAwgICAAAABZpcG1hAAAAAAAAAAEAAQOBAgMAAAAobWRhdBIACgc4AAaQENBpMhMZQmMEw88880EgAJBBGex24O9g";

let avifState: boolean | undefined;
let avifProbe: Promise<boolean> | null = null;

/** Se o navegador lê AVIF; `undefined` enquanto a sondagem não terminou. */
export function avifKnown(): boolean | undefined {
  return avifState;
}

let spriteAvif: boolean | undefined;

/**
 * Formato das imagens soltas (sem `<picture>`) nesta página: decidido no primeiro uso e mantido, para que uma mesma arte
 * nunca troque de arquivo no meio da partida. Antes de a sondagem terminar, fica no WebP.
 */
export function pageUsesAvif(): boolean {
  spriteAvif ??= avifState === true;
  return spriteAvif;
}

/** Sonda o suporte a AVIF uma vez por página. Fora do navegador (ou sem resposta), considera que não lê. */
export function probeAvif(): Promise<boolean> {
  if (avifProbe) return avifProbe;
  avifProbe = typeof Image === "undefined"
    ? Promise.resolve(false)
    : browserLoader(AVIF_PROBE).then(() => true, () => false);
  void avifProbe.then((ok) => {
    avifState = ok;
  });
  return avifProbe;
}

/** Carregador de imagens do navegador: prioridade baixa, decodificação fora da thread principal quando dá. */
export const browserLoader: ImageLoader = (url) => {
  const img = new Image();
  img.decoding = "async";
  (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority = "low";
  const ready = new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error(`imagem indisponível: ${url}`));
  });
  img.src = url;
  // `decode` deixa a imagem pronta para o primeiro quadro; onde não existe (ou falha à toa), vale o `load`.
  return typeof img.decode === "function" ? img.decode().catch(() => ready) : ready;
};

const pageWarmer = typeof Image === "undefined" ? null : createWarmer(browserLoader);

/** Aquece uma arte na densidade dada, no formato que o navegador usaria. Sem navegador ou com economia de dados, nada. */
export async function warmArt(set: ArtSet | undefined, level: ArtLevel = 1): Promise<boolean> {
  if (!set || !pageWarmer) return false;
  const conn = (globalThis.navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } } | undefined)?.connection;
  if (saveDataOn(conn)) return false;
  const avif = await probeAvif();
  return pageWarmer.warm(pickArtUrl(set, level, avif));
}

/** O agendador ocioso da página (ou `null` fora do navegador). */
export function pageIdle(): IdleScheduler | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as IdleScheduler;
  return {
    requestIdleCallback: win.requestIdleCallback?.bind(window),
    cancelIdleCallback: win.cancelIdleCallback?.bind(window),
    setTimeout: (cb, ms) => window.setTimeout(cb, ms),
    clearTimeout: (id) => window.clearTimeout(id),
  };
}
