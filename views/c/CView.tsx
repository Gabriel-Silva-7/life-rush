import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { MathUtils } from "three";
import type { DirectionalLight } from "three";
import type { StageProps } from "../../viewkit";
import {
  SIDEWALK_HEIGHT,
  cityPath,
  cityPathLength,
  cityPositionOnPath,
  doorOf,
  frameCamera,
  isOccluded,
  landmarkExtent,
  landmarks,
  project,
  safeInsets,
  toPx,
  unproject,
  CITY_SIZE,
} from "../../viewkit/city";
import type { CityCamera, Projection, Pt } from "../../viewkit/city";
import { walkProgress } from "../../viewkit/walk";
import type { WalkAnim } from "../../viewkit/walk";
import { Character3D } from "./Character3D";
import type { Character3DHandle } from "./Character3D";
import { buildingsGeometry, groundGeometry, treesGeometry } from "./cityModels";
import "./c.css";

// Vista C: bairro 3D de exemplo (48 × 36 u). Mundo do three: x = x do mapa, y = altura, z = y do mapa.
// Câmera ortográfica única e imóvel (viewkit/city.ts, frameCamera): só recalcula quando o palco muda de tamanho.

const SUN = { x: 0.75, y: 0.3, h: 0.55 };

function World() {
  const ground = useMemo(groundGeometry, []);
  const buildings = useMemo(buildingsGeometry, []);
  const trees = useMemo(treesGeometry, []);
  return (
    <>
      <mesh geometry={ground} receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.95} />
      </mesh>
      <mesh geometry={buildings} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.85} />
      </mesh>
      <mesh geometry={trees} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.9} flatShading />
      </mesh>
    </>
  );
}

function Sun() {
  const light = useRef<DirectionalLight>(null);
  useLayoutEffect(() => {
    const l = light.current;
    if (!l) return;
    const cx = CITY_SIZE.width / 2;
    const cz = CITY_SIZE.height / 2;
    l.target.position.set(cx, 0, cz);
    l.target.updateMatrixWorld();
    l.position.set(cx + SUN.x * 120, SUN.h * 120, cz + SUN.y * 120);
    const cam = l.shadow.camera;
    cam.left = -62;
    cam.right = 62;
    cam.top = 54;
    cam.bottom = -54;
    cam.near = 1;
    cam.far = 360;
    cam.updateProjectionMatrix();
  }, []);
  return (
    <directionalLight ref={light} color="#FFD7A1" intensity={2.1} castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-0.0006} shadow-normalBias={0.05} />
  );
}

function Actor({ walk, placeId, outfit, projection }: { walk: WalkAnim | null; placeId: string; outfit: StageProps["outfit"]; projection: Projection }) {
  const character = useRef<Character3DHandle>(null);
  const canvas = useThree((state) => state.gl.domElement);
  const path = useMemo(() => (walk ? cityPath(walk.from, walk.to) : null), [walk]);
  const total = useMemo(() => (path ? cityPathLength(path) : 0), [path]);
  const heading = useRef(0);

  useLayoutEffect(() => {
    character.current?.setOutfit(outfit);
    canvas.dataset.outfit = outfit;
  }, [outfit, canvas]);

  const pose = (p: Pt, dx: number, dy: number, swing: number, lift: number, moving: boolean) => {
    const handle = character.current;
    const root = handle?.root;
    if (!handle || !root) return;
    root.position.set(p.x, SIDEWALK_HEIGHT + lift, p.y);
    const target = moving ? Math.atan2(dx, dy) : 0;
    heading.current += MathUtils.euclideanModulo(target - heading.current + Math.PI, Math.PI * 2) - Math.PI;
    root.rotation.y = heading.current;
    handle.legs[0]?.rotation.set(swing * 0.6, 0, 0);
    handle.legs[1]?.rotation.set(-swing * 0.6, 0, 0);
    handle.setGhost(isOccluded(p, projection));
    canvas.dataset.charX = p.x.toFixed(2);
    canvas.dataset.charY = p.y.toFixed(2);
  };

  useLayoutEffect(() => {
    if (walk) return;
    heading.current = 0;
    pose(doorOf(placeId), 0, 1, 0, 0, false);
  }, [walk, placeId]);

  useFrame(() => {
    if (!walk || !path) return;
    const progress = walkProgress(walk, performance.now());
    const sample = cityPositionOnPath(path, progress);
    const phase = progress * total * 0.9 * Math.PI;
    pose(sample, sample.dx, sample.dy, Math.sin(phase), Math.abs(Math.sin(phase)) * 0.12, progress < 1);
  });

  return <Character3D ref={character} />;
}

