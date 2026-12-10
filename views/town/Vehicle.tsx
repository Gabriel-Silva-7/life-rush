// Cabine do elevador da torre (viagem entre lugares do mesmo prédio). Desenho simples e original, com o contorno escuro
// e a sombra de contato no próprio desenho; a rota e o tempo ficam em `TownView`. Ônibus e carro usam a arte da pasta
// src/assets/town/atores/veiculos (views/town/Actors.tsx).

const ink = "#3b2a20";
const outline = { stroke: ink, strokeWidth: 2.4, strokeLinejoin: "round" as const, strokeLinecap: "round" as const };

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
