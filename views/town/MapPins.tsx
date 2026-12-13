import { useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import { PIN_SIZE } from "../../viewkit/town";
import type { PinCategory } from "../../viewkit/town";
import { fitChip } from "../../viewkit/pins";
import type { ChipBox } from "../../viewkit/pins";
import type { MapStageHandle } from "./MapStage";

// O pino fica no espaço do mapa. O nome fica no espaço da tela, para respeitar as bordas e os peões.

const files = import.meta.glob<string>("../../src/assets/town/pins/*.svg", { eager: true, query: "?url", import: "default" });
const url = (name: string) => files[`../../src/assets/town/pins/${name}.svg`];

export const pinUrl = (category: PinCategory) => url(`pin-${category}`);
export const ringUrl = () => url("pin-selecao");

/** Altura do pino na tela (o chip fica acima dela). */
export function pinHeight(phone: boolean, selected: boolean): number {
  const h = (phone ? PIN_SIZE.phone : PIN_SIZE.desktop)[1];
  return selected ? h * 1.15 : h;
}

export interface ChipItem {
  readonly id: string;
  readonly label: string;
  /** Ponta do pino (pixels da imagem). */
  readonly x: number;
  readonly y: number;
}

/** Nomes dos lugares, posicionados a cada movimento da câmera. */
export function PinChips({
  stage,
  town,
  items,
  selectedId,
  phone,
  width,
  height,
}: {
  stage: RefObject<MapStageHandle | null>;
  town: RefObject<HTMLDivElement | null>;
  items: readonly ChipItem[];
  selectedId: string | null;
  phone: boolean;
  width: number;
  height: number;
}) {
  const refs = useRef(new Map<string, HTMLSpanElement>());
  useLayoutEffect(() => {
    const cam = stage.current;
    const root = town.current;
    if (!cam || !root || items.length === 0) return;
    const ordered = [...items].sort((a, b) => Number(b.id === selectedId) - Number(a.id === selectedId));
    const pawns = root.querySelectorAll(
      ".actor-pawn:not([data-hidden]) :is(.actor-pawn-art, .actor-pawn-face, .actor-crown, .actor-order, .actor-name)",
    );
    const controls = root.closest(".proto")?.querySelectorAll(
      ".town-banner, .town-minimap, .town-status, .hud-rivals, .hud-dock, .first-week-guide",
    );
    const layout = (v: ReturnType<MapStageHandle["view"]>) => {
      const area = root.getBoundingClientRect();
      const occupied: ChipBox[] = [];
      for (const el of [...pawns, ...controls ?? []]) {
        const { left, top, right, bottom, width: w, height: h } = el.getBoundingClientRect();
        if (w === 0 || h === 0 || getComputedStyle(el).visibility === "hidden") continue;
        occupied.push({ left: left - area.left, top: top - area.top, right: right - area.left, bottom: bottom - area.top });
      }
      const points = ordered.map((i) => ({
        ...i,
        x: i.x * v.s + v.x,
        y: i.y * v.s + v.y,
        pinHeight: pinHeight(phone, i.id === selectedId),
      }));
      for (const p of points) {
        const halfWidth = (phone ? PIN_SIZE.phone : PIN_SIZE.desktop)[0] * (p.id === selectedId ? 1.15 : 1) / 2;
        occupied.push({ left: p.x - halfWidth, right: p.x + halfWidth, top: p.y - p.pinHeight, bottom: p.y });
      }
      for (const p of points) {
        const el = refs.current.get(p.id);
        if (!el) continue;
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        const at = p.x >= 0 && p.x <= width && p.y >= 0 && p.y - p.pinHeight <= height
          ? fitChip({ tipX: p.x, tipY: p.y, pinHeight: p.pinHeight, width: w, height: h, viewWidth: width, viewHeight: height }, occupied)
          : undefined;
        el.toggleAttribute("data-placed", at !== undefined);
        if (!at) continue;
        occupied.push({ left: at.left, top: at.top, right: at.left + w, bottom: at.top + h + 2 });
        el.style.transform = `translate(${at.left}px, ${at.top}px)`;
      }
    };
    const unsubscribe = cam.subscribe(layout);
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(() => layout(cam.view()));
    for (const el of [...refs.current.values(), ...controls ?? []]) observer?.observe(el);
    return () => {
      observer?.disconnect();
      unsubscribe();
    };
  }, [stage, town, items, selectedId, phone, width, height]);
  return (
    <div className="town-chips" aria-hidden="true">
      {items.map((i) => (
        <span
          key={i.id}
          className="town-chip"
          data-chip={i.id}
          ref={(el) => {
            if (el) refs.current.set(i.id, el);
            else refs.current.delete(i.id);
          }}
        >
          {i.label}
        </span>
      ))}
    </div>
  );
}
