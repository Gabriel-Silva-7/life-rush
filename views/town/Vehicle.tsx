import { forwardRef, useImperativeHandle, useRef } from "react";
import { VEHICLE_SIZE } from "../../viewkit/town";

// Veículos da viagem de ônibus e de carro, e a cabine do elevador da torre. Desenhos simples e originais, em vista
// lateral e de frente para a direita: o contorno escuro e a sombra de contato seguem o estilo do boneco. Cada um é um
// componente pequeno que só desenha (a rota, o tempo e o espelhamento ficam em `TownView`); para usar a arte final,
// troque o miolo de `BusSprite`, `CarSprite` ou `LiftCabin` mantendo o tamanho (`VEHICLE_SIZE` em content/town.json) e a
// origem: pés no ponto (0, 0), centro do veículo em x = 0.

const ink = "#3b2a20";
const outline = { stroke: ink, strokeWidth: 2.4, strokeLinejoin: "round" as const, strokeLinecap: "round" as const };

export type VehicleKind = "bus" | "car";

function Wheel({ cx, r }: { cx: number; r: number }) {
  return (
    <g>
      <circle cx={cx} cy={-r} r={r} fill={ink} />
      <circle cx={cx} cy={-r} r={r * 0.45} fill="#d9cdb8" />
    </g>
  );
}

/** Ônibus de linha: corpo coral, faixa de janelas e duas rodas. */
export function BusSprite({ width, height }: { width: number; height: number }) {
  const w = width / 2;
  const wheel = height * 0.17;
  const top = -height;
  const base = -wheel * 1.2;
  const windows = 4;
  const gap = (width - 24) / windows;
  return (
    <g data-sprite="bus">
      <ellipse cx="0" cy="1" rx={w * 0.95} ry="4.5" fill={ink} opacity="0.28" />
      <rect x={-w} y={top} width={width} height={height + base} rx="8" fill="#e8664f" {...outline} />
      <rect x={-w + 3} y={top + height * 0.12} width={width - 6} height={height * 0.38} rx="4" fill="#fff6d8" opacity="0.18" />
      {Array.from({ length: windows }, (_, i) => (
        <rect key={i} x={-w + 8 + i * gap} y={top + height * 0.16} width={gap - 4} height={height * 0.3} rx="3" fill="#fff6d8" stroke={ink} strokeWidth="1.6" />
      ))}
      <path d={`M${-w + 3} ${top + height * 0.62} H${w - 3}`} stroke="#fff6d8" strokeWidth="3" strokeLinecap="round" />
      <rect x={w - 7} y={top + height * 0.64} width="5" height="6" rx="2" fill="#f2b632" stroke={ink} strokeWidth="1.2" />
      <Wheel cx={-w * 0.55} r={wheel} />
      <Wheel cx={w * 0.55} r={wheel} />
    </g>
  );
}

/** Carro pequeno: corpo dourado, cabine de vidro e duas rodas. */
export function CarSprite({ width, height }: { width: number; height: number }) {
  const w = width / 2;
  const wheel = height * 0.2;
  const top = -height;
  return (
    <g data-sprite="car">
      <ellipse cx="0" cy="1" rx={w * 0.95} ry="4" fill={ink} opacity="0.28" />
      <path
        d={`M${-w} ${-wheel * 1.3} V${top + height * 0.5} Q${-w} ${top + height * 0.42} ${-w + 8} ${top + height * 0.42} L${-w * 0.45} ${top + height * 0.4} L${-w * 0.2} ${top} H${w * 0.35} L${w * 0.62} ${top + height * 0.42} Q${w} ${top + height * 0.46} ${w} ${top + height * 0.62} V${-wheel * 1.3} Z`}
        fill="#f2b632"
        {...outline}
      />
      <path d={`M${-w * 0.36} ${top + height * 0.4} L${-w * 0.16} ${top + height * 0.1} H${w * 0.3} L${w * 0.5} ${top + height * 0.4} Z`} fill="#fff6d8" stroke={ink} strokeWidth="1.6" strokeLinejoin="round" />
      <path d={`M${w * 0.07} ${top + height * 0.1} V${top + height * 0.4}`} stroke={ink} strokeWidth="1.6" />
      <Wheel cx={-w * 0.52} r={wheel} />
      <Wheel cx={w * 0.52} r={wheel} />
    </g>
  );
}

export interface VehicleHandle {
  /** Posição (pés), direção horizontal e inclinação em graus. */
  setPose(x: number, y: number, dx: number, tilt: number, bob: number): void;
}

/** O ônibus ou o carro da viagem, espelhado conforme o sentido da rua. */
export const Vehicle = forwardRef<VehicleHandle, { kind: VehicleKind }>(function Vehicle({ kind }, ref) {
  const root = useRef<SVGGElement>(null);
  const flip = useRef<SVGGElement>(null);
  const facing = useRef(1);
  const { width, height } = VEHICLE_SIZE[kind];
  useImperativeHandle(ref, () => ({
    setPose(x, y, dx, tilt, bob) {
      root.current?.setAttribute("transform", `translate(${x.toFixed(2)} ${(y - bob).toFixed(2)})`);
      if (Math.abs(dx) > 0.2) facing.current = dx < 0 ? -1 : 1;
      flip.current?.setAttribute("transform", `rotate(${(tilt * facing.current).toFixed(2)}) scale(${facing.current} 1)`);
    },
  }));
  return (
    <g ref={root} className="town-vehicle" data-vehicle={kind}>
      <g ref={flip}>{kind === "bus" ? <BusSprite width={width} height={height} /> : <CarSprite width={width} height={height} />}</g>
    </g>
  );
});

/** Cabine do elevador da torre, com a silhueta do boneco dentro, de `from` até `to` pela fachada. */
export function LiftCabin({ width, height, x, y, kind = "lift" }: { width: number; height: number; x: number; y: number; kind?: string }) {
  return (
    <g className="town-lift" data-lift={kind} transform={`translate(${x} ${y})`}>
      <rect x={-width / 2 - 4} y={-height - 4} width={width + 8} height={height + 8} rx="8" fill="#3b2a20" opacity="0.28" />
      <rect x={-width / 2} y={-height} width={width} height={height} rx="6" fill="#fff6d8" {...outline} strokeWidth="2" />
      <path d={`M0 ${-height} V0`} stroke={ink} strokeWidth="1.4" opacity="0.5" />
      <circle cx="0" cy={-height * 0.62} r={height * 0.14} fill="#f2c6a0" stroke={ink} strokeWidth="1.6" />
      <path d={`M${-width * 0.26} ${-3} Q0 ${-height * 0.55} ${width * 0.26} ${-3} Z`} fill="#e8664f" stroke={ink} strokeWidth="1.6" strokeLinejoin="round" />
    </g>
  );
}