interface Layout {
  readonly layer: HTMLElement;
  readonly hits: Map<string, HTMLElement>;
  readonly chips: Map<string, HTMLElement>;
}

/** Posiciona botões de toque e rótulos com a mesma projeção da câmera; evita rótulos sobrepostos. */
function layoutOverlay(layout: Layout, cam: CityCamera, w: number, h: number): void {
  const safe = safeInsets(w);
  const MIN = 44;
  const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
  const items = landmarks.map((l) => {
    const ext = landmarkExtent(l, cam.projection);
    const tl = toPx(cam, w, h, { x: ext.u0, y: ext.v0 });
    const br = toPx(cam, w, h, { x: ext.u1, y: ext.v1 });
    const interactive = l.placeId !== null;
    const anchor = toPx(cam, w, h, project(l.labelAt.x, l.labelAt.y, l.labelAt.h, cam.projection));
    return { l, tl, br, interactive, anchor };
  });
  // Lê as medidas antes de escrever (evita forçar layout repetido).
  const sizes = new Map(items.map((it) => {
    const chip = layout.chips.get(it.l.id);
    return [it.l.id, { w: chip?.offsetWidth ?? 80, h: chip?.offsetHeight ?? 24 }] as const;
  }));
  for (const it of [...items.filter((i) => i.interactive), ...items.filter((i) => !i.interactive)]) {
    const hit = layout.hits.get(it.l.id);
    if (hit) {
      const cx = (it.tl.x + it.br.x) / 2;
      const cy = (it.tl.y + it.br.y) / 2;
      const bw = Math.max(MIN, it.br.x - it.tl.x);
      const bh = Math.max(MIN, it.br.y - it.tl.y);
      hit.style.transform = `translate(${(cx - bw / 2).toFixed(1)}px, ${(cy - bh / 2).toFixed(1)}px)`;
      hit.style.width = `${bw.toFixed(1)}px`;
      hit.style.height = `${bh.toFixed(1)}px`;
      hit.style.visibility = "visible";
    }
    const chip = layout.chips.get(it.l.id);
    if (!chip) continue;
    const { w: cw, h: ch } = sizes.get(it.l.id)!;
    let x = it.anchor.x - cw / 2;
    let y = it.l.labelBelow ? it.anchor.y + 2 : it.anchor.y - ch - 2;
    const step = it.l.labelBelow ? ch + 3 : -(ch + 3);
    for (let tries = 0; tries < 6; tries++) {
      const hitAny = placed.some((p) => x < p.x1 + 3 && x + cw > p.x0 - 3 && y < p.y1 + 2 && y + ch > p.y0 - 2);
      if (!hitAny) break;
      y += step;
    }
    // Marco fora da tela (modo perto): sem rótulo colado na borda. O botão segue no DOM, focável por teclado.
    const cx = (it.tl.x + it.br.x) / 2;
    const cy = (it.tl.y + it.br.y) / 2;
    const onscreen = cx > 0 && cx < w && cy > 0 && cy < h;
    x = Math.min(Math.max(x, 4), w - cw - 4);
    y = Math.min(Math.max(y, 4), h - ch - 4);
    // Rótulo que cairia sob o HUD ou o painel (que flutuam sobre o 3D) fica escondido.
    const free = y >= safe.top - 2 && y + ch <= h - safe.bottom + 2;
    if (onscreen && free) placed.push({ x0: x, y0: y, x1: x + cw, y1: y + ch });
    chip.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    chip.style.visibility = onscreen && free ? "visible" : "hidden";
  }
}

function Rig({ cam }: { cam: CityCamera }) {
  const camera = useThree((state) => state.camera);
  const gl = useThree((state) => state.gl);
  useLayoutEffect(() => {
    const { sinE, cosE, sinP, cosP } = cam.projection;
    const t = unproject(cam.u, cam.v, cam.projection);
    const distance = 120;
    camera.zoom = cam.scale;
    camera.position.set(t.x + distance * sinP * cosE, distance * sinE, t.y + distance * cosP * cosE);
    camera.lookAt(t.x, 0, t.y);
    camera.updateProjectionMatrix();
  }, [camera, cam]);
  // Leitura do estado real da câmera a cada quadro (usada nos testes de câmera imóvel).
  useFrame(() => {
    gl.domElement.dataset.cam = `${camera.zoom.toFixed(3)}|${camera.position.x.toFixed(2)},${camera.position.y.toFixed(2)},${camera.position.z.toFixed(2)}`;
  });
  return null;
}

