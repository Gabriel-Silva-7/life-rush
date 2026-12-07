import type { ReactNode } from "react";
import type { EffectId } from "../../viewkit/hud";

// Ícones originais dos efeitos ativos (traço grosso na cor da tinta), no mesmo estilo dos ícones do HUD.
const INK = "#3b2a20";
const stroke = { stroke: INK, strokeWidth: 3, strokeLinejoin: "round", strokeLinecap: "round" } as const;

function Svg({ children, size }: { children: ReactNode; size: number }) {
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

/**
 * Ícone de um efeito ativo: bateria quase vazia (esgotado), leito (internado), moeda caindo (em dívida), casa com aviso
 * pregado (aviso de despejo) e caixa de papelão (sem-teto).
 */
export function EffectIcon({ id, size = 16 }: { id: EffectId; size?: number }) {
  switch (id) {
    case "burnout":
      return (
        <Svg size={size}>
          <rect x="5" y="14" width="34" height="20" rx="5" fill="#fff6d8" {...stroke} />
          <path d="M42 20v8" fill="none" {...stroke} />
          <rect x="9" y="18" width="7" height="12" rx="2" fill="#e8664f" stroke="none" />
        </Svg>
      );
    case "hospital":
      return (
        <Svg size={size}>
          <path d="M6 12v26M6 30h36v8M6 24h20v6" fill="none" {...stroke} />
          <circle cx="15" cy="19" r="4" fill="#fff6d8" {...stroke} strokeWidth={2.4} />
          <path d="M36 8v10M31 13h10" fill="none" stroke="#e8664f" strokeWidth="4" strokeLinecap="round" />
        </Svg>
      );
    case "debt":
      return (
        <Svg size={size}>
          <circle cx="22" cy="22" r="15" fill="#f6c84c" {...stroke} />
          <path d="M14 22h16" fill="none" {...stroke} />
          <path d="M38 28v13M32 36l6 6 6-6" fill="none" stroke="#c9453a" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );
    case "eviction":
      return (
        <Svg size={size}>
          <path d="M6 22L24 7l18 15v19H6z" fill="#f3d9b0" {...stroke} />
          <rect x="14" y="20" width="20" height="15" rx="2" fill="#fff6d8" {...stroke} strokeWidth={2.4} />
          <path d="M24 23v6M24 32v.5" fill="none" stroke="#c9453a" strokeWidth="3.4" strokeLinecap="round" />
        </Svg>
      );
    case "homeless":
      return (
        <Svg size={size}>
          <path d="M6 20l18-8 18 8v18H6z" fill="#c9a06a" {...stroke} />
          <path d="M6 20l18 7 18-7M24 27v11" fill="none" {...stroke} strokeWidth={2.4} />
        </Svg>
      );
  }
}

/** Maleta do chip de emprego. */
export function JobIcon({ size = 16 }: { size?: number }) {
  return (
    <Svg size={size}>
      <rect x="5" y="15" width="38" height="25" rx="5" fill="#d9a066" {...stroke} />
      <path d="M17 15v-4a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v4M5 26h38" fill="none" {...stroke} />
      <rect x="21" y="23" width="6" height="7" rx="1.5" fill="#fff6d8" {...stroke} strokeWidth={2.2} />
    </Svg>
  );
}

/** Medalha do chip de posição: dourada para o líder, prata para o 2º, bronze para o 3º e cinza depois. */
export function RankIcon({ rank, size = 16 }: { rank: number; size?: number }) {
  const fill = rank === 1 ? "#f2b632" : rank === 2 ? "#cfd6dc" : rank === 3 ? "#d9925a" : "#bdb3a3";
  return (
    <Svg size={size}>
      <path d="M14 4h8l4 12h-8zM34 4h-8l-4 12h8z" fill="#e8664f" {...stroke} strokeWidth={2.4} />
      <circle cx="24" cy="30" r="13" fill={fill} {...stroke} />
      <path d="M24 23.5l2 4.2 4.6.6-3.3 3.2.8 4.6-4.1-2.2-4.1 2.2.8-4.6-3.3-3.2 4.6-.6z" fill="#fff6d8" stroke={INK} strokeWidth="1.4" strokeLinejoin="round" />
    </Svg>
  );
}
