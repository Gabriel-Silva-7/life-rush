import { portraitIds } from "../../rules";

// Retrato redondo do jogador (`content/portraits.json`): pequeno (64/128 px) no HUD, nos rivais, no replay e na
// configuração; grande (160/320 px) na ficha e na passagem de aparelho. AVIF primeiro, WebP de reserva; o 2× entra
// pela densidade da tela (srcset). Sempre decorativo: o nome do jogador já está escrito ao lado.

const files = import.meta.glob<string>("../../src/assets/town/retratos/*.{avif,webp}", { eager: true, query: "?url", import: "default" });
export const portraitFile = (name: string) => files[`../../src/assets/town/retratos/${name}`];

export type PortraitSize = "p" | "g";

const PX: Readonly<Record<PortraitSize, number>> = { p: 64, g: 160 };

export function Portrait({ id, size = "p", className }: { id: string | undefined; size?: PortraitSize; className?: string }) {
  const known = id && portraitIds.includes(id) ? id : portraitIds[0];
  const base = `retrato-${known}-${size}`;
  const set = (ext: string) => `${portraitFile(`${base}.${ext}`)} 1x, ${portraitFile(`${base}@2x.${ext}`)} 2x`;
  return (
    <picture className={`portrait${className ? ` ${className}` : ""}`} data-portrait={known} aria-hidden="true">
      <source type="image/avif" srcSet={set("avif")} />
      <img src={portraitFile(`${base}.webp`)} srcSet={set("webp")} width={PX[size]} height={PX[size]} alt="" decoding="async" draggable={false} />
    </picture>
  );
}
