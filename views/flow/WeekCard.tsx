import { useRef } from "react";
import manifest from "../../content/event-art.json";
import { ArtPicture, townArt, useArtLevel } from "../town/ArtPicture";
import "./week-card.css";

const choices: Readonly<Record<string, string>> = manifest.choices;
const news: Readonly<Record<string, string>> = manifest.news;
const effects: Readonly<Record<string, string>> = manifest.effects;

export function WeekCardArt({ group, id }: { group: "choices" | "news" | "effects"; id: string }) {
  const name = group === "choices" ? choices[id] : group === "news" ? (news[id] ?? news.default) : effects[id];
  const art = name ? townArt.get(`cartas/${name}`) : undefined;
  const image = useRef<HTMLImageElement>(null);
  const level = useArtLevel(art, image);
  return (
    <div className="week-card-art" aria-hidden="true">
      <div className="week-card-turn">
        <div className="week-card-back"><span>✦</span></div>
        <div className="week-card-front">
          {art ? <ArtPicture art={art} level={level} imgRef={image} alt="" decoding="async" /> : <span>✦</span>}
        </div>
      </div>
    </div>
  );
}
