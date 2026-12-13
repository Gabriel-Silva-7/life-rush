import { useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, RefObject } from "react";
import type { PetId } from "../../rules";
import { artFallback, artSrcSet } from "../../viewkit/art";
import type { ArtSet } from "../../viewkit/art";
import { fittedRect, petIconArt, petPose, petPoseArt, petRect } from "../../viewkit/petArt";
import type { ObjectFit, PetScene, Rect } from "../../viewkit/petArt";
import { townArt } from "./ArtPicture";

/** `<picture>` com AVIF e WebP de reserva, cada um com o 1× e o 2× no `srcset` (o navegador escolhe pela tela). */
function DensityPicture({ art, className, alt, size, pictureRef, style, data }: {
  art: ArtSet;
  className: string;
  alt: string;
  size?: number;
  pictureRef?: RefObject<HTMLElement | null>;
  style?: CSSProperties;
  data?: Record<string, string>;
}) {
  const avif = artSrcSet(art, "avif");
  const webp = artSrcSet(art, "webp");
  return (
    <picture ref={pictureRef} className={className} data-art={art.key} style={style} {...data}>
      {avif && <source type="image/avif" srcSet={avif} />}
      <img
        src={artFallback(art, 1)}
        srcSet={webp ?? undefined}
        alt={alt}
        aria-hidden={alt === "" ? true : undefined}
        width={size}
        height={size}
        decoding="async"
        draggable={false}
      />
    </picture>
  );
}

/** Ícone do pet (pose feliz em quadro quadrado). Sem `alt`, é decorativo. */
export function PetIcon({ id, size, alt }: { id: PetId; size: number; alt?: string }) {
  const art = townArt.get(petIconArt(id));
  if (!art) return null;
  return <DensityPicture art={art} className="pet-icon" alt={alt ?? ""} size={size} data={{ "data-pet": id }} />;
}

/** Silhueta do pet junto ao peão. O nome acessível fica no próprio peão. */
export function PawnPet({ id, mood }: { id: PetId; mood: number }) {
  const pose = petPose({ id, mood });
  const art = townArt.get(petPoseArt(id, pose));
  if (!art) return null;
  return <DensityPicture art={art} className="actor-pawn-pet" alt="" size={42} data={{ "data-pet": id, "data-pose": pose }} />;
}

/**
 * O pet por cima da ilustração da moradia. Acompanha o retângulo em que a imagem da cena aparece de fato (com o
 * `object-fit` dela e a posição dentro do contêiner) e se refaz quando a cena muda de tamanho ou de arquivo. O texto
 * alternativo do pet vai no da cena; aqui a imagem é decorativa.
 */
export function PetOverlay({ pet, sceneRef, sceneKey }: { pet: PetScene; sceneRef: RefObject<HTMLImageElement | null>; sceneKey: string }) {
  const art = townArt.get(pet.art);
  const self = useRef<HTMLElement>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  const { x, y, scale } = pet.spot;

  useLayoutEffect(() => {
    const img = sceneRef.current;
    const holder = self.current?.parentElement;
    if (!img || !holder) return;
    const read = () => {
      const natural = { width: img.naturalWidth, height: img.naturalHeight };
      if (natural.width <= 0 || natural.height <= 0) {
        setRect(null);
        return;
      }
      const outer = holder.getBoundingClientRect();
      const inner = img.getBoundingClientRect();
      // Posição absoluta conta a partir da borda interna do contêiner.
      const box = { left: inner.left - outer.left - holder.clientLeft, top: inner.top - outer.top - holder.clientTop, width: inner.width, height: inner.height };
      const fit = (getComputedStyle(img).objectFit || "fill") as ObjectFit;
      setRect(petRect(fittedRect(box, natural, fit), { x, y, scale }));
    };
    read();
    img.addEventListener("load", read);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(img);
    observer?.observe(holder);
    return () => {
      img.removeEventListener("load", read);
      observer?.disconnect();
    };
  }, [sceneRef, sceneKey, x, y, scale]);

  if (!art) return null;
  return (
    <DensityPicture
      art={art}
      className="pm-pet"
      alt=""
      pictureRef={self}
      data={{ "data-pet": pet.id, "data-pose": pet.pose }}
      style={rect ? { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` } : { visibility: "hidden" }}
    />
  );
}
