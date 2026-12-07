import type { ReactNode } from "react";
import type { FeedbackGlyph } from "../../viewkit/feedback";

// Desenhos originais dos efeitos de ação (traço grosso na cor da tinta, como os ícones do HUD).
const INK = "#3b2a20";
const GOLD = "#f6c84c";
const stroke = { stroke: INK, strokeWidth: 3, strokeLinejoin: "round", strokeLinecap: "round" } as const;

function Svg({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 48 48" width="56" height="56" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

function Coin({ x, y, r = 8 }: { x: number; y: number; r?: number }) {
  return (
    <>
      <circle cx={x} cy={y} r={r} fill={GOLD} {...stroke} strokeWidth={2.6} />
      <path d={`M${x} ${y - r / 2.2}v${r / 1.1}`} fill="none" {...stroke} strokeWidth={2.2} />
    </>
  );
}

function Safe({ arrow }: { arrow: "in" | "out" }) {
  return (
    <Svg>
      <rect x="6" y="14" width="30" height="28" rx="4" fill="#9fb4c0" {...stroke} />
      <circle cx="21" cy="28" r="6" fill="#dfe8ec" {...stroke} strokeWidth={2.6} />
      <path d="M21 28l3-3" fill="none" {...stroke} strokeWidth={2.4} />
      <Coin x={40} y={arrow === "in" ? 10 : 30} r={6} />
      <path d={arrow === "in" ? "M40 18v8M37 23l3 3 3-3" : "M40 22v-8M37 17l3-3 3 3"} fill="none" stroke="#2f7d4f" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/** Desenho de um efeito. `text` é o selo escrito (zzz, PAGO), quando o efeito tem um. */
export function FeedbackGlyphArt({ glyph, text }: { glyph: FeedbackGlyph; text?: string }) {
  switch (glyph) {
    case "coins":
      return (
        <Svg>
          <rect x="4" y="26" width="30" height="16" rx="3" fill="#d9a066" {...stroke} />
          <rect x="9" y="30" width="14" height="5" rx="1.5" fill="#fff6d8" {...stroke} strokeWidth={2.2} />
          <Coin x={36} y={14} />
          <Coin x={24} y={10} r={6} />
        </Svg>
      );
    case "briefcase":
      return (
        <Svg>
          <rect x="5" y="15" width="38" height="25" rx="5" fill="#d9a066" {...stroke} />
          <path d="M17 15v-4a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v4M5 26h38" fill="none" {...stroke} />
        </Svg>
      );
    case "bite":
      return (
        <Svg>
          <path d="M8 26a16 12 0 0 1 32 0Z" fill="#e8a33d" {...stroke} />
          <rect x="7" y="27" width="34" height="6" rx="3" fill="#6fae4f" {...stroke} strokeWidth={2.4} />
          <path d="M8 34h32v4a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4Z" fill="#e8a33d" {...stroke} />
          <circle cx="40" cy="22" r="7" fill="#fff" stroke="none" />
          <circle cx="41" cy="31" r="5" fill="#fff" stroke="none" />
        </Svg>
      );
    case "page":
      return (
        <Svg>
          <path d="M24 12c-5-3-11-3-18-1v28c7-2 13-2 18 1Z" fill="#fff6d8" {...stroke} />
          <path d="M24 12c5-3 11-3 18-1v28c-7-2-13-2-18 1Z" fill="#fff6d8" {...stroke} />
          <path className="fx-page-flip" d="M24 12c4-4 9-6 13-6l-2 28c-4 0-8 2-11 6Z" fill="#cfe3f0" {...stroke} strokeWidth={2.4} />
        </Svg>
      );
    case "confetti":
      return (
        <span className="fx-confetti" aria-hidden="true">
          {Array.from({ length: 10 }, (_, index) => (
            <i key={index} style={{ ["--i" as string]: index }} />
          ))}
        </span>
      );
    case "zzz":
      return <span className="fx-word fx-zzz" aria-hidden="true">{text ?? "zzz"}</span>;
    case "bag":
      return (
        <Svg>
          <path d="M9 17h30l-3 25H12Z" fill="#e8664f" {...stroke} />
          <path d="M17 20v-6a7 7 0 0 1 14 0v6" fill="none" {...stroke} />
          <Coin x={40} y={10} r={6} />
        </Svg>
      );
    case "key":
      return (
        <Svg>
          <circle cx="15" cy="24" r="9" fill={GOLD} {...stroke} />
          <circle cx="15" cy="24" r="3" fill="#fff6d8" {...stroke} strokeWidth={2.2} />
          <path d="M24 24h18M36 24v6M41 24v5" fill="none" {...stroke} />
        </Svg>
      );
    case "vaultIn":
      return <Safe arrow="in" />;
    case "vaultOut":
      return <Safe arrow="out" />;
    case "stamp":
      return <span className="fx-word fx-stamp" aria-hidden="true">{text ?? ""}</span>;
    case "spark":
      return (
        <Svg>
          <path d="M24 5l5 13 14 1-11 9 4 14-12-8-12 8 4-14-11-9 14-1Z" fill={GOLD} {...stroke} />
        </Svg>
      );
    case "shake":
      return null;
  }
}
