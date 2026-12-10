import { createContext, forwardRef, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode, PointerEvent as ReactPointerEvent } from "react";
import {
  MIN_FLING_SPEED,
  clampView,
  decay,
  easeOutCubic,
  lerpView,
  panBy,
  snapView,
  viewCenteredOn,
  zoomAt,
} from "../../viewkit/camera";
import type { CameraBounds, CameraView } from "../../viewkit/camera";
import { FrameLoop, browserScheduler, lowerQuality, storeQuality, storedQuality } from "../../viewkit/frameLoop";
import type { MapQuality } from "../../viewkit/frameLoop";
import { CAMERA, MAP_LAYERS, MAP_SIZE, SPRITES, spriteBox, spritesOf } from "../../viewkit/mapStage";
import type { LayerId, MapSprite } from "../../viewkit/mapStage";
import { lightNetwork } from "./ArtPicture";
import "./mapstage.css";

// Palco do mapa: todas as camadas num único contêiner, em pixels da imagem base. A câmera é um só `translate + scale`
// nesse contêiner (nada de layout recalculado ao mover). Só a camada de pins recebe toque; arrastar em qualquer ponto
// move o mapa, e um toque sem arrasto chega ao botão embaixo do dedo.

export interface MapRuntime {
  readonly loop: FrameLoop;
  readonly quality: MapQuality;
  readonly reducedMotion: boolean;
}

const MapRuntimeContext = createContext<MapRuntime | null>(null);

/** Loop, qualidade e movimento reduzido do mapa, para as camadas que animam. */
export function useMapRuntimeContext(): MapRuntime | null {
  return useContext(MapRuntimeContext);
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Cria o loop único do mapa e acompanha a qualidade (queda automática) e a preferência de movimento reduzido. */
export function useMapRuntime(): MapRuntime {
  const [quality, setQuality] = useState<MapQuality>(() => storedQuality());
  const [reducedMotion, setReducedMotion] = useState(prefersReducedMotion);
  const loop = useMemo(
    () =>
      new FrameLoop(browserScheduler(), () =>
        setQuality((q) => {
          const next = lowerQuality(q);
          storeQuality(next);
          return next;
        }),
      ),
    [],
  );
  useEffect(() => {
    const onVisibility = () => loop.visibilityChanged();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      loop.dispose();
    };
  }, [loop]);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReducedMotion(mq.matches);
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return useMemo(() => ({ loop, quality, reducedMotion }), [loop, quality, reducedMotion]);
}

export interface FocusOptions {
  /** Ponto de tela onde o lugar deve ficar (padrão: o centro). */
  readonly at?: readonly [number, number];
  /** Anima (até `CAMERA.focusMs`); com movimento reduzido, sempre pula direto. */
  readonly animate?: boolean;
}

export interface MapStageHandle {
  /** Câmera agora. */
  view(): CameraView;
  /** Câmera ao fim da animação em curso (ou agora, se parada). */
  target(): CameraView;
  /** Centraliza um ponto do mapa (com animação curta ao selecionar um lugar). */
  focus(mx: number, my: number, opts?: FocusOptions): void;
  /** Recebe cada mudança da câmera (mini-mapa, etiquetas). Devolve a função que cancela. */
  subscribe(listener: (view: CameraView) => void): () => void;
}

export type MapLayers = Partial<Record<LayerId, ReactNode>>;

interface MapStageProps {
  /** Tamanho da área visível (pixels de tela). */
  readonly width: number;
  readonly height: number;
  readonly runtime: MapRuntime;
  readonly layers: MapLayers;
  /** Folga embaixo do mapa (pixels de tela), para um destino subir acima de uma folha aberta. */
  readonly extraBottom?: number;
  readonly sprites?: readonly MapSprite[];
  /**
   * URL de cada arquivo de desenho na densidade pedida (nome → URL). O 1× vem primeiro; o 2× só é pedido quando a câmera
   * mostra o desenho com mais pixels de tela do que o 1× tem.
   */
  readonly spriteUrl?: (file: string, level: SpriteLevel) => string | undefined;
  readonly onPointerDown?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  /** Toque ou clique sem arrasto fora dos pins. */
  readonly onTapBackground?: () => void;
  readonly className?: string;
}

/** Distância (pixels de tela) a partir da qual o gesto vira arrasto e não toque. */
const DRAG_SLOP = { touch: 8, mouse: 4 } as const;
const VELOCITY_WINDOW_MS = 90;
const WHEEL_ZOOM = 0.0018;

