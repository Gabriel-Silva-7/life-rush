// Geometria do relógio da semana: as fatias do círculo (horas já gastas, caminhada e ação da prévia, horas que sobram)
// e o caminho SVG de cada uma. TS puro e testado; o desenho em si fica em views/town/WeekClock.tsx.
import { weekHours } from "./hours";
import type { HoursPreview } from "./hours";

export type SliceKind = "spent" | "walk" | "action" | "left";

/** Uma fatia, em horas contadas a partir do topo (0 h) e no sentido horário. */
export interface ClockSlice {
  readonly kind: SliceKind;
  readonly from: number;
  readonly to: number;
}

export interface ClockModel {
  readonly total: number;
  /** Horas que restam (já limitadas ao círculo). */
  readonly left: number;
  /** Fatias em ordem, sem as vazias: gastas, caminhada, ação e o que sobra. */
  readonly slices: readonly ClockSlice[];
  /** Horas da prévia que não cabem (a fatia da prévia vai só até onde há horas). */
  readonly missing: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * Fatias do relógio para `left` horas restantes e, opcionalmente, a prévia de uma ação. A prévia começa onde as horas
 * gastas acabam: primeiro a caminhada, depois a ação. O que não cabe nas horas restantes não é desenhado (vira `missing`).
 */
export function clockModel(left: number, preview: Pick<HoursPreview, "walk" | "action"> | null = null, total: number = weekHours): ClockModel {
  const remaining = clamp(Math.round(left), 0, total);
  const spent = total - remaining;
  const walk = Math.min(Math.max(preview?.walk ?? 0, 0), remaining);
  const action = Math.min(Math.max(preview?.action ?? 0, 0), remaining - walk);
  const missing = Math.max(0, (preview?.walk ?? 0) + (preview?.action ?? 0) - remaining);
  const edges: readonly [SliceKind, number][] = [
    ["spent", spent],
    ["walk", walk],
    ["action", action],
    ["left", remaining - walk - action],
  ];
  const slices: ClockSlice[] = [];
  let from = 0;
  for (const [kind, hours] of edges) {
    if (hours > 0) slices.push({ kind, from, to: from + hours });
    from += hours;
  }
  return { total, left: remaining, slices, missing };
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Caminho SVG de uma fatia de pizza (centro, raio `r`), de `from` a `to` horas de um círculo de `total` horas. */
export function slicePath(from: number, to: number, total: number = weekHours, r = 46, cx = 50, cy = 50): string {
  const span = to - from;
  if (span <= 0 || total <= 0) return "";
  if (span >= total) return `M${cx} ${round(cy - r)}A${r} ${r} 0 1 1 ${cx} ${round(cy + r)}A${r} ${r} 0 1 1 ${cx} ${round(cy - r)}Z`;
  const point = (hours: number) => {
    const angle = (hours / total) * Math.PI * 2 - Math.PI / 2;
    return `${round(cx + r * Math.cos(angle))} ${round(cy + r * Math.sin(angle))}`;
  };
  return `M${cx} ${cy}L${point(from)}A${r} ${r} 0 ${span / total > 0.5 ? 1 : 0} 1 ${point(to)}Z`;
}
