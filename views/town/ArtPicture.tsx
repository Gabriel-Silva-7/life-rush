import { useEffect, useRef, useState } from "react";
import type { ImgHTMLAttributes, RefObject } from "react";
import manifest from "../../content/art.json";
import { artFallback, artSources, buildArtIndex, denseUrlFor, needsDense } from "../../viewkit/art";
import type { ArtLevel, ArtSet } from "../../viewkit/art";
import type { InteriorStage } from "../../viewkit/venues";

// Só arquivos que existem entram no índice: o empacotador lista a pasta e devolve as URLs.
const files = import.meta.glob<string>("../../src/assets/town/**/*.{avif,webp}", { eager: true, query: "?url", import: "default" });
const ROOT = "../../src/assets/town/";

export const townArt: ReadonlyMap<string, ArtSet> = buildArtIndex(files, manifest.dense, ROOT);

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};

type NetworkInfo = { readonly saveData?: boolean; readonly effectiveType?: string };

/** Economia de dados ligada ou conexão lenta (3G ou pior): a arte fica no 1×. */
export function lightNetwork(conn: NetworkInfo | undefined = (globalThis.navigator as Navigator & { connection?: NetworkInfo } | undefined)?.connection): boolean {
  if (!conn) return false;
  return conn.saveData === true || ["slow-2g", "2g", "3g"].includes(conn.effectiveType ?? "");
}

/**
 * Densidade em uso: começa no 1× e só sobe para o 2× depois que o 1× já está na tela, quando a janela está ociosa,
 * se a tela pede mais pixels e o 2× existe. O 2× é baixado e decodificado antes da troca (sem piscar). `demand` muda
 * quando a tela passa a pedir mais pixels (por exemplo, a câmera aproximou): a conta é refeita. Com economia de dados
 * ou conexão lenta, fica no 1×.
 */
export function useArtLevel(set: ArtSet | undefined, img: RefObject<HTMLImageElement | null>, demand: unknown = null): ArtLevel {
  const [dense, setDense] = useState<{ key: string; level: ArtLevel }>({ key: "", level: 1 });
  useEffect(() => {
    const el = img.current;
    if (!set?.x2 || !el || typeof window === "undefined" || lightNetwork()) return;
    if (dense.key === set.key && dense.level === 2) return;
    let cancelled = false;
    let idle: number | undefined;
    const win = window as IdleWindow;
    const upgrade = () => {
      if (cancelled) return;
      const shown = el.getBoundingClientRect().width;
      if (!needsDense(set, shown, window.devicePixelRatio || 1, el.naturalWidth)) return;
      const url = denseUrlFor(set, el.currentSrc);
      if (!url) return;
      const pre = new Image();
      pre.decoding = "async";
      // Em segundo plano: o 2× nunca disputa banda com o que a tela precisa agora.
      (pre as HTMLImageElement & { fetchPriority?: string }).fetchPriority = "low";
      pre.src = url;
      pre
        .decode()
        .then(() => {
          if (!cancelled) setDense({ key: set.key, level: 2 });
        })
        .catch(() => {});
    };
    const schedule = () => {
      idle = win.requestIdleCallback ? win.requestIdleCallback(upgrade, { timeout: 2000 }) : window.setTimeout(upgrade, 300);
    };
    if (el.complete && el.naturalWidth > 0) schedule();
    else el.addEventListener("load", schedule, { once: true });
    return () => {
      cancelled = true;
      el.removeEventListener("load", schedule);
      if (idle !== undefined) (win.cancelIdleCallback ?? window.clearTimeout)(idle);
    };
  }, [set, img, demand]);
  return set && dense.key === set.key ? dense.level : 1;
}

type ImgProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "srcSet">;

/** `<picture>` com AVIF e WebP de reserva na densidade dada. */
export function ArtPicture({ art, level, imgRef, ...img }: ImgProps & { art: ArtSet; level: ArtLevel; imgRef?: RefObject<HTMLImageElement | null> }) {
  const sources = artSources(art, level);
  const fallback = artFallback(art, level);
  return (
    <picture className="art-picture" data-art={art.key} data-density={level}>
      {sources
        .filter((s) => s.url !== fallback)
        .map((s) => (
          <source key={s.format} type={s.type} srcSet={s.url} />
        ))}
      <img ref={imgRef} src={fallback} {...img} />
    </picture>
  );
}

/** Imagem de arte que sobe sozinha para o 2× quando ele existe e a tela pede. */
export function ArtImage({ art, imgRef, ...img }: ImgProps & { art: ArtSet; imgRef?: RefObject<HTMLImageElement | null> }) {
  const own = useRef<HTMLImageElement>(null);
  const ref = imgRef ?? own;
  const level = useArtLevel(art, ref);
  return <ArtPicture art={art} level={level} imgRef={ref} {...img} />;
}

/** Arte do estágio atual do interior, com a cena base como alternativa. */
export const artFor = (placeId: string, stage: InteriorStage | null): ArtSet | undefined =>
  (stage ? townArt.get(`interior/${placeId}--${stage}`) : undefined) ?? townArt.get(`interior/${placeId}`);
