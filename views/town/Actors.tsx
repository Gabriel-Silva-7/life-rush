import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import type { CSSProperties } from "react";
import { petById } from "../../rules";
import type { PublicPlayer } from "../../rules";
import {
  CROWN_SIZE,
  ORDER_SIZE,
  PAWN_ANCHOR,
  PAWN_SIZE,
  PEDESTRIAN_FPS,
  PEDESTRIAN_FRAME,
  ambientPlan,
  facingOf,
  footZ,
  pawnMarkup,
  pedestrianAt,
  trafficAt,
  vehicleArt,
} from "../../viewkit/actors";
import type { Facing, PawnColor, PawnState, PedestrianRoute, TrafficRoute, VehicleKind, VehicleView } from "../../viewkit/actors";
import type { MapRuntime } from "./MapStage";
import { MoodPortrait } from "./StageCharacter";
import type { Mood } from "./StageCharacter";
import { PawnPet } from "./PetArt";
import "./actors.css";

// Atores do mapa, na camada `atores`: peões, veículos e pedestres. Cada ator é um bloco posicionado só por `transform`
// (pé no ponto do mapa) e ordenado pelo y do pé (`z-index`). Nada de filtro: a sombra vem no próprio desenho.

const ART = "../../src/assets/town/atores";
const svgUrls = import.meta.glob<string>("../../src/assets/town/atores/*/*.svg", { eager: true, query: "?url", import: "default" });
const pawnSvgs = import.meta.glob<string>("../../src/assets/town/atores/peoes/*.svg", { eager: true, query: "?raw", import: "default" });
const artUrl = (folder: string, file: string) => svgUrls[`${ART}/${folder}/${file}.svg`];

const pawnMarkups = new Map<PawnColor, string>();
function pawnHtml(color: PawnColor): string {
  let html = pawnMarkups.get(color);
  if (html === undefined) {
    html = pawnMarkup(pawnSvgs[`${ART}/peoes/peao-${color}.svg`] ?? "");
    pawnMarkups.set(color, html);
  }
  return html;
}

/** Posição do pé (transform) e ordem pelo y do pé. */
function place(el: HTMLElement | null, x: number, y: number, lift = 0) {
  if (!el) return;
  el.style.transform = `translate3d(${x.toFixed(2)}px, ${(y - lift).toFixed(2)}px, 0)`;
  const z = String(footZ(y));
  if (el.style.zIndex !== z) el.style.zIndex = z;
}

/** Caixa de um desenho em volta do pé (o pé fica em 0, 0). */
function box(size: readonly [number, number], anchor: readonly [number, number]): CSSProperties {
  return { left: -anchor[0] * size[0], top: -anchor[1] * size[1], width: size[0], height: size[1] };
}

// --- Peão -------------------------------------------------------------------------------------------------------------

export interface PawnHandle {
  /** Pé do peão no mapa e quanto ele sobe (passo). */
  setPose(x: number, y: number, lift?: number): void;
}

export interface PawnProps {
  readonly index: number;
  readonly color: PawnColor;
  readonly x: number;
  readonly y: number;
  readonly state?: PawnState | null;
  /** Peão de quem está jogando neste aparelho. */
  readonly self?: boolean;
  /** Nome sobre o peão (online). */
  readonly name?: string;
  readonly showName?: boolean;
  readonly crown?: boolean;
  /** Posição na ordem de jogada (última semana). */
  readonly order?: number;
  readonly hidden?: boolean;
  /** Andando a pé (o navegador prepara a camada do movimento). */
  readonly moving?: boolean;
  readonly face?: { readonly id: string; readonly jobLevel: number; readonly mood: Mood };
  readonly riding?: boolean;
  readonly pet?: PublicPlayer["pet"];
}

export const Pawn = forwardRef<PawnHandle, PawnProps>(function Pawn({ index, color, x, y, state, self, name, showName, crown, order, hidden, moving, face, riding, pet }, ref) {
  const root = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => ({ setPose: (px, py, lift = 0) => place(root.current, px, py, lift) }), []);
  const [w, h] = PAWN_SIZE;
  const head = -PAWN_ANCHOR[1] * h;
  return (
    <div
      ref={root}
      className="actor actor-pawn"
      data-player={index}
      data-color={color}
      data-state={state ?? undefined}
      data-self={self ? "true" : undefined}
      data-hidden={hidden ? "true" : undefined}
      data-moving={moving ? "true" : undefined}
      data-riding={riding ? "true" : undefined}
      data-face={face ? "true" : undefined}
      role={self ? "img" : undefined}
      aria-label={self && name ? `${name}, aqui${pet ? `, com ${petById(pet.id)?.label ?? pet.id}` : ""}` : undefined}
      aria-hidden={self ? undefined : "true"}
      style={{ transform: `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`, zIndex: footZ(y) }}
    >
      <span className="actor-pawn-art" style={box(PAWN_SIZE, PAWN_ANCHOR)} dangerouslySetInnerHTML={{ __html: pawnHtml(color) }} />
      {face && <span className="actor-pawn-face"><MoodPortrait {...face} /></span>}
      {pet && <PawnPet {...pet} />}
      {crown && <img className="actor-crown" data-badge="lider" src={artUrl("ordem", "coroa-lider")} alt="" draggable={false} style={{ left: -CROWN_SIZE / 2, top: head - CROWN_SIZE + 3, width: CROWN_SIZE, height: CROWN_SIZE }} />}
      {order !== undefined && (
        <img className="actor-order" data-badge={`ordem-${order}`} src={artUrl("ordem", `ordem-${order}`)} alt="" draggable={false} style={{ left: w / 2 - 4, top: head + 2, width: ORDER_SIZE, height: ORDER_SIZE }} />
      )}
      {showName && name && (
        <span className="actor-name" style={{ top: face ? -63 : head - (crown ? CROWN_SIZE : 2) }}>
          <span>{name}</span>
          {state === "bot" && <span className="actor-name-bot">bot</span>}
        </span>
      )}
    </div>
  );
});