function Scene({ state, walk, outfit, cam }: Pick<StageProps, "state" | "walk" | "outfit"> & { cam: CityCamera }) {
  return (
    <>
      <Rig cam={cam} />
      <ambientLight intensity={0.5} color="#FFE9CF" />
      <hemisphereLight args={["#FFE3B8", "#8B5E3C", 0.55]} />
      <Sun />
      <World />
      <Actor walk={walk} placeId={state.placeId} outfit={outfit} projection={cam.projection} />
    </>
  );
}

function Overlay({ destinations, events, dispatch, cam, size }: Pick<StageProps, "destinations" | "events" | "dispatch"> & { cam: CityCamera; size: { w: number; h: number } }) {
  const layer = useRef<HTMLDivElement>(null);
  const stamp = useRef({ events, n: 0 });
  if (stamp.current.events !== events) stamp.current = { events, n: stamp.current.n + 1 };
  const rejected = events.find((event) => event.type === "WalkRejected");

  // A câmera é fixa: botões e rótulos só são posicionados de novo quando o tamanho ou o texto muda.
  useLayoutEffect(() => {
    const el = layer.current!;
    const hits = new Map<string, HTMLElement>();
    const chips = new Map<string, HTMLElement>();
    el.querySelectorAll<HTMLElement>("[data-lm]").forEach((node) => hits.set(node.dataset.lm!, node));
    el.querySelectorAll<HTMLElement>("[data-chip]").forEach((node) => chips.set(node.dataset.chip!, node));
    layoutOverlay({ layer: el, hits, chips }, cam, size.w, size.h);
  });

  return (
    <div className="place-layer city-layer" ref={layer}>
      {landmarks.map((l) => {
        const destination = l.placeId ? destinations.find(({ place }) => place.id === l.placeId) : undefined;
        if (!destination) {
          return (
            <span key={l.id} className="place-chip landmark-chip" data-chip={l.id} data-landmark={l.id} aria-hidden="true">
              {l.label}
            </span>
          );
        }
        const status = destination.isCurrent ? "aqui" : `${destination.hours} h`;
        const shake = rejected?.type === "WalkRejected" && rejected.to === l.placeId;
        const walk = () => dispatch({ type: "Walk", to: l.placeId! });
        return (
          <div key={`${l.id}${shake ? `:${stamp.current.n}` : ""}`} className="city-place">
            <button
              type="button"
              className={`place-hit${destination.isCurrent ? " is-current" : ""}${shake ? " is-rejected" : ""}`}
              data-lm={l.id}
              data-place={l.placeId!}
              aria-label={`${l.label}, ${destination.isCurrent ? "local atual" : `caminhar, ${destination.hours} h`}`}
              style={{ visibility: "hidden" }}
              onClick={walk}
            />
            <span className={`place-chip${destination.isCurrent ? " is-current" : ""}`} data-chip={l.id} aria-hidden="true" onClick={walk}>
              <strong>{l.label}</strong>
              <small>{status}</small>
            </span>
          </div>
        );
      })}
    </div>
  );
}

export default function CView({ state, events, destinations, dispatch, walk, outfit }: StageProps) {
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 640, h: 360 });
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const read = () => {
      const { width, height } = el.getBoundingClientRect();
      if (width > 0 && height > 0) setSize({ w: Math.round(width), h: Math.round(height) });
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const cam = useMemo(() => frameCamera(size.w, size.h), [size]);

  return (
    <div className="c-view" ref={root} data-view="c" data-place={state.placeId}>
      <div className="c-backdrop" />
      <Canvas
        className="c-canvas"
        orthographic
        flat
        shadows="soft"
        dpr={[1, 1.5]}
        camera={{ near: 1, far: 400, zoom: cam.scale }}
        gl={{ alpha: true, antialias: true, powerPreference: "high-performance" }}
      >
        <Scene state={state} walk={walk} outfit={outfit} cam={cam} />
      </Canvas>
      <Overlay destinations={destinations} events={events} dispatch={dispatch} cam={cam} size={size} />
    </div>
  );
}
