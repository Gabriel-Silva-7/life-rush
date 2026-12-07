import { outfitAccent, outfitColors, palette } from "../../viewkit/scene";
import type { Outfit } from "../../viewkit/scene";

const ink = palette.tinta;
const line = { stroke: ink, strokeWidth: 0.06, strokeLinejoin: "round" as const, strokeLinecap: "round" as const };

/**
 * Retrato do boneco original do jogo (busto), com a camiseta da roupa escolhida. `shirt` troca a cor da camiseta (cada
 * lugar da partida tem a sua); `decorative` o esconde dos leitores de tela quando o nome já está escrito ao lado.
 */
export function PlayerPortrait({ outfit, shirt, decorative = false, className = "town-portrait" }: { outfit: Outfit; shirt?: string; decorative?: boolean; className?: string }) {
  const a11y = decorative ? { "aria-hidden": true as const } : { role: "img", "aria-label": "Retrato do personagem" };
  return (
    <svg className={className} viewBox="-0.72 -2.3 1.44 1.62" {...a11y} focusable="false">
      <rect x="-0.72" y="-2.3" width="1.44" height="1.62" fill="#8fd6df" />
      <path d="M-0.72 -1.1 Q-0.3 -1.45 0 -1.3 Q0.3 -1.45 0.72 -1.1 V-0.68 H-0.72Z" fill="#fbe3b0" opacity="0.7" />
      <path d="M-0.5 -0.68 Q-0.54 -1.2 -0.26 -1.28 L0.26 -1.28 Q0.54 -1.2 0.5 -0.68Z" fill={shirt ?? outfitColors[outfit]} {...line} />
      <path d="M-0.5 -0.95 H0.5 M-0.52 -0.78 H0.52" stroke={outfitAccent[outfit]} strokeWidth="0.1" strokeLinecap="round" />
      <circle cx="0" cy="-1.52" r="0.42" fill={palette.pele} {...line} />
      <path d="M-0.41 -1.55 Q-0.4 -1.98 0 -1.97 Q0.4 -1.98 0.41 -1.55 Q0.2 -1.74 0 -1.72 Q-0.2 -1.74 -0.41 -1.55Z" fill="#4A3328" {...line} strokeWidth="0.04" />
      <circle cx="0" cy="-2.06" r="0.11" fill="#F6C84C" {...line} strokeWidth="0.04" />
      <circle cx="-0.14" cy="-1.5" r="0.065" fill={ink} />
      <circle cx="0.14" cy="-1.5" r="0.065" fill={ink} />
      <circle cx="-0.12" cy="-1.52" r="0.02" fill="#fff" />
      <circle cx="0.16" cy="-1.52" r="0.02" fill="#fff" />
      <ellipse cx="-0.26" cy="-1.36" rx="0.08" ry="0.05" fill={palette.terracota} opacity="0.6" />
      <ellipse cx="0.26" cy="-1.36" rx="0.08" ry="0.05" fill={palette.terracota} opacity="0.6" />
      <path d="M-0.09 -1.34 Q0 -1.26 0.09 -1.34" stroke={ink} strokeWidth="0.04" fill="none" strokeLinecap="round" />
    </svg>
  );
}
