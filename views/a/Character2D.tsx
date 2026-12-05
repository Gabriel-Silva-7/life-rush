import { forwardRef, useImperativeHandle, useRef } from "react";
import { outfitAccent, outfitColors, palette, project } from "../../viewkit/scene";
import type { CharacterHandle, Outfit } from "../../viewkit/scene";

export interface Character2DHandle extends CharacterHandle {
  /** Posição no mapa (x, y), direção horizontal, oscilação das pernas (-1..1) e salto em unidades. */
  setPose(x: number, y: number, dx: number, swing: number, lift: number): void;
}

/** Tamanho do boneco em relação ao desenho base (~2,5 u de altura, ~37 px no retrato). */
const SCALE = 1.2;
const ink = palette.tinta;
const line = { stroke: ink, strokeWidth: 0.055, strokeLinejoin: "round" as const, strokeLinecap: "round" as const };

// Boneco original: cabeça redonda com boné de cabelo e pompom, camiseta (camada `roupa`) e calça.
// Pés na origem; 1 unidade = 1 unidade do mapa. Só a camada `roupa` muda entre as variantes; o
// contorno escuro e a sombra de contato dão leitura sobre grama, trilha e telhado.
export interface Character2DProps {
  /** Projeta (x, y) do mundo na tela; por padrão a projeção da vista A. */
  readonly project?: (x: number, y: number) => { x: number; y: number };
  /** Tamanho do desenho (A usa 1,2 u; a cidade usa pixels da imagem). */
  readonly size?: number;
}

export const Character2D = forwardRef<Character2DHandle, Character2DProps>(function Character2D({ project: projectPoint = project, size = SCALE }, ref) {
  const root = useRef<SVGGElement>(null);
  const flip = useRef<SVGGElement>(null);
  const roupaA = useRef<SVGGElement>(null);
  const roupaB = useRef<SVGGElement>(null);
  const facing = useRef(1);

  useImperativeHandle(ref, () => ({
    setOutfit(outfit: Outfit) {
      if (roupaA.current) roupaA.current.style.display = outfit === "a" ? "" : "none";
      if (roupaB.current) roupaB.current.style.display = outfit === "b" ? "" : "none";
      root.current?.setAttribute("data-outfit", outfit);
    },
    setPose(x, y, dx, swing, lift) {
      const p = projectPoint(x, y);
      root.current?.setAttribute("transform", `translate(${p.x.toFixed(3)} ${(p.y - lift).toFixed(3)}) scale(${size})`);
      if (Math.abs(dx) > 0.2) facing.current = dx < 0 ? -1 : 1;
      flip.current?.setAttribute("transform", `scale(${facing.current} 1)`);
      const angle = swing * 26;
      flip.current?.querySelector('[data-leg="l"]')?.setAttribute("transform", `rotate(${angle.toFixed(1)} 0 -0.52)`);
      flip.current?.querySelector('[data-leg="r"]')?.setAttribute("transform", `rotate(${(-angle).toFixed(1)} 0 -0.52)`);
    },
  }));

  const torso = "M-0.34 -0.5 Q-0.4 -1.05 -0.2 -1.14 L0.2 -1.14 Q0.4 -1.05 0.34 -0.5 Q0 -0.43 -0.34 -0.5Z";
  return (
    <g ref={root} id="a-actor" data-character="boneco" data-outfit="a">
      <defs>
        <radialGradient id="a-contact">
          <stop offset="0" stopColor={ink} stopOpacity="0.6" />
          <stop offset="0.6" stopColor={ink} stopOpacity="0.28" />
          <stop offset="1" stopColor={ink} stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="0" cy="0.02" rx="0.62" ry="0.22" fill="url(#a-contact)" />
      <g ref={flip}>
        <g data-leg="l">
          <rect x="-0.22" y="-0.54" width="0.18" height="0.46" rx="0.07" fill="#3B4466" {...line} />
          <ellipse cx="-0.13" cy="-0.05" rx="0.15" ry="0.08" fill={ink} />
        </g>
        <g data-leg="r">
          <rect x="0.04" y="-0.54" width="0.18" height="0.46" rx="0.07" fill="#3B4466" {...line} />
          <ellipse cx="0.13" cy="-0.05" rx="0.15" ry="0.08" fill={ink} />
        </g>

        {(["a", "b"] as const).map((variant) => (
          <g key={variant} ref={variant === "a" ? roupaA : roupaB} data-layer={`roupa_${variant}`} style={variant === "b" ? { display: "none" } : undefined}>
            <ellipse cx="-0.42" cy="-0.84" rx="0.11" ry="0.26" fill={outfitColors[variant]} transform="rotate(12 -0.42 -0.84)" {...line} />
            <ellipse cx="0.42" cy="-0.84" rx="0.11" ry="0.26" fill={outfitColors[variant]} transform="rotate(-12 0.42 -0.84)" {...line} />
            <path d={torso} fill={outfitColors[variant]} {...line} />
            <path d="M-0.37 -0.9 H0.37 M-0.35 -0.72 H0.35" stroke={outfitAccent[variant]} strokeWidth="0.1" strokeLinecap="round" />
          </g>
        ))}
        <circle cx="-0.45" cy="-0.6" r="0.09" fill={palette.pele} {...line} />
        <circle cx="0.45" cy="-0.6" r="0.09" fill={palette.pele} {...line} />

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
      </g>
    </g>
  );
});
