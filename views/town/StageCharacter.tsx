import manifest from "../../content/character-art.json";
import { Portrait, portraitFile } from "./Portrait";
import type { PortraitSize } from "./Portrait";

export type Mood = "neutro" | "feliz" | "cansado" | "preocupado";
export type StageGesture = "jump" | "bite" | "yawn" | "wince";
const artwork: Readonly<Record<string, Record<Mood, string>>> = manifest.moods;
const emotes = { jump: "✦", bite: "Nhac!", yawn: "Zz", wince: "!" };

function outfitSuffix(id: string, jobLevel: number): string {
  return jobLevel >= 2 && manifest.social.includes(id) ? "--social" : "";
}

export function StageCharacter({ portrait, jobLevel, mood, gesture, reaction, onSettled }: {
  portrait: string | undefined;
  jobLevel: number;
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
        <MoodPortrait id={portrait} jobLevel={jobLevel} mood={mood} size="g" className="pm-bust" />
        {gesture && (!base || gesture === "bite") && <span className="pm-emote">{emotes[gesture]}</span>}
      </div>
    </div>
  );
}

export function MoodPortrait({ id, jobLevel, mood, size = "p", className }: {
  id: string | undefined;
  jobLevel: number;
  mood: Mood;
  size?: PortraitSize;
  className?: string;
}) {
  const base = id ? artwork[id]?.[mood] : undefined;
  if (!id || !base) return <Portrait id={id} size="g" />;
  const suffix = outfitSuffix(id, jobLevel);
  const file = (ext: string, dense = "") => portraitFile(`${base}${suffix}-${size}${dense}.${ext}`);
  const sources = (ext: string) => `${file(ext)} 1x, ${file(ext, "@2x")} 2x`;
  if (!file("webp")) return <Portrait id={id} size="g" />;
  return (
    <picture className={className} data-mood={mood} aria-hidden="true">
      <source type="image/avif" srcSet={sources("avif")} />
      <img src={file("webp")} srcSet={sources("webp")} alt="" draggable={false} decoding="async" />
    </picture>
  );
}

export function preloadStageCharacter(portrait: string | undefined, jobLevel: number) {
  if (!portrait || !artwork[portrait]) return;
  const suffix = outfitSuffix(portrait, jobLevel);
  for (const base of Object.values(artwork[portrait])) {
    const file = portraitFile(`${base}${suffix}-g${window.devicePixelRatio > 1 ? "@2x" : ""}.avif`);
    if (file) new Image().src = file;
  }
}
