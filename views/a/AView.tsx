import { gsap } from "gsap";
import { memo, useEffect, useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
import type { StageProps } from "../../viewkit";
import { PlaceButtons } from "../../viewkit/PlaceButtons";
import {
  GROUND_THICKNESS,
  MAP_SIZE,
  SIN_E,
  SLAB,
  TREE,
  buildings,
  colorOf,
  depthOf,
  doorOf,
  facesOf,
  isBehind,
  isFacingCamera,
  lightFactor,
  mapEdges,
  mapNodes,
  mixColor,
  occluders,
  palette,
  pathLength,
  positionOnPath,
  project,
  shadeColor,
  trees,
  walkPath,
} from "../../viewkit/scene";
import type { BuildingModel, Face, Frame, Pt, Vec3 } from "../../viewkit/scene";
import { Stage } from "../../viewkit/Stage";
import { walkProgress } from "../../viewkit/walk";
import type { WalkAnim } from "../../viewkit/walk";
import { Character2D } from "./Character2D";
import type { Character2DHandle } from "./Character2D";
import "./a.css";

// Vista A: ilustração em aquarela sobre papel. Massas lavadas, contorno irregular, sombra azulada
// suave e grão só dentro das formas (filtro por objeto, nunca na tela inteira).

const pts = (list: readonly Pt[]) => list.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(" ");
const P = (x: number, y: number, h = 0) => project(x, y, h);
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const dist3 = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const proj = (v: Vec3) => P(v[0], v[1], v[2]);
const segment = (a: Vec3, b: Vec3) => {
  const p = proj(a);
  const q = proj(b);
  return `M${p.x.toFixed(3)} ${p.y.toFixed(3)}L${q.x.toFixed(3)} ${q.y.toFixed(3)}`;
};

const INK_SHADOW = "#7F8FB5";
const stroke = { strokeLinejoin: "round" as const, vectorEffect: "non-scaling-stroke" as const };

function washFill(base: string, normal: Vec3): string {
  const f = Math.min(1, lightFactor(normal) * 1.25);
  const shadowed = mixColor(base, INK_SHADOW, 0.38);
  const lit = mixColor(base, "#FFF3D6", 0.22);
  return mixColor(shadowed, lit, f);
}

function detailMarks(face: Face, fill: string, placeId: string, key: string): ReactNode {
  if (!face.detail || !face.quad) return null;
  const [a, b, c, d] = face.points;
  const mark = shadeColor(fill, 0.68);
  const width = dist3(a, b);
  const height = dist3(a, d);
  const paths: string[] = [];
  const bands: ReactNode[] = [];
  switch (face.detail) {
    case "shingles": {
      const rows = Math.max(3, Math.round(height / 0.32));
      for (let i = 1; i < rows; i++) paths.push(segment(lerp3(a, d, i / rows), lerp3(b, c, i / rows)));
      break;
    }
    case "bricks": {
      const rows = Math.max(3, Math.round(height / 0.34));
      for (let i = 1; i < rows; i++) {
        paths.push(segment(lerp3(a, d, i / rows), lerp3(b, c, i / rows)));
        const cols = Math.max(2, Math.round(width / 0.7));
        for (let k = 0; k < cols; k++) {
          const s = (k + (i % 2 ? 0.25 : 0.75)) / cols;
          paths.push(segment(lerp3(lerp3(a, b, s), lerp3(d, c, s), (i - 1) / rows), lerp3(lerp3(a, b, s), lerp3(d, c, s), i / rows)));
        }
      }
      break;
    }
    case "planks": {
      const cols = Math.max(3, Math.round(width / 0.42));
      for (let i = 1; i < cols; i++) paths.push(segment(lerp3(a, b, i / cols), lerp3(d, c, i / cols)));
      break;
    }
    case "panes":
      paths.push(segment(lerp3(a, d, 0.5), lerp3(b, c, 0.5)), segment(lerp3(a, b, 0.5), lerp3(d, c, 0.5)));
      break;
    case "stripes": {
      const cols = Math.max(4, Math.round(width / 0.35)) & ~1;
      for (let i = 0; i < cols; i += 2) {
        const s0 = i / cols;
        const s1 = (i + 1) / cols;
        const poly = [lerp3(a, b, s0), lerp3(a, b, s1), lerp3(d, c, s1), lerp3(d, c, s0)].map(proj);
        bands.push(<polygon key={`${key}-band-${i}`} points={pts(poly)} fill={colorOf("a", placeId, "accent")} opacity="0.92" />);
      }
      break;
    }
  }
  return (
    <>
      {bands}
      {paths.length > 0 && <path d={paths.join("")} fill="none" stroke={mark} strokeWidth="1" opacity="0.55" {...stroke} />}
    </>
  );
}

function BuildingArt({ building }: { building: BuildingModel }) {
  return (
    <>
      {building.volumes.map((volume, index) =>
        facesOf(volume)
          .filter((face) => isFacingCamera(face.normal))
          .map((face, faceIndex) => {
            const base = colorOf("a", building.placeId, face.role);
            const fill = washFill(base, face.normal);
            const key = `${index}-${faceIndex}`;
            return (
              <g key={key}>
                <polygon
                  points={pts(face.points.map(proj))}
                  fill={fill}
                  stroke={shadeColor(fill, 0.6)}
                  strokeWidth="1.3"
                  strokeOpacity="0.85"
                  {...stroke}
                />
                {detailMarks(face, fill, building.placeId, key)}
                {face.role === "glass" && (
                  <path d={segment(lerp3(face.points[0], face.points[3], 0.85), lerp3(face.points[1], face.points[2], 0.45))} stroke="#fff" strokeWidth="1.2" opacity="0.5" fill="none" {...stroke} />
                )}
              </g>
            );
          }),
      )}
    </>
  );
}

function footprint(b: BuildingModel, grow = 0): Pt[] {
  const { x0, y0, x1, y1 } = b.rect;
  return [P(x0 - grow, y0 - grow), P(x1 + grow, y0 - grow), P(x1 + grow, y1 + grow), P(x0 - grow, y1 + grow)];
}

const treeGreens = { dark: "#5E8E64", mid: "#7BAE7F", light: "#A8CDA3" };

function TreeArt({ index }: { index: number }) {
  const tree = trees[index];
  const s = tree.size;
  const r = TREE.canopyRadius * s;
  const base = P(tree.x, tree.y);
  const crown = P(tree.x, tree.y, TREE.trunkHeight * s + r * 0.95);
  const tilt = (index % 3) - 1;
  return (
    <>
      <rect x={base.x - 0.1 * s} y={crown.y} width={0.2 * s} height={base.y - crown.y} rx="0.05" fill={palette.madeira} stroke={shadeColor(palette.madeira, 0.7)} strokeWidth="1" {...stroke} />
      <circle cx={crown.x + 0.1 * tilt} cy={crown.y} r={r} fill={treeGreens.mid} stroke={shadeColor(treeGreens.dark, 0.8)} strokeWidth="1.3" {...stroke} />
      <circle cx={crown.x + r * 0.3} cy={crown.y + r * 0.3} r={r * 0.62} fill={treeGreens.dark} opacity="0.5" />
      <circle cx={crown.x - r * 0.3} cy={crown.y - r * 0.3} r={r * 0.5} fill={treeGreens.light} opacity="0.85" />
      <circle cx={crown.x - r * 0.05} cy={crown.y + r * 0.55} r={r * 0.28} fill={treeGreens.mid} stroke={shadeColor(treeGreens.dark, 0.85)} strokeWidth="0.8" {...stroke} />
    </>
  );
}

function pathQuad(a: Pt, b: Pt, width: number): Pt[] {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const nx = (-(b.y - a.y) / length) * (width / 2);
  const ny = ((b.x - a.x) / length) * (width / 2);
  return [P(a.x + nx, a.y + ny), P(b.x + nx, b.y + ny), P(b.x - nx, b.y - ny), P(a.x - nx, a.y - ny)];
}

const nodePt = (id: string): Pt => mapNodes.find((n) => n.id === id)!;

function grassTufts(): Pt[] {
  const out: Pt[] = [];
  let seed = 7;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  while (out.length < 46) {
    const x = 0.8 + rand() * (MAP_SIZE.width - 1.6);
    const y = 0.8 + rand() * (MAP_SIZE.height - 1.6);
    const nearPath = mapEdges.some((e) => {
      const a = nodePt(e.from);
      const b = nodePt(e.to);
      const t = Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2)));
      return Math.hypot(x - (a.x + t * (b.x - a.x)), y - (a.y + t * (b.y - a.y))) < 1.2;
    });
    const nearBuilding = buildings.some((b) => x > b.rect.x0 - 0.8 && x < b.rect.x1 + 0.8 && y > b.rect.y0 - 0.8 && y < b.rect.y1 + 1.4);
    if (!nearPath && !nearBuilding) out.push({ x, y });
  }
  return out;
}