type Gesture =
  | { kind: "pan"; x: number; y: number; ox: number; oy: number; moved: boolean; touch: boolean; samples: { t: number; x: number; y: number }[] }
  | { kind: "pinch"; dist: number; mx: number; my: number; view: CameraView };

export type SpriteLevel = 1 | 2;

/** Folga para não trocar de arquivo por diferenças que não aparecem (a mesma da arte base). */
const DENSE_SLACK = 1.05;

/** O desenho pede o 2×? Largura na tela (já com zoom e DPR) maior que a largura natural do 1×, com folga. */
export function spriteNeedsDense(mapWidth: number, scale: number, devicePixelRatio: number, naturalWidth: number): boolean {
  if (naturalWidth <= 0 || mapWidth <= 0) return false;
  return mapWidth * scale * devicePixelRatio > naturalWidth * DENSE_SLACK;
}

function SpriteList({
  sprites,
  url,
  dense,
  onNatural,
}: {
  sprites: readonly MapSprite[];
  url?: (file: string, level: SpriteLevel) => string | undefined;
  dense: ReadonlySet<string>;
  onNatural: (id: string, width: number) => void;
}) {
  return (
    <>
      {sprites.map((s) => {
        const level: SpriteLevel = dense.has(s.id) ? 2 : 1;
        const src = url?.(s.file, level);
        if (!src) return null;
        const box = spriteBox(s);
        return (
          <img
            key={s.id}
            className="map-sprite"
            data-sprite={s.id}
            data-density={level}
            src={src}
            alt=""
            decoding="async"
            draggable={false}
            onLoad={level === 1 ? (e) => onNatural(s.id, e.currentTarget.naturalWidth) : undefined}
            style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
          />
        );
      })}
    </>
  );
}

