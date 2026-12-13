import { useEffect, useRef } from "react";
import { livesAt } from "../../rules";
import type { PlayerView } from "../../rules";
import type { ArtSet } from "../../viewkit/art";
import { petScene, sceneAlt } from "../../viewkit/petArt";
import type { PetScene } from "../../viewkit/petArt";
import { townLabelOf } from "../../viewkit/town";
import { venueText } from "../../viewkit/venues";
import { ArtImage, artFor } from "./ArtPicture";
import { PetOverlay } from "./PetArt";
import "./home-change.css";

interface HomeScene {
  readonly art: ArtSet;
  readonly alt: string;
  readonly name: string;
  readonly pet: PetScene | null;
}

export interface HomeComparison {
  readonly before: HomeScene;
  readonly after: HomeScene;
}

function homeScene(player: PlayerView): HomeScene | null {
  const place = ["home", "cobertura"].find((id) => livesAt(id, player.housing));
  if (!place) return null;
  const text = venueText(place, player);
  const art = artFor(place, text.stage);
  if (!art) return null;
  const pet = petScene(place, player);
  const name = townLabelOf(place) ?? place;
  return { art, name, alt: sceneAlt(text.artAlt ?? `Interior: ${name}`, pet), pet };
}

export function homeChange(previous: PlayerView, player: PlayerView): HomeComparison | null {
  const before = homeScene(previous);
  const after = homeScene(player);
  if (!before || !after || (before.art.key === after.art.key && before.pet?.id === after.pet?.id)) return null;
  return { before, after };
}

function HomePicture({ label, scene }: { label: string; scene: HomeScene }) {
  const img = useRef<HTMLImageElement>(null);
  return (
    <figure>
      <div className="pm-home-picture">
        <ArtImage art={scene.art} imgRef={img} alt={scene.alt} draggable={false} />
        {scene.pet && <PetOverlay pet={scene.pet} sceneRef={img} sceneKey={scene.art.key} />}
      </div>
      <figcaption>{label} · {scene.name}</figcaption>
    </figure>
  );
}

export function HomeChange({ comparison, onClose }: { comparison: HomeComparison; onClose: () => void }) {
  useEffect(() => {
    const timeout = window.setTimeout(onClose, 5000);
    return () => window.clearTimeout(timeout);
  }, [comparison, onClose]);

  return (
    <section className="pm-home-change" aria-label="Mudança na moradia">
      <div className="pm-home-change-head">
        <strong>Mudança na moradia</strong>
        <button type="button" onClick={onClose}>Pular</button>
      </div>
      <div className="pm-home-scenes">
        <HomePicture label="Antes" scene={comparison.before} />
        <HomePicture label="Depois" scene={comparison.after} />
      </div>
    </section>
  );
}
