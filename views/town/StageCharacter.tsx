import manifest from "../../content/character-art.json";
import { Portrait, portraitFile } from "./Portrait";
import type { PortraitSize } from "./Portrait";

export type Mood = "neutro" | "feliz" | "cansado" | "preocupado";
export type StageGesture = "jump" | "bite" | "yawn" | "wince";
const artwork: Readonly<Record<string, Record<Mood, string>>> = manifest;
const emotes = { jump: "✦", bite: "Nhac!", yawn: "Zz", wince: "!" };

export function StageCharacter({ portrait, mood, gesture, reaction, onSettled }: {
  portrait: string | undefined;
  mood: Mood;
  gesture?: StageGesture;
  reaction: number;
  onSettled: () => void;
}) {
  const base = portrait ? artwork[portrait]?.[mood] : undefined;
  return (
    <div className="pm-character" data-mood={mood} aria-hidden="true">
      <div key={reaction} className="pm-character-pose" data-gesture={gesture} onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) onSettled();
      }}>
        <MoodPortrait id={portrait} mood={mood} size="g" className="pm-bust" />
        {gesture && (!base || gesture === "bite") && <span className="pm-emote">{emotes[gesture]}</span>}
      </div>
    </div>
  );
}

export function MoodPortrait({ id, mood, size = "p", className }: {
  id: string | undefined;
  mood: Mood;
  size?: PortraitSize;
  className?: string;
}) {
  const base = id ? artwork[id]?.[mood] : undefined;
  const file = (ext: string, dense = "") => portraitFile(`${base}-${size}${dense}.${ext}`);
  const sources = (ext: string) => `${file(ext)} 1x, ${file(ext, "@2x")} 2x`;
  if (!base || !file("webp")) return <Portrait id={id} size="g" />;
  return (
    <picture className={className} data-mood={mood} aria-hidden="true">
      <source type="image/avif" srcSet={sources("avif")} />
      <img src={file("webp")} srcSet={sources("webp")} alt="" draggable={false} decoding="async" />
    </picture>
  );
}

export function preloadStageCharacter(portrait: string | undefined) {
  if (!portrait || !artwork[portrait]) return;
  for (const base of Object.values(artwork[portrait])) {
    const file = portraitFile(`${base}-g${window.devicePixelRatio > 1 ? "@2x" : ""}.avif`);
    if (file) new Image().src = file;
  }
}