const tufts = grassTufts();
const washes = [
  { x: 4, y: 9, rx: 3.4, ry: 2, color: "#A8CDA3", opacity: 0.5 },
  { x: 16, y: 10.5, rx: 3.8, ry: 2.2, color: "#5E8E64", opacity: 0.26 },
  { x: 11, y: 3, rx: 3, ry: 1.5, color: "#A8CDA3", opacity: 0.45 },
  { x: 18, y: 5.5, rx: 2, ry: 1.2, color: "#5E8E64", opacity: 0.2 },
  { x: 5, y: 13, rx: 3, ry: 0.9, color: "#5E8E64", opacity: 0.22 },
];

const SHADOW_DIR = { x: -0.62, y: -0.7 };

/** Camada estática: papel, ilhota, trilhas, sombras, prédios e árvores. */
const StaticScene = memo(function StaticScene({ frame }: { frame: Frame }) {
  const { u, v, w, h } = frame.view;
  const { width: mapW, height: mapH } = MAP_SIZE;
  const top = [P(0, 0), P(mapW, 0), P(mapW, mapH), P(0, mapH)];
  const band = (h0: number, h1: number, side: "south" | "west", color: string) => {
    const [a, b] = side === "south" ? [[0, mapH], [mapW, mapH]] : [[0, 0], [0, mapH]];
    const normal: Vec3 = side === "south" ? [0, 1, 0] : [-1, 0, 0];
    return (
      <polygon
        key={`${side}-${h0}`}
        points={pts([P(a[0], a[1], -h0), P(b[0], b[1], -h0), P(b[0], b[1], -h1), P(a[0], a[1], -h1)])}
        fill={washFill(color, normal)}
        stroke={shadeColor(color, 0.55)}
        strokeWidth="1.3"
        {...stroke}
      />
    );
  };

  const items = [
    ...buildings.map((b) => ({ id: `b-${b.placeId}`, depth: depthOf((b.rect.x0 + b.rect.x1) / 2, b.rect.y1), node: <BuildingArt building={b} /> })),
    ...trees.map((t, i) => ({ id: `t-${i}`, depth: depthOf(t.x, t.y), node: <TreeArt index={i} /> })),
  ].sort((a, b) => a.depth - b.depth);

  const paths = mapEdges.map((e) => [nodePt(e.from), nodePt(e.to)] as const);
  return (
    <svg className="a-layer" width={frame.width} height={frame.height} viewBox={`${u} ${v} ${w} ${h}`} aria-hidden="true" focusable="false">
      <defs>
        <filter id="a-paint" x="-4%" y="-4%" width="108%" height="108%" primitiveUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency="0.7" numOctaves="2" seed="4" result="warp" />
          <feDisplacementMap in="SourceGraphic" in2="warp" scale="0.16" xChannelSelector="R" yChannelSelector="G" result="shape" />
          <feTurbulence type="fractalNoise" baseFrequency="5.5" numOctaves="2" seed="11" result="grain" />
          <feColorMatrix in="grain" type="matrix" values="0 0 0 0 0.36  0 0 0 0 0.27  0 0 0 0 0.19  0.4 0 0 0 -0.14" result="speck" />
          <feComposite in="speck" in2="shape" operator="in" result="speckIn" />
          <feMerge>
            <feMergeNode in="shape" />
            <feMergeNode in="speckIn" />
          </feMerge>
        </filter>
        <filter id="a-soft" x="-30%" y="-30%" width="160%" height="160%" primitiveUnits="userSpaceOnUse">
          <feGaussianBlur stdDeviation="0.2" />
        </filter>
        <linearGradient id="a-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#DCEAEA" stopOpacity="0.55" />
          <stop offset="1" stopColor="#DCEAEA" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="a-floor" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#E8C79A" stopOpacity="0" />
          <stop offset="1" stopColor="#E8C79A" stopOpacity="0.4" />
        </linearGradient>
        <clipPath id="a-island">
          <polygon points={pts(top)} />
        </clipPath>
      </defs>

      <rect x={u} y={v} width={w} height={h} fill={palette.paper} />
      <rect x={u} y={v} width={w} height={h * 0.34} fill="url(#a-sky)" />
      <rect x={u} y={v + h * 0.72} width={w} height={h * 0.28} fill="url(#a-floor)" />
      <ellipse cx={P(mapW / 2, mapH / 2).x} cy={P(mapW / 2, mapH, -GROUND_THICKNESS).y + 0.2} rx={mapW * 0.58} ry={1.2} fill={palette.tinta} opacity="0.22" filter="url(#a-soft)" />

      <g filter="url(#a-paint)">
        {band(SLAB.grass + SLAB.earth, GROUND_THICKNESS, "south", "#B07F5E")}
        {band(SLAB.grass + SLAB.earth, GROUND_THICKNESS, "west", "#B07F5E")}
        {band(SLAB.grass, SLAB.grass + SLAB.earth, "south", "#A9714F")}
        {band(SLAB.grass, SLAB.grass + SLAB.earth, "west", "#A9714F")}
        {band(0, SLAB.grass, "south", "#6F9F72")}
        {band(0, SLAB.grass, "west", "#6F9F72")}
        <polygon points={pts(top)} fill={palette.verde} stroke={shadeColor(palette.verde, 0.6)} strokeWidth="1.4" {...stroke} />
        <g clipPath="url(#a-island)">
          {washes.map((wash, i) => {
            const c = P(wash.x, wash.y);
            return <ellipse key={i} cx={c.x} cy={c.y} rx={wash.rx} ry={wash.ry * SIN_E} transform={`rotate(-12 ${c.x} ${c.y})`} fill={wash.color} opacity={wash.opacity} />;
          })}
        </g>
        {tufts.map((t, i) => {
          const c = P(t.x, t.y);
          return <path key={i} d={`M${c.x} ${c.y}q-0.06 -0.2 -0.14 -0.26M${c.x} ${c.y}q0.01 -0.24 0.02 -0.32M${c.x} ${c.y}q0.07 -0.18 0.15 -0.22`} stroke="#4F8458" strokeWidth="1.2" fill="none" opacity="0.7" {...stroke} />;
        })}
        {paths.map(([a, b], i) => (
          <polygon key={`p-${i}`} points={pts(pathQuad(a, b, 0.95))} fill="#EDD3A6" stroke="#CFA977" strokeWidth="1" strokeOpacity="0.7" {...stroke} />
        ))}
        {mapNodes.map((n) => {
          const c = P(n.x, n.y);
          return <ellipse key={n.id} cx={c.x} cy={c.y} rx={0.78} ry={0.78 * SIN_E} fill="#EDD3A6" stroke="#CFA977" strokeWidth="1" strokeOpacity="0.7" {...stroke} />;
        })}
      </g>

      <g filter="url(#a-soft)" opacity="0.26" fill={palette.tinta}>
        {buildings.map((b) => {
          const grow = 0.1;
          const fp = footprint(b, grow).map((p, i) => ({ ...p, i }));
          const shifted = [[b.rect.x0, b.rect.y0], [b.rect.x1, b.rect.y0], [b.rect.x1, b.rect.y1], [b.rect.x0, b.rect.y1]].map(([x, y]) => P(x + SHADOW_DIR.x * 1.9, y + SHADOW_DIR.y * 1.9));
          return <polygon key={b.placeId} points={pts([...shifted, ...fp])} />;
        })}
        {trees.map((t, i) => {
          const c = P(t.x + SHADOW_DIR.x * 0.8, t.y + SHADOW_DIR.y * 0.8);
          return <ellipse key={i} cx={c.x} cy={c.y} rx={TREE.canopyRadius * t.size} ry={TREE.canopyRadius * t.size * SIN_E} />;
        })}
      </g>

      {items.map((item) => (
        <g key={item.id} id={`a-item-${item.id}`} filter="url(#a-paint)">
          {item.node}
        </g>
      ))}
    </svg>
  );
});

