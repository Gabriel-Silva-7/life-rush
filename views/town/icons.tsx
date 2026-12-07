import type { ReactNode } from "react";

// Ícones originais do jogo (desenhados aqui, traço grosso na cor da tinta). Sem fontes de ícones de terceiros.
const INK = "#3b2a20";
const stroke = { stroke: INK, strokeWidth: 2.4, strokeLinejoin: "round", strokeLinecap: "round" } as const;

function Svg({ children, size, className }: { children: ReactNode; size: number; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 48" width={size} height={size} aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

export type StatKind = "money" | "health" | "education" | "happiness" | "stress" | "fridge" | "hours";

/** Ícone pequeno dos indicadores do HUD (cor própria de cada atributo). */
export function StatIcon({ kind, size = 18 }: { kind: StatKind; size?: number }) {
  switch (kind) {
    case "money":
      return (
        <Svg size={size}>
          <circle cx="24" cy="24" r="18" fill="#f6c84c" {...stroke} />
          <path d="M24 12v24M29 18c-1-2-3-3-5-3-3 0-5 1.6-5 4s2 3.4 5 4 5 1.6 5 4-2 4-5 4c-2.5 0-4.5-1-5.5-3" fill="none" {...stroke} />
        </Svg>
      );
    case "health":
      return (
        <Svg size={size}>
          <path d="M24 41S6 30 6 17a9.5 9.5 0 0 1 18-4 9.5 9.5 0 0 1 18 4C42 30 24 41 24 41Z" fill="#e8664f" {...stroke} />
          <path d="M24 17v12M18 23h12" fill="none" stroke="#fff6d8" strokeWidth="3.2" strokeLinecap="round" />
        </Svg>
      );
    case "education":
      return (
        <Svg size={size}>
          <path d="M4 18 24 8l20 10-20 10Z" fill="#3f8fc4" {...stroke} />
          <path d="M12 24v9c0 3 5 6 12 6s12-3 12-6v-9" fill="#7cc0e6" {...stroke} />
          <path d="M44 18v12" fill="none" {...stroke} />
        </Svg>
      );
    case "happiness":
      return (
        <Svg size={size}>
          <circle cx="24" cy="24" r="18" fill="#ffd45e" {...stroke} />
          <circle cx="18" cy="20" r="2.2" fill={INK} />
          <circle cx="30" cy="20" r="2.2" fill={INK} />
          <path d="M15 28c2 6 16 6 18 0" fill="none" {...stroke} />
        </Svg>
      );
    case "stress":
      return (
        <Svg size={size}>
          <path d="M27 4 10 27h12l-3 17 19-25H26Z" fill="#9b7bd6" {...stroke} />
        </Svg>
      );
    case "fridge":
      return (
        <Svg size={size}>
          <rect x="11" y="4" width="26" height="40" rx="5" fill="#f4f7f8" {...stroke} />
          <path d="M11 20h26M16 11v5M16 26v8" fill="none" {...stroke} />
        </Svg>
      );
    case "hours":
      return (
        <Svg size={size}>
          <circle cx="24" cy="25" r="17" fill="#8fe0a8" {...stroke} />
          <path d="M24 14v11l7 4M19 4h10" fill="none" {...stroke} />
        </Svg>
      );
  }
}

/** Cestas do mercado: pequena, da semana e cheia (cada produto tem a sua ilustração). */
export function BasketIcon({ size = 56, level }: { size?: number; level: 1 | 2 | 3 }) {
  const items = [
    <circle key="a" cx="17" cy="17" r="5" fill="#e8664f" {...stroke} strokeWidth={2} />,
    <path key="b" d="M26 22c0-8 4-12 8-12 2 6-2 12-8 12Z" fill="#7bae7f" {...stroke} strokeWidth={2} />,
    <rect key="c" x="21" y="9" width="8" height="13" rx="3" fill="#f6c84c" {...stroke} strokeWidth={2} />,
    <circle key="d" cx="35" cy="19" r="4.5" fill="#e89b7a" {...stroke} strokeWidth={2} />,
  ];
  return (
    <Svg size={size}>
      {items.slice(0, level === 1 ? 2 : level === 2 ? 3 : 4)}
      <path d="M8 24h32l-3 16a3 3 0 0 1-3 2.5H14A3 3 0 0 1 11 40Z" fill="#e0a85a" {...stroke} />
      <path d="M14 30h20M15 36h18" fill="none" {...stroke} strokeWidth={1.6} />
      {level === 3 && <path d="M13 24c0-9 22-9 22 0" fill="none" {...stroke} />}
    </Svg>
  );
}

/** Bens da Loja de móveis: geladeira usada, cama simples e cama luxuosa. */
export function FurnitureIcon({ kind, size = 58 }: { kind: "fridge" | "bed" | "luxuryBed"; size?: number }) {
  if (kind === "fridge") {
    return (
      <Svg size={size}>
        <rect x="12" y="4" width="24" height="39" rx="5" fill="#f1e6c8" {...stroke} />
        <path d="M12 19h24M17 10v5M17 24v9" fill="none" {...stroke} />
        <path d="M14 43v2M34 43v2" fill="none" {...stroke} />
      </Svg>
    );
  }
  if (kind === "bed") {
    return (
      <Svg size={size}>
        <path d="M5 18v22M43 26v14" fill="none" {...stroke} strokeWidth={3.4} />
        <rect x="5" y="26" width="38" height="9" rx="3" fill="#7cc0e6" {...stroke} />
        <rect x="8" y="19" width="12" height="7" rx="3" fill="#fff6d8" {...stroke} />
        <path d="M5 35h38" fill="none" {...stroke} />
      </Svg>
    );
  }
  return (
    <Svg size={size}>
      <path d="M5 10c4-4 34-4 38 0v28" fill="#2f6b5c" {...stroke} />
      <rect x="5" y="25" width="38" height="12" rx="4" fill="#fff1cc" {...stroke} />
      <rect x="9" y="18" width="12" height="8" rx="3" fill="#fff6d8" {...stroke} />
      <rect x="25" y="18" width="12" height="8" rx="3" fill="#e8664f" {...stroke} />
      <path d="M5 33h38M10 37v5M38 37v5" fill="none" {...stroke} />
      <path d="M24 4l1.6 3.2 3.4.5-2.5 2.4.6 3.4-3.1-1.6-3.1 1.6.6-3.4L19 7.7l3.4-.5Z" fill="#f2b632" {...stroke} strokeWidth={1.4} />
    </Svg>
  );
}

/** Ícones de transporte: a pé, ônibus, carro e bilhete (traço grosso, cores do jogo). */
export function TransportIcon({ kind, size = 28 }: { kind: "foot" | "bus" | "car" | "ticket" | "pass"; size?: number }) {
  if (kind === "pass") {
    return (
      <Svg size={size}>
        <rect x="5" y="9" width="38" height="30" rx="6" fill="#9ccfee" {...stroke} />
        <path d="M5 18h38" fill="none" {...stroke} />
        <circle cx="15" cy="29" r="4.5" fill="#fff6d8" {...stroke} strokeWidth={2} />
        <path d="M24 26h13M24 32h9" fill="none" {...stroke} strokeWidth={2} />
      </Svg>
    );
  }
  if (kind === "foot") {
    return (
      <Svg size={size}>
        <path d="M17 6c5-1 9 3 9 9 0 5-2 8-2 12v4H14v-3c0-5-4-8-4-14 0-4 3-7 7-8Z" fill="#f4c9a0" {...stroke} />
        <path d="M14 31h12v4a4 4 0 0 1-4 4h-8Z" fill="#e8664f" {...stroke} />
        <path d="M32 18c4 0 7 3 7 7 0 4-2 6-2 10v3H29v-3c0-3-2-5-2-9" fill="#f4c9a0" {...stroke} />
      </Svg>
    );
  }
  if (kind === "bus") {
    return (
      <Svg size={size}>
        <rect x="6" y="8" width="36" height="28" rx="7" fill="#3f8fc4" {...stroke} />
        <rect x="10" y="13" width="28" height="11" rx="3" fill="#d6f2f6" {...stroke} strokeWidth={2} />
        <path d="M24 13v11M6 30h36" fill="none" {...stroke} strokeWidth={2} />
        <circle cx="15" cy="38" r="4" fill="#fff1cc" {...stroke} />
        <circle cx="33" cy="38" r="4" fill="#fff1cc" {...stroke} />
      </Svg>
    );
  }
  if (kind === "car") {
    return (
      <Svg size={size}>
        <path d="M5 30c0-4 2-6 5-7l4-9c1-2 3-3 5-3h10c2 0 4 1 5 3l4 9c3 1 5 3 5 7v4H5Z" fill="#e8664f" {...stroke} />
        <path d="M16 14h16l3 8H13Z" fill="#d6f2f6" {...stroke} strokeWidth={2} />
        <circle cx="14" cy="35" r="5" fill="#fff1cc" {...stroke} />
        <circle cx="34" cy="35" r="5" fill="#fff1cc" {...stroke} />
      </Svg>
    );
  }
  return (
    <Svg size={size}>
      <path d="M5 14h38v7a3.5 3.5 0 0 0 0 7v7H5v-7a3.5 3.5 0 0 0 0-7Z" fill="#f6c84c" {...stroke} />
      <path d="M31 14v21" fill="none" {...stroke} strokeDasharray="3 3" strokeWidth={2} />
      <path d="M12 22h12M12 28h8" fill="none" {...stroke} strokeWidth={2} />
    </Svg>
  );
}

const glyphs: Record<string, ReactNode> = {
  banco: (
    <>
      <path d="M4 18 24 6l20 12Z" fill="#f6c84c" {...stroke} />
      <path d="M10 22v14M19 22v14M29 22v14M38 22v14" fill="none" {...stroke} strokeWidth={4} />
      <rect x="5" y="38" width="38" height="6" rx="2" fill="#fff1cc" {...stroke} />
    </>
  ),
  revenda: (
    <>
      <path d="M5 30c0-4 2-6 5-7l4-9c1-2 3-3 5-3h10c2 0 4 1 5 3l4 9c3 1 5 3 5 7v4H5Z" fill="#e8664f" {...stroke} />
      <path d="M16 14h16l3 8H13Z" fill="#d6f2f6" {...stroke} strokeWidth={2} />
      <circle cx="14" cy="35" r="5" fill="#fff1cc" {...stroke} />
      <circle cx="34" cy="35" r="5" fill="#fff1cc" {...stroke} />
    </>
  ),
  shopping: (
    <>
      <path d="M8 24c0-6 4-9 10-9h12c6 0 10 3 10 9v6H8Z" fill="#e8664f" {...stroke} />
      <rect x="6" y="28" width="36" height="9" rx="3" fill="#f6c84c" {...stroke} />
      <path d="M12 37v5M36 37v5" fill="none" {...stroke} />
      <path d="M33 8c0-2 4-2 4 0l1 7h-6Z" fill="#fff6d8" {...stroke} strokeWidth={1.8} />
    </>
  ),
  home: (
    <>
      <path d="M6 24 24 8l18 16v18H6Z" fill="#fff1cc" {...stroke} />
      <path d="M20 42V30h8v12" fill="#e8664f" {...stroke} />
    </>
  ),
  cobertura: (
    <>
      <rect x="9" y="20" width="30" height="22" rx="3" fill="#fff1cc" {...stroke} />
      <path d="M9 20c0-9 30-9 30 0" fill="#7cd0c0" {...stroke} />
      <path d="M24 4l2.5 5 5.5.8-4 3.9 1 5.5-5-2.7-5 2.7 1-5.5-4-3.9 5.5-.8Z" fill="#f2b632" {...stroke} strokeWidth={1.8} />
    </>
  ),
  mercado: (
    <>
      <path d="M4 10h7l5 22h20l5-16H14" fill="#fff1cc" {...stroke} />
      <circle cx="19" cy="39" r="3.5" fill="#e8664f" {...stroke} />
      <circle cx="33" cy="39" r="3.5" fill="#e8664f" {...stroke} />
    </>
  ),
  fastfood: (
    <>
      <path d="M8 22c0-10 32-10 32 0Z" fill="#e0a85a" {...stroke} />
      <path d="M6 28h36l-3 4H9Z" fill="#7bae7f" {...stroke} />
      <path d="M9 32h30c0 6-4 9-8 9H17c-4 0-8-3-8-9Z" fill="#e0a85a" {...stroke} />
    </>
  ),
  academia: (
    <>
      <path d="M14 24h20" fill="none" {...stroke} strokeWidth={4} />
      <rect x="6" y="16" width="8" height="16" rx="2" fill="#3f8fc4" {...stroke} />
      <rect x="34" y="16" width="8" height="16" rx="2" fill="#3f8fc4" {...stroke} />
    </>
  ),
  parque: (
    <>
      <path d="M24 44V26" fill="none" {...stroke} />
      <path d="M24 28c-14 2-18-10-10-18 4-4 9-3 10 0 1-3 6-4 10 0 8 8 4 20-10 18Z" fill="#7bae7f" {...stroke} />
    </>
  ),
  universidade: (
    <>
      <path d="M4 18 24 8l20 10-20 10Z" fill="#3f8fc4" {...stroke} />
      <path d="M12 24v9c0 3 5 6 12 6s12-3 12-6v-9" fill="#7cc0e6" {...stroke} />
    </>
  ),
  centro_cultural: (
    <>
      <path d="M8 10h32v14c0 10-7 16-16 16S8 34 8 24Z" fill="#ffd45e" {...stroke} />
      <path d="M16 20h4M28 20h4M17 29c3 4 11 4 14 0" fill="none" {...stroke} />
    </>
  ),
  agencia: (
    <>
      <rect x="5" y="14" width="38" height="26" rx="4" fill="#e0a85a" {...stroke} />
      <path d="M17 14v-4h14v4M5 26h38" fill="none" {...stroke} />
    </>
  ),
  cinema: (
    <>
      <rect x="5" y="14" width="38" height="24" rx="4" fill="#e8664f" {...stroke} />
      <path d="M20 21v10l9-5Z" fill="#fff6d8" {...stroke} strokeWidth={2} />
    </>
  ),
  terminal: (
    <>
      <rect x="6" y="9" width="36" height="26" rx="6" fill="#3f8fc4" {...stroke} />
      <path d="M6 23h36M14 9v8" fill="none" {...stroke} />
      <circle cx="15" cy="39" r="3.5" fill="#fff1cc" {...stroke} />
      <circle cx="33" cy="39" r="3.5" fill="#fff1cc" {...stroke} />
    </>
  ),
  clinica: (
    <>
      <rect x="6" y="6" width="36" height="36" rx="8" fill="#fff6d8" {...stroke} />
      <path d="M24 14v20M14 24h20" fill="none" stroke="#e8664f" strokeWidth="6" strokeLinecap="round" />
    </>
  ),
  padaria: (
    <>
      <path d="M6 30c0-12 10-18 18-18s18 6 18 18c0 6-4 8-8 8H14c-4 0-8-2-8-8Z" fill="#e0a85a" {...stroke} />
      <path d="M16 20l-2 8M24 17v10M32 20l2 8" fill="none" {...stroke} strokeWidth={2} />
    </>
  ),
  cafe: (
    <>
      <path d="M8 16h26v12c0 7-5 12-13 12S8 35 8 28Z" fill="#fff1cc" {...stroke} />
      <path d="M34 20h3a5 5 0 0 1 0 10h-3M15 8c-2 3 2 4 0 7M23 8c-2 3 2 4 0 7" fill="none" {...stroke} />
    </>
  ),
  barbearia: (
    <>
      <circle cx="15" cy="34" r="6" fill="#e8664f" {...stroke} />
      <circle cx="33" cy="34" r="6" fill="#e8664f" {...stroke} />
      <path d="M19 30 36 8M29 30 12 8" fill="none" {...stroke} />
    </>
  ),
  floricultura: (
    <>
      <path d="M24 44V24" fill="none" {...stroke} />
      <circle cx="24" cy="15" r="4" fill="#ffd45e" {...stroke} />
      <path d="M24 11c-1-6-8-6-8-1s5 5 8 1ZM24 11c1-6 8-6 8-1s-5 5-8 1ZM20 17c-6 0-7 7-1 7s5-5 1-7ZM28 17c6 0 7 7 1 7s-5-5-1-7Z" fill="#e8664f" {...stroke} strokeWidth={1.8} />
      <path d="M14 36h20l-3 8H17Z" fill="#e0a85a" {...stroke} />
    </>
  ),
  livraria: (
    <>
      <rect x="7" y="8" width="10" height="32" rx="2" fill="#3f8fc4" {...stroke} />
      <rect x="19" y="12" width="10" height="28" rx="2" fill="#e8664f" {...stroke} />
      <path d="m31 14 9-2 4 26-9 2Z" fill="#f6c84c" {...stroke} />
    </>
  ),
  lavanderia: (
    <>
      <rect x="8" y="6" width="32" height="36" rx="6" fill="#fff6d8" {...stroke} />
      <circle cx="24" cy="27" r="9" fill="#7cc0e6" {...stroke} />
      <path d="M14 13h4M22 13h4" fill="none" {...stroke} />
    </>
  ),
};

/** Glifo original de cada destino (cabeçalho do menu e destaque quando não há arte de interior). */
export function PlaceGlyph({ id, size = 40 }: { id: string; size?: number }) {
  return <Svg size={size}>{glyphs[id] ?? glyphs.mercado}</Svg>;
}