export const MapStage = forwardRef<MapStageHandle, MapStageProps>(function MapStage(
  { width, height, runtime, layers, extraBottom = 0, sprites, spriteUrl, onPointerDown, onTapBackground, className },
  ref,
) {
  const root = useRef<HTMLDivElement>(null);
  const camera = useRef<HTMLDivElement>(null);
  // Folga fixa embaixo vinda do CSS (`--map-pad-bottom`): o fim do mapa não fica preso atrás de barras da tela.
  const pad = useRef(0);
  const bounds = useRef<CameraBounds>({ view: { width, height }, world: MAP_SIZE, maxScale: CAMERA.maxScale, extraBottom });
  bounds.current = { view: { width, height }, world: MAP_SIZE, maxScale: CAMERA.maxScale, extraBottom: extraBottom + pad.current };
  const view = useRef<CameraView>(clampView(bounds.current, { x: 0, y: 0, s: 0 }));
  const goal = useRef<CameraView | null>(null);
  const stopMotion = useRef<(() => void) | null>(null);
  const listeners = useRef(new Set<(v: CameraView) => void>());
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<Gesture | null>(null);
  const dragged = useRef(false);
  const reduced = useRef(runtime.reducedMotion);
  reduced.current = runtime.reducedMotion;
  // Desenhos que já trocaram para o 2× (não voltam), e a largura natural do 1× de cada um, lida quando ele carrega.
  const [denseSprites, setDenseSprites] = useState<ReadonlySet<string>>(() => new Set());
  const naturals = useRef(new Map<string, number>());
  const upgrading = useRef(new Set<string>());
  const spriteInfo = useRef({ sprites, spriteUrl });
  spriteInfo.current = { sprites, spriteUrl };

  // Com a câmera parada, os desenhos que a tela mostra maiores do que o 1× aguenta passam para o 2×. O 2× é baixado e
  // decodificado antes da troca (sem piscar). Com economia de dados ou conexão lenta, tudo fica no 1×.
  const upgradeSprites = (v: CameraView) => {
    if (naturals.current.size === 0 || typeof window === "undefined" || lightNetwork()) return;
    const dpr = window.devicePixelRatio || 1;
    const { sprites: list = SPRITES, spriteUrl: url } = spriteInfo.current;
    for (const s of list) {
      const natural = naturals.current.get(s.id);
      if (natural === undefined || upgrading.current.has(s.id) || !spriteNeedsDense(s.size[0], v.s, dpr, natural)) continue;
      const x2 = url?.(s.file, 2);
      if (!x2 || x2 === url?.(s.file, 1)) continue;
      upgrading.current.add(s.id);
      const pre = new Image();
      pre.decoding = "async";
      pre.src = x2;
      pre
        .decode()
        .then(() => setDenseSprites((prev) => new Set(prev).add(s.id)))
        .catch(() => upgrading.current.delete(s.id));
    }
  };
  const upgradeRef = useRef(upgradeSprites);
  upgradeRef.current = upgradeSprites;

  const rest = (v: CameraView) => snapView(v, typeof window === "undefined" ? 1 : window.devicePixelRatio || 1);
  const apply = (next: CameraView, moving: boolean) => {
    const v = moving ? next : rest(next);
    view.current = v;
    const el = camera.current;
    if (el) {
      el.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.s})`;
      el.style.setProperty("--cam-inv", String(1 / v.s));
      if (moving) el.setAttribute("data-moving", "true");
      else el.removeAttribute("data-moving");
    }
    for (const l of listeners.current) l(v);
    if (!moving) upgradeRef.current(v);
  };

  const halt = () => {
    stopMotion.current?.();
    stopMotion.current = null;
    goal.current = null;
  };

  const animateTo = (to: CameraView, ms: number) => {
    halt();
    const from = view.current;
    if (ms <= 0 || reduced.current) {
      apply(to, false);
      return;
    }
    goal.current = to;
    let start: number | null = null;
    const off = runtime.loop.add((now) => {
      start ??= now;
      const t = Math.min(1, (now - start) / ms);
      if (t >= 1) {
        goal.current = null;
        stopMotion.current = null;
        apply(to, false);
        return false;
      }
      apply(lerpView(from, to, easeOutCubic(t)), true);
    });
    stopMotion.current = off;
  };

  const fling = (vx: number, vy: number) => {
    halt();
    if (reduced.current || Math.hypot(vx, vy) < MIN_FLING_SPEED) {
      apply(view.current, false);
      return;
    }
    let speedX = vx;
    let speedY = vy;
    const off = runtime.loop.add((_now, dt) => {
      if (dt <= 0) return;
      const next = panBy(bounds.current, view.current, speedX * dt, speedY * dt);
      // Bateu no limite: a velocidade daquele eixo acaba.
      if (next.x === view.current.x) speedX = 0;
      if (next.y === view.current.y) speedY = 0;
      speedX = decay(speedX, dt);
      speedY = decay(speedY, dt);
      if (Math.hypot(speedX, speedY) < MIN_FLING_SPEED) {
        stopMotion.current = null;
        apply(next, false);
        return false;
      }
      apply(next, true);
    });
    stopMotion.current = off;
  };

  useImperativeHandle(
    ref,
    () => ({
      view: () => view.current,
      target: () => goal.current ?? view.current,
      focus(mx, my, opts = {}) {
        const b = bounds.current;
        const [sx, sy] = opts.at ?? [b.view.width / 2, b.view.height / 2];
        const to = rest(viewCenteredOn(b, mx, my, view.current.s, sx, sy));
        if (opts.animate) animateTo(to, CAMERA.focusMs);
        else {
          halt();
          apply(to, false);
        }
      },
      subscribe(listener) {
        listeners.current.add(listener);
        listener(view.current);
        return () => listeners.current.delete(listener);
      },
    }),
    // A alça só lê refs; não precisa ser recriada.
    [],
  );

  // Tela mudou de tamanho (ou a folga embaixo): a câmera volta para dentro dos limites.
  useLayoutEffect(() => {
    const el = root.current;
    const css = el && typeof getComputedStyle === "function" ? parseFloat(getComputedStyle(el).getPropertyValue("--map-pad-bottom")) : NaN;
    pad.current = Number.isFinite(css) ? css : 0;
    bounds.current = { ...bounds.current, extraBottom: extraBottom + pad.current };
    if (goal.current) goal.current = clampView(bounds.current, goal.current);
    apply(clampView(bounds.current, view.current), false);
  }, [width, height, extraBottom]);

  useEffect(() => () => halt(), []);

  // Roda do mouse: com Ctrl (ou a pinça do trackpad) aproxima no ponto do cursor; sem, arrasta.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      halt();
      const box = el.getBoundingClientRect();
      if (e.ctrlKey) {
        const k = Math.exp(-e.deltaY * WHEEL_ZOOM * (e.deltaMode === 1 ? 16 : 1));
        apply(zoomAt(bounds.current, view.current, view.current.s * k, e.clientX - box.left, e.clientY - box.top), false);
        return;
      }
      const unit = e.deltaMode === 1 ? 16 : 1;
      const dx = (e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX) * unit;
      const dy = (e.shiftKey && e.deltaX === 0 ? 0 : e.deltaY) * unit;
      apply(panBy(bounds.current, view.current, -dx, -dy), false);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const local = (e: { clientX: number; clientY: number }) => {
    const box = root.current?.getBoundingClientRect();
    return { x: e.clientX - (box?.left ?? 0), y: e.clientY - (box?.top ?? 0) };
  };

  const startPinch = () => {
    const [a, b] = [...pointers.current.values()];
    gesture.current = { kind: "pinch", dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, view: view.current };
  };

  const startPan = (p: { x: number; y: number }, touch: boolean, moved: boolean) => {
    gesture.current = { kind: "pan", x: p.x, y: p.y, ox: p.x, oy: p.y, moved, touch, samples: [{ t: performance.now(), x: p.x, y: p.y }] };
  };

  const handleDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    onPointerDown?.(e);
    if (e.pointerType === "mouse" && e.button !== 0) return;
    halt();
    if (pointers.current.size === 0) dragged.current = false;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    if (pointers.current.size === 2) {
      dragged.current = true;
      startPinch();
    } else if (pointers.current.size === 1) startPan(p, e.pointerType !== "mouse", false);
  };

  const handleMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "pinch") {
      const [a, b] = [...pointers.current.values()];
      if (!a || !b) return;
      const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const zoomed = zoomAt(bounds.current, g.view, g.view.s * (dist / g.dist), g.mx, g.my);
      apply(panBy(bounds.current, zoomed, mx - g.mx, my - g.my), true);
      return;
    }
    if (!g.moved) {
      if (Math.hypot(p.x - g.ox, p.y - g.oy) < (g.touch ? DRAG_SLOP.touch : DRAG_SLOP.mouse)) return;
      g.moved = true;
      dragged.current = true;
      // Só agora o gesto é do mapa: o botão embaixo do dedo não recebe o clique.
      try {
        root.current?.setPointerCapture(e.pointerId);
      } catch {
        // Ponteiro já solto.
      }
    }
    const now = performance.now();
    g.samples.push({ t: now, x: p.x, y: p.y });
    while (g.samples.length > 2 && now - g.samples[0].t > VELOCITY_WINDOW_MS) g.samples.shift();
    apply(panBy(bounds.current, view.current, p.x - g.x, p.y - g.y), true);
    g.x = p.x;
    g.y = p.y;
  };

  const handleUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    if (pointers.current.size === 1) {
      // Saiu um dedo da pinça: o outro continua arrastando.
      const [rest] = [...pointers.current.values()];
      startPan(rest, true, true);
      return;
    }
    if (pointers.current.size > 1) {
      startPinch();
      return;
    }
    gesture.current = null;
    if (g?.kind === "pan" && g.moved && e.type === "pointerup") {
      const first = g.samples[0];
      const last = g.samples[g.samples.length - 1];
      const dt = Math.max(1, last.t - first.t);
      fling((last.x - first.x) / dt, (last.y - first.y) / dt);
      return;
    }
    if (g?.kind === "pan" && !g.moved && (e.target as Element | null)?.closest?.("[data-layer='pins'] button") == null) onTapBackground?.();
    apply(view.current, false);
  };

  return (
    <div
      className={`map-stage${className ? ` ${className}` : ""}`}
      ref={root}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={handleUp}
      onClickCapture={(e) => {
        // Depois de um arrasto, o clique que o navegador ainda manda não seleciona nada.
        if (dragged.current) {
          e.stopPropagation();
          e.preventDefault();
          dragged.current = false;
        }
      }}
    >
      <div className="map-camera" ref={camera} style={{ width: MAP_SIZE.width, height: MAP_SIZE.height }}>
        {MAP_LAYERS.map((layer) => {
          const own = layer.kind === "sprites" && layer.id !== "estados" ? spritesOf(layer.id as MapSprite["layer"], sprites) : [];
          const content = layers[layer.id];
          const style: CSSProperties = { zIndex: layer.z, pointerEvents: layer.pointerEvents };
          // A mistura só entra quando a camada tem conteúdo (camada vazia não cria grupo de composição).
          if (layer.blend && content) style.mixBlendMode = layer.blend;
          return (
            <div key={layer.id} className="map-layer" data-layer={layer.id} style={style}>
              {own.length > 0 && (
                <SpriteList
                  sprites={own}
                  url={spriteUrl}
                  dense={denseSprites}
                  onNatural={(id, w) => {
                    naturals.current.set(id, w);
                    upgradeRef.current(view.current);
                  }}
                />
              )}
              {content}
            </div>
          );
        })}
      </div>
    </div>
  );
});