// --- Veículo ----------------------------------------------------------------------------------------------------------

export interface VehicleHandle {
  /** Pé do veículo no mapa e a direção do movimento (a vista e o espelho saem dela). */
  setPose(x: number, y: number, dx: number, dy: number, opacity?: number): void;
}

const VIEWS: readonly VehicleView[] = ["sw", "nw"];

/** Um veículo com as duas vistas carregadas; a troca é só de opacidade (sem piscar) e o espelho é em torno da âncora. */
export const VehicleActor = forwardRef<VehicleHandle, { readonly kind: VehicleKind; readonly className?: string; readonly id?: string }>(function VehicleActor({ kind, className, id }, ref) {
  const root = useRef<HTMLDivElement>(null);
  const facing = useRef<Facing | undefined>(undefined);
  const faded = useRef(1);
  const show = (f: Facing) => {
    const el = root.current;
    if (!el) return;
    if (facing.current?.view !== f.view) el.setAttribute("data-view", f.view);
    if (facing.current?.mirror !== f.mirror) el.setAttribute("data-mirror", String(f.mirror));
    facing.current = f;
  };
  useImperativeHandle(
    ref,
    () => ({
      setPose(x, y, dx, dy, opacity = 1) {
        show(facingOf(dx, dy, facing.current));
        place(root.current, x, y);
        if (opacity !== faded.current && root.current) {
          root.current.style.opacity = opacity >= 1 ? "" : opacity.toFixed(2);
          faded.current = opacity;
        }
      },
    }),
    [],
  );
  return (
    <div ref={root} className={`actor actor-vehicle${className ? ` ${className}` : ""}`} data-vehicle={kind} data-actor={id} data-view="sw" data-mirror="false" aria-hidden="true">
      {VIEWS.map((view) => {
        const art = vehicleArt(kind, view);
        return (
          <span key={view} className="actor-vehicle-view" data-view-art={view} data-art={art.file} style={{ ...box(art.size, art.anchor), transformOrigin: `${art.anchor[0] * 100}% ${art.anchor[1] * 100}%` }}>
            <img src={artUrl("veiculos", art.file)} alt="" draggable={false} />
          </span>
        );
      })}
    </div>
  );
});

// --- Pedestre ---------------------------------------------------------------------------------------------------------

function Pedestrian({ route, innerRef }: { route: PedestrianRoute; innerRef: (el: HTMLDivElement | null) => void }) {
  const [fw, fh] = PEDESTRIAN_FRAME.size;
  const start = pedestrianAt(route, 0);
  return (
    <div ref={innerRef} className="actor actor-person" data-actor={route.id} data-look={route.look} aria-hidden="true" style={{ transform: `translate3d(${start.x.toFixed(2)}px, ${start.y.toFixed(2)}px, 0)`, zIndex: footZ(start.y) }}>
      <span className="actor-person-frame" style={box(PEDESTRIAN_FRAME.size, PEDESTRIAN_FRAME.anchor)}>
        <img
          className="actor-person-strip"
          src={artUrl("pessoas", `pessoa-${route.look}`)}
          alt=""
          draggable={false}
          style={{ width: fw * PEDESTRIAN_FRAME.frames, height: fh, animationDuration: `${(PEDESTRIAN_FRAME.frames / PEDESTRIAN_FPS).toFixed(3)}s`, animationDelay: `${(-route.offset * 2).toFixed(2)}s` }}
        />
      </span>
    </div>
  );
}

// --- Ambiente: trânsito e pedestres -------------------------------------------------------------------------------------

/**
 * Trânsito e pedestres num único inscrito no loop do mapa (para com a aba oculta, junto com o loop). Com movimento
 * reduzido, os veículos ficam parados e não há pedestres; em qualidade baixa, sem pedestres.
 */
export function AmbientActors({ runtime, reserved = 0 }: { runtime: MapRuntime; reserved?: number }) {
  const plan = useMemo(() => ambientPlan(runtime.quality, runtime.reducedMotion, reserved), [runtime.quality, runtime.reducedMotion, reserved]);
  const vehicles = useRef(new Map<string, VehicleHandle>());
  const people = useRef(new Map<string, HTMLDivElement>());

  useEffect(() => {
    const draw = (now: number) => {
      for (const t of plan.traffic) {
        const pose = trafficAt(t, now);
        vehicles.current.get(t.id)?.setPose(pose.x, pose.y, pose.dx, pose.dy, pose.opacity);
      }
      for (const p of plan.pedestrians) {
        const at = pedestrianAt(p, now);
        place(people.current.get(p.id) ?? null, at.x, at.y);
      }
    };
    // Parado: um quadro só, na fase inicial de cada rota.
    draw(0);
    if (!plan.moving) return;
    return runtime.loop.add((now) => draw(now));
  }, [plan, runtime.loop]);

  return (
    <div className="town-ambient" data-moving={plan.moving ? "true" : "false"} data-pedestrians={plan.pedestrians.length}>
      {plan.traffic.map((t: TrafficRoute) => (
        <VehicleActor
          key={t.id}
          kind={t.kind}
          id={t.id}
          className="actor-traffic"
          ref={(h) => {
            if (h) vehicles.current.set(t.id, h);
            else vehicles.current.delete(t.id);
          }}
        />
      ))}
      {plan.pedestrians.map((p) => (
        <Pedestrian
          key={p.id}
          route={p}
          innerRef={(el) => {
            if (el) people.current.set(p.id, el);
            else people.current.delete(p.id);
          }}
        />
      ))}
    </div>
  );
}