/** Cópias dos objetos que ficam à frente do boneco (visíveis só quando ele passa atrás) + silhueta. */
const OcclusionLayer = memo(function OcclusionLayer({ frame }: { frame: Frame }) {
  const { u, v, w, h } = frame.view;
  return (
    <svg className="a-layer a-over" width={frame.width} height={frame.height} viewBox={`${u} ${v} ${w} ${h}`} aria-hidden="true" focusable="false">
      <defs>
        <filter id="a-sil" x="-20%" y="-20%" width="140%" height="140%">
          <feColorMatrix type="matrix" values="0 0 0 0 0.24  0 0 0 0 0.19  0 0 0 0 0.34  0 0 0 1 0" />
        </filter>
        {occluders.map((o) => (
          <clipPath key={o.id} id={`a-clip-${o.id}`}>
            {o.circle ? (
              (() => {
                const tree = trees[Number(o.id.slice(2))];
                const c = P(tree.x, tree.y, TREE.trunkHeight * tree.size + TREE.canopyRadius * tree.size * 0.95);
                return <circle cx={c.x} cy={c.y} r={TREE.canopyRadius * tree.size} />;
              })()
            ) : (
              (() => {
                const b = buildings.find((bb) => `b-${bb.placeId}` === o.id)!;
                return (
                  <>
                    {b.volumes.flatMap((vol, i) =>
                      facesOf(vol)
                        .filter((f) => isFacingCamera(f.normal))
                        .map((f, j) => <polygon key={`${i}-${j}`} points={pts(f.points.map(proj))} />),
                    )}
                  </>
                );
              })()
            )}
          </clipPath>
        ))}
      </defs>
      {occluders.map((o) => (
        <g key={o.id} id={`a-ov-${o.id}`} visibility="hidden">
          <use href={`#a-item-${o.id}`} />
          <g clipPath={`url(#a-clip-${o.id})`}>
            <use href="#a-actor" filter="url(#a-sil)" opacity="0.5" />
          </g>
        </g>
      ))}
    </svg>
  );
});

