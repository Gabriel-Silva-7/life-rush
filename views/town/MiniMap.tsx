import { useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import { visibleRect } from "../../viewkit/camera";
import { MAP_SIZE } from "../../viewkit/mapStage";
import { MINIMAP, doorPoint } from "../../viewkit/town";
import type { MapStageHandle } from "./MapStage";
import mini from "../../src/assets/town/minimapa/litoral-mini-192x108.webp";

// Mini-mapa (só no celular): a miniatura da cidade entre a placa e os contornos da moldura, o retângulo da área visível
// (acompanha a câmera e o zoom) e um ponto por jogador. Tocar leva a câmera até o ponto tocado.

export interface MiniMapPlayer {
  readonly index: number;
  readonly name: string;
  readonly placeId: string;
  readonly self: boolean;
}

const [W, H] = MINIMAP.size;
const kx = W / MAP_SIZE.width;
const ky = H / MAP_SIZE.height;

export function MiniMap({ stage, players, width, height }: { stage: RefObject<MapStageHandle | null>; players: readonly MiniMapPlayer[]; width: number; height: number }) {
  const visor = useRef<SVGRectElement>(null);
  const shade = useRef<SVGRectElement>(null);

  useLayoutEffect(() => {
    const cam = stage.current;
    if (!cam) return;
    return cam.subscribe((v) => {
      const r = visibleRect({ view: { width, height }, world: MAP_SIZE }, v);
      for (const el of [visor.current, shade.current]) {
        if (!el) continue;
        el.setAttribute("x", (r.x * kx + 1).toFixed(2));
        el.setAttribute("y", (r.y * ky + 1).toFixed(2));
        el.setAttribute("width", Math.max(4, r.width * kx - 2).toFixed(2));
        el.setAttribute("height", Math.max(4, r.height * ky - 2).toFixed(2));
      }
    });
  }, [stage, width, height]);

  return (
    <button
      type="button"
      className="town-minimap"
      aria-label="Mini-mapa: tocar leva a câmera até o ponto tocado"
      onClick={(e) => {
        const box = e.currentTarget.querySelector(".town-minimap-map > rect")!.getBoundingClientRect();
        if (box.width === 0) return;
        const x = ((e.clientX - box.left) / box.width) * MAP_SIZE.width;
        const y = ((e.clientY - box.top) / box.height) * MAP_SIZE.height;
        stage.current?.focus(Math.min(MAP_SIZE.width, Math.max(0, x)), Math.min(MAP_SIZE.height, Math.max(0, y)), { animate: true });
      }}
    >
      <svg className="town-minimap-svg" viewBox={`0 0 ${W + 8} ${H + 8}`} aria-hidden="true" focusable="false">
        <defs>
          <clipPath id="town-minimap-clip">
            <rect width={W} height={H} rx="6.5" />
          </clipPath>
        </defs>
        {/* Placa da moldura (embaixo da miniatura). */}
        <rect x="2" y="5" width={W + 4} height={H + 1} rx="9" fill="#EBD8A7" />
        <g className="town-minimap-map" transform="translate(4 4)" clipPath="url(#town-minimap-clip)">
          <rect width={W} height={H} fill="none" />
          <image href={mini} width={W} height={H} preserveAspectRatio="none" />
        {/* Área visível: o mesmo desenho do visor da arte, redimensionado pelo código. */}
        <rect ref={shade} rx="3" fill="#FFF4E0" fillOpacity=".18" stroke="#FFF4E0" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        <rect ref={visor} rx="3" fill="none" stroke="#4A3B35" strokeWidth="1" strokeDasharray="3 2" opacity=".8" vectorEffect="non-scaling-stroke" />
        {players.map((p) => {
          const at = doorPoint(p.placeId);
          // Jogadores no mesmo lugar ficam lado a lado, sem um esconder o outro.
          const same = players.filter((q) => q.placeId === p.placeId);
          const nth = same.indexOf(p);
          const dx = (nth - (same.length - 1) / 2) * 4;
          return (
            <circle
              key={p.index}
              data-player={p.index}
              cx={at.x * kx + dx}
              cy={at.y * ky}
              r={2.5}
              fill={MINIMAP.playerColors[p.index % MINIMAP.playerColors.length]}
              stroke="#4A3B35"
              strokeWidth="1"
            />
          );
        })}
        </g>
        {/* Contornos da moldura (por cima da miniatura). */}
        <rect x="2" y="2" width={W + 4} height={H + 1} rx="9" fill="none" stroke="#4A3B35" strokeWidth="3" />
        <rect x="5" y="5" width={W - 2} height={H - 5} rx="6.5" fill="none" stroke="#FFF4E0" strokeWidth="1.5" opacity=".7" />
      </svg>
    </button>
  );
}
