import { useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import { PIN_SIZE } from "../../viewkit/town";
import type { PinCategory } from "../../viewkit/town";
import { placeChip, visibleChips } from "../../viewkit/pins";
import type { MapStageHandle } from "./MapStage";

// Pinos por categoria (um por lugar) e o chip com o nome, que só aparece no pino ativo (toque, mouse, foco, seleção ou
// destino da viagem). O pino fica no espaço do mapa; o chip fica no espaço da tela, para poder inverter e respeitar
// as bordas.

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

/** Chips com o nome dos pinos ativos, posicionados a cada movimento da câmera. */
export function PinChips({
  stage,
  items,
  selectedId,
  phone,
  width,
  height,
}: {
  stage: RefObject<MapStageHandle | null>;
  items: readonly ChipItem[];
  selectedId: string | null;
  phone: boolean;
  width: number;
  height: number;
}) {
  const refs = useRef(new Map<string, HTMLSpanElement>());
  useLayoutEffect(() => {
    const cam = stage.current;
    if (!cam || items.length === 0) return;
    return cam.subscribe((v) => {
      const points = items.map((i) => ({ id: i.id, x: i.x * v.s + v.x, y: i.y * v.s + v.y }));
      const keep = new Set(visibleChips(points, selectedId, PIN_SIZE.collide));
      for (const p of points) {
        const el = refs.current.get(p.id);
        if (!el) continue;
        el.hidden = !keep.has(p.id);
        if (el.hidden) continue;
        const at = placeChip({
          tipX: p.x,
          tipY: p.y,
          pinHeight: pinHeight(phone, p.id === selectedId),
          width: el.offsetWidth,
          height: el.offsetHeight,
          viewWidth: width,
          viewHeight: height,
        });
        el.style.transform = `translate(${Math.round(at.left)}px, ${Math.round(at.top)}px)`;
        el.dataset.below = at.below ? "true" : "false";
      }
    });
  }, [stage, items, selectedId, phone, width, height]);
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