function Actor({ walk, placeId, outfit, frame }: { walk: WalkAnim | null; placeId: string; outfit: StageProps["outfit"]; frame: Frame }) {
  const character = useRef<Character2DHandle>(null);
  const hidden = useRef(new Map<string, boolean>());

  useLayoutEffect(() => {
    character.current?.setOutfit(outfit);
  }, [outfit]);

  useEffect(() => {
    const handle = character.current;
    if (!handle) return;
    const nodes = new Map(occluders.map((o) => [o.id, document.getElementById(`a-ov-${o.id}`)]));
    const place = (x: number, y: number, dx: number, swing: number, lift: number) => {
      handle.setPose(x, y, dx, swing, lift);
      for (const o of occluders) {
        const behind = isBehind({ x, y }, o);
        if (hidden.current.get(o.id) !== behind) {
          hidden.current.set(o.id, behind);
          nodes.get(o.id)?.setAttribute("visibility", behind ? "visible" : "hidden");
        }
      }
    };
    if (!walk) {
      const door = doorOf(placeId);
      place(door.x, door.y, 0, 0, 0);
      return;
    }
    const path = walkPath(walk.from, walk.to);
    const total = pathLength(path);
    const start = walkProgress(walk, performance.now());
    const proxy = { p: start };
    const draw = () => {
      const sample = positionOnPath(path, proxy.p);
      const phase = proxy.p * total * 2.2 * Math.PI;
      place(sample.x, sample.y, sample.dx, Math.sin(phase), Math.abs(Math.sin(phase)) * 0.12);
    };
    draw();
    const tween = gsap.to(proxy, {
      p: 1,
      duration: Math.max(0.001, ((1 - start) * walk.durationMs) / 1000),
      ease: "none",
      onUpdate: draw,
      onComplete: () => place(path.at(-1)!.x, path.at(-1)!.y, 0, 0, 0),
    });
    return () => {
      tween.kill();
    };
  }, [walk, placeId, frame]);

  const { u, v, w, h } = frame.view;
  return (
    <svg className="a-layer a-actors" width={frame.width} height={frame.height} viewBox={`${u} ${v} ${w} ${h}`} aria-hidden="true" focusable="false">
      <Character2D ref={character} />
    </svg>
  );
}

export default function AView({ state, events, destinations, dispatch, walk, outfit }: StageProps) {
  return (
    <div className="a-view" data-view="a" data-place={state.placeId}>
      <Stage>
        {(frame) => (
          <>
            <StaticScene frame={frame} />
            <Actor walk={walk} placeId={state.placeId} outfit={outfit} frame={frame} />
            <OcclusionLayer frame={frame} />
            <PlaceButtons frame={frame} destinations={destinations} events={events} dispatch={dispatch} />
          </>
        )}
      </Stage>
    </div>
  );
}
