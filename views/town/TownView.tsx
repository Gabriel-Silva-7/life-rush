import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { preload } from "react-dom";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { careerLevel } from "../../rules";
import type { TravelMode } from "../../rules";
import type { StageProps } from "../../viewkit";
import {
  IMAGE,
  destinations as sceneDestinations,
  LIFT,
  CATEGORY_LABEL,
  doorPoint,
  occluders,
  pinTip,
  townLiftPath,
  townPath,
} from "../../viewkit/town";
import type { TownDestination } from "../../viewkit/town";
import { alternativesHint, chosenOption, quoteSavings } from "../../viewkit/travel";
import type { TripOption } from "../../viewkit/travel";
import { walkProgress } from "../../viewkit/walk";
import { footZ, headingAt, leaderOf, makeRoute, orderBadges, pawnColorOf, pawnState, pointAt, spreadPawns } from "../../viewkit/actors";
import { AmbientActors, Pawn, VehicleActor } from "./Actors";
import type { PawnHandle, VehicleHandle } from "./Actors";
import { useHoursTarget } from "./preview";
import { TripChooser } from "./TripChooser";
import { LiftCabin } from "./Vehicle";
import { ArtPicture, townArt, useArtLevel } from "./ArtPicture";
import { artSources } from "../../viewkit/art";
import { pageUsesAvif, pickArtUrl } from "../../viewkit/preload";
import { visibleSprites } from "../../viewkit/mapStage";
import { MapStage, useMapRuntime } from "./MapStage";
import type { MapStageHandle, SpriteLevel } from "./MapStage";
import { PinChips, pinUrl, ringUrl } from "./MapPins";
import type { ChipItem } from "./MapPins";
import { MiniMap } from "./MiniMap";
import { HudIcon } from "./hud/HudIcon";
import "./town.css";

// Cidade litoral: a arte pré-renderizada (1672×941) é a camada de base do palco do mapa. Áreas clicáveis, destaque,
// oclusores e o boneco ficam nas outras camadas, em pixels da imagem. Cada lugar tem um pino da sua categoria; o nome
// aparece junto ao pino e o destino em foco também fica na faixa do topo.

const pctX = (x: number) => `${((x / IMAGE.width) * 100).toFixed(3)}%`;
const pctY = (y: number) => `${((y / IMAGE.height) * 100).toFixed(3)}%`;
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
/** Texto da faixa durante o deslocamento, conforme o meio. */
const MOVING_KICKER = { foot: "Caminhando para", bus: "De ônibus para", car: "De carro para", lift: "No elevador para" } as const;
// Telefone (mesmo corte do CSS): a escolha de viagem vira uma folha embaixo da tela; no desktop, um balão junto do destino.
const PHONE_MAX_WIDTH = 640;
const CHOOSER_WIDTH = 384;
const CHOOSER_HEIGHT = 300;
// Faixa livre do mapa no telefone (abaixo do HUD e da faixa do destino, acima da folha): o destino selecionado rola até ela.
const PHONE_BAND_TOP = 300;
const PHONE_SHEET_HEIGHT = 410;
const ART = townArt.get("litoral")!;
/**
 * Desenhos do palco (lotes). Nenhuma situação da cidade está ligada: as regras ainda não têm uma semana de festa (rifa
 * e quermesse são cartas de cada jogador), então a barraquinha fica guardada até existir esse estado.
 */
const CITY_SPRITES = visibleSprites(new Set());
/** O nome do desenho em content/town.json é o nome da arte em src/assets/town/. */
const spriteUrl = (file: string, level: SpriteLevel) => {
  const set = townArt.get(file);
  return set ? pickArtUrl(set, level, pageUsesAvif()) : undefined;
};

export default function TownView({ state, events, destinations: places, dispatch, walk, selectedId, onSelect, presence, replayPawn }: StageProps) {
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<MapStageHandle>(null);
  const runtime = useMapRuntime();
  const pawn = useRef<PawnHandle>(null);
  const vehicleRef = useRef<VehicleHandle>(null);
  const liftRef = useRef<SVGGElement>(null);
  const artRef = useRef<HTMLImageElement>(null);
  // O 1× da cidade é o primeiro quadro: pedido cedo e com prioridade. O 2× (se houver) vem depois, em segundo plano.
  const first = artSources(ART, 1)[0];
  preload(first.url, { as: "image", type: first.type, fetchPriority: "high" });
  // O 2× entra quando a tela pede mais pixels que o 1× tem: aparelho denso ou câmera aproximada (DPR × zoom > 1).
  const [zoomDemand, setZoomDemand] = useState(false);
  const artLevel = useArtLevel(ART, artRef, zoomDemand);
  const pointerType = useRef("mouse");
  // Modalidade da última entrada: foco só vira destaque quando veio do teclado (clique de mouse deixa o botão focado).
  const usingPointer = useRef(false);
  const [size, setSize] = useState({ w: 1280, h: 720 });
  const [hover, setHover] = useState<string | null>(null);
  // Foco por teclado separado do mouse: sair com o mouse de um destino não apaga o destaque de quem está focado.
  const [focused, setFocused] = useState<string | null>(null);
  // Destino selecionado (aguardando confirmação). Vem do App quando há lista de Destinos; sozinho, vale o estado local.
  const [localSelected, setLocalSelected] = useState<string | null>(null);
  const selected = selectedId !== undefined ? selectedId : localSelected;
  const setSelected = onSelect ?? setLocalSelected;
  // Modo marcado na escolha de viagem (só estado de tela): a pé por padrão, e marcar nunca cobra.
  const [pick, setPick] = useState<TravelMode>("foot");
  const [anchor, setAnchor] = useState<CSSProperties | undefined>(undefined);
  const stamp = useRef({ events, n: 0 });
  if (stamp.current.events !== events) stamp.current = { events, n: stamp.current.n + 1 };
  const rejected = events.find((event) => event.type === "WalkRejected");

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

  // A pé o peão anda, e no transporte o retrato acompanha o veículo ou a cabine.
  const kind = walk?.kind ?? "foot";
  const vehicle = walk && (kind === "bus" || kind === "car") ? kind : null;
  const lifting = walk !== null && kind === "lift";

  // Peões de todos os jogadores, na porta do lugar de cada um (em fila quando dividem a porta, para o lado sem lote). O de quem joga
  // neste aparelho é o que anda; os outros só aparecem onde estão.
  const leader = leaderOf(state.players);
  const orders = orderBadges(state);
  const pawns = spreadPawns(
    (replayPawn ? [{ ...replayPawn, kind: "bot" as const, placeId: state.placeId, pet: null }] : state.players).map((p) => {
      const self = replayPawn !== undefined || p.index === state.viewer;
      const door = doorPoint(self ? state.placeId : p.placeId);
      return { index: p.index, name: p.name, kind: p.kind, pet: p.pet, self, x: door.x, y: door.y };
    }),
  );
  const ownPortrait = replayPawn?.portraitId ?? state.players.find((p) => p.index === state.viewer)?.portraitId;
  const jobLevel = replayPawn?.jobLevel ?? careerLevel(state.player);
  const mood = replayPawn ? "feliz" : walk ? "neutro" : state.player.hours <= 0 ? "cansado" : state.player.housing.evictionCard ? "preocupado" : "neutro";
  const selfSpot = pawns.find((p) => p.self) ?? { ...doorPoint(state.placeId), index: state.viewer };

  // Peão: na porta quando parado; pelas ruas enquanto anda. A rolagem o acompanha (sempre mostra o local atual). Com
  // movimento reduzido nada desliza: o peão salta para o destino e o veículo aparece parado na chegada. Antes da
  // pintura: o peão nunca aparece um quadro na porta do destino antes de sair.
  useLayoutEffect(() => {
    const handle = pawn.current;
    if (!handle) return;
    const follow = (x: number, y: number) => stage.current?.focus(x, y);
    const { loop } = runtime;
    const still = walk?.reduced === true || runtime.reducedMotion;
    if (!walk) {
      handle.setPose(selfSpot.x, selfSpot.y);
      follow(selfSpot.x, selfSpot.y);
      return;
    }
    if (lifting) {
      // A cabine vai de um andar ao outro da torre.
      const [a, b] = townLiftPath(walk.from, walk.to);
      const door = doorPoint(walk.to);
      handle.setPose(door.x, door.y);
      const place = (t: number) => {
        const y = a.y + (b.y - a.y) * easeInOut(t);
        liftRef.current?.setAttribute("transform", `translate(${a.x} ${y.toFixed(2)})`);
        if (ownPortrait) handle.setPose(a.x, y);
        follow(a.x, y);
      };
      const frame = () => {
        const t = walkProgress(walk, performance.now());
        place(t);
        return t < 1 && walk.pausedAt === undefined;
      };
      if (still) place(1);
      else if (frame()) return loop.add(frame);
      return;
    }
    const route = makeRoute(townPath(walk.from, walk.to));
    const end = pointAt(route, route.length);
    if (vehicle) {
      // A vista do veículo segue a direção da rua, com velocidade constante pelo traçado.
      handle.setPose(end.x, end.y);
      const drive = (t: number) => {
        const d = t * route.length;
        const p = pointAt(route, d);
        const h = headingAt(route, d);
        vehicleRef.current?.setPose(p.x, p.y, h.x, h.y);
        if (ownPortrait) handle.setPose(p.x, p.y);
        follow(p.x, p.y);
      };
      const frame = () => {
        const t = walkProgress(walk, performance.now());
        drive(t);
        return t < 1 && walk.pausedAt === undefined;
      };
      if (still) drive(1);
      else if (frame()) return loop.add(frame);
      return;
    }
    if (still) {
      handle.setPose(end.x, end.y);
      follow(end.x, end.y);
      return;
    }
    const frame = () => {
      const t = walkProgress(walk, performance.now());
      const d = t * route.length;
      const p = pointAt(route, d);
      // Passo: o peão sobe um pouco a cada passada (só translate).
      handle.setPose(p.x, p.y, t < 1 ? Math.abs(Math.sin((d / 24) * Math.PI)) * 2.5 : 0);
      follow(p.x, p.y);
      return t < 1 && walk.pausedAt === undefined;
    };
    if (frame()) return loop.add(frame);
  }, [walk, state.placeId, selfSpot.x, selfSpot.y, size.w, size.h, runtime, ownPortrait, lifting, vehicle]);

  useEffect(() => {
    const cam = stage.current;
    if (!cam) return;
    return cam.subscribe((v) => setZoomDemand((typeof window === "undefined" ? 1 : window.devicePixelRatio || 1) * v.s > 1.05));
  }, []);

  // Começou uma caminhada (ou o jogo mudou): a seleção por toque acaba.
  useEffect(() => {
    setSelected(null);
  }, [walk, state.placeId]);

  const nameOf = (id: string) => sceneDestinations.find((d) => d.id === id)?.label ?? id;
  const info = (id: string) => places.find(({ place }) => place.id === id);
  const shownId = walk ? null : (selected ?? hover ?? focused);
  const shown = shownId ? sceneDestinations.find((d) => d.id === shownId) : undefined;
  const shownInfo = shown ? info(shown.id) : undefined;
  const current = sceneDestinations.find((d) => d.id === state.placeId);
  const shownTrip = shownInfo?.trip;
  const sheet = size.w <= PHONE_MAX_WIDTH;
  // Só a pé é útil aqui: segue o atalho de sempre (mouse vai direto; toque seleciona e usa “Ir”). Havendo outro modo que
  // cabe e ajuda, selecionar abre a escolha de viagem e nada é cobrado até a confirmação explícita.
  const choosing = selected !== null && !walk && info(selected)?.trip?.alternatives === true;
  const touchSelected = shown !== undefined && selected === shown.id && !shownInfo?.isCurrent && !choosing;
  // O relógio mostra a fatia do destino visto (mouse, foco ou toque); com a escolha de viagem aberta, a do modo marcado.
  const seenMode = choosing && shownTrip ? (chosenOption(shownTrip, pick)?.mode ?? "foot") : "foot";
  useHoursTarget("map", shown && !shownInfo?.isCurrent ? { kind: "trip", to: shown.id, mode: seenMode } : null);

  function go(id: string, option?: TripOption) {
    setSelected(null);
    // A pé é o `Walk{to}` de sempre; ônibus e carro levam modo e pagamento explícitos (a cotação vem das regras).
    dispatch(option?.action ?? { type: "Walk", to: id });
  }

  function onHitClick(d: TownDestination) {
    const touch = pointerType.current === "touch" || pointerType.current === "pen";
    const trip = info(d.id)?.trip;
    // O lugar onde já se está só abre o menu dele (nada de andar nem de custo); outro destino segue o atalho de sempre.
    // Faltar tempo não muda nada aqui: o clique tenta andar e as regras recusam sem gastar ("Não dá mais tempo esta semana").
    if (d.id !== state.placeId && (touch || trip?.alternatives)) setSelected(d.id);
    else go(d.id);
  }

  // Selecionou outro destino: a escolha volta ao padrão (a pé) e a câmera leva o lugar ao centro com uma animação curta
  // (direto, com movimento reduzido). No telefone, com a escolha de viagem aberta, o destino vai para a faixa livre do
  // mapa; no desktop o balão fica ao lado dele. O nome, o pino e a porta continuam à vista.
  useLayoutEffect(() => {
    setPick("foot");
    const dest = selected ? sceneDestinations.find((d) => d.id === selected) : undefined;
    const cam = stage.current;
    if (!dest || !cam) {
      setAnchor(undefined);
      return;
    }
    const cx = (dest.rect[0] + dest.rect[2]) / 2;
    const cy = (dest.rect[1] + dest.rect[3]) / 2;
    if (!choosing || sheet) {
      let at: [number, number] | undefined;
      if (choosing) {
        // O topo livre acompanha a altura real do HUD (medida na tela); sem a medida, vale o padrão.
        const hudBottom = root.current ? parseFloat(getComputedStyle(root.current).getPropertyValue("--town-hud-bottom")) : NaN;
        const bandTop = Number.isFinite(hudBottom) ? hudBottom + 62 : PHONE_BAND_TOP;
        // Enquanto a escolha está aberta o mapa ganha uma folga embaixo, então o destino sempre consegue subir até a
        // faixa livre, mesmo nos prédios da metade de baixo.
        at = [size.w / 2, (bandTop + (size.h - PHONE_SHEET_HEIGHT)) / 2];
      }
      cam.focus(cx, cy, { animate: true, at });
      setAnchor(undefined);
      return;
    }
    cam.focus(cx, cy, { animate: true });
    const v = cam.target();
    const left = Math.min(Math.max(8, cx * v.s + v.x - CHOOSER_WIDTH / 2), Math.max(8, size.w - CHOOSER_WIDTH - 8));
    const below = dest.rect[3] * v.s + v.y + 8;
    const above = dest.rect[1] * v.s + v.y - 8;
    setAnchor(below + CHOOSER_HEIGHT <= size.h ? { left, top: below } : { left, top: Math.max(64, above - CHOOSER_HEIGHT) });
  }, [selected, choosing, sheet, size.w, size.h]);

  // Pino ativo por cima dos outros: o selecionado (ou em foco) é desenhado por último.
  const pinOrder = [...sceneDestinations].sort((a, b) => Number(a.id === (selected ?? shownId)) - Number(b.id === (selected ?? shownId)));
  // Chip com o nome: só no pino ativo (seleção, mouse, foco) e no destino da viagem em curso.
  const activeChip = walk?.to ?? shownId;
  const chips: ChipItem[] = sceneDestinations.flatMap((d) => {
    if (((!sheet || replayPawn) && d.id !== activeChip) || !info(d.id)) return [];
    const tip = pinTip(d);
    return [{ id: d.id, label: d.label, x: tip.x, y: tip.y }];
  });
  const miniPlayers = state.players.map((p) => ({ index: p.index, name: p.name, placeId: p.index === state.viewer ? state.placeId : p.placeId, self: p.index === state.viewer }));

  const bannerName = walk ? nameOf(walk.to) : (shown?.label ?? current?.label ?? "");
  // Faixa do topo no desktop: centralizada entre o HUD (esquerda) e os botões (direita). Sem espaço, a faixa de “Você
  // está em” some (o lugar atual já tem o anel no mapa) e as outras descem para baixo da fileira de botões.
  const bannerRef = useRef<HTMLDivElement>(null);
  const [bannerFit, setBannerFit] = useState<{ fit: boolean; style?: CSSProperties }>({ fit: true });
  useLayoutEffect(() => {
    const el = bannerRef.current;
    const box = root.current?.getBoundingClientRect();
    const scope = root.current?.closest(".proto");
    const corner = scope?.querySelector(".town-corner")?.getBoundingClientRect();
    const hud = scope?.querySelector(".town-status")?.getBoundingClientRect();
    if (sheet || !el || !box || !corner || corner.width === 0) {
      setBannerFit((f) => (f.fit ? f : { fit: true }));
      return;
    }
    const w = el.offsetWidth;
    const left = (size.w - w) / 2;
    const right = left + w;
    const cornerLeft = corner.left - box.left;
    const hudRight = hud && hud.width > 0 ? hud.right - box.left : 0;
    if (right <= cornerLeft - 8 && left >= hudRight + 8) {
      setBannerFit((f) => (f.fit ? f : { fit: true }));
      return;
    }
    const center = Math.min(size.w - 8 - w / 2, Math.max(hudRight + 8 + w / 2, size.w / 2));
    setBannerFit({ fit: false, style: { top: Math.round(corner.bottom - box.top + 8), left: Math.round(center) } });
  }, [bannerName, size.w, size.h, sheet, walk, shownId]);

  const background = "#3aa7c4";
  return (
    <div className="town" ref={root} data-view="cidade" data-place={state.placeId} style={{ background }} onKeyDown={(e) => {
        usingPointer.current = false;
        if (e.key === "Escape" && selected) {
          // Cancelar a seleção não cobra nada e devolve o foco ao destino que estava selecionado.
          root.current?.querySelector<HTMLElement>(`.town-hit[data-place="${selected}"]`)?.focus();
          setSelected(null);
        }
      }}>
      <MapStage
        ref={stage}
        width={size.w}
        height={size.h}
        runtime={runtime}
        sprites={CITY_SPRITES}
        spriteUrl={spriteUrl}
        extraBottom={choosing && sheet ? PHONE_SHEET_HEIGHT : 0}
        onPointerDown={(e: ReactPointerEvent) => {
          pointerType.current = e.pointerType || "mouse";
          usingPointer.current = true;
        }}
        onTapBackground={() => setSelected(null)}
        layers={{
          base: (
            <ArtPicture art={ART} level={artLevel} imgRef={artRef} className="town-art" fetchPriority="high" alt="Cidade litorânea de Life Rush vista de cima: ruas em diagonal, praça com fonte, torre residencial, mercado, cinema, terminal, clínica, academia, lojas, praia à esquerda." draggable={false} />
          ),
          atores: (
            <div className="town-actors" data-moving={walk ? kind : undefined}>
              <AmbientActors runtime={runtime} reserved={walk && !lifting ? 1 : 0} />
              {pawns.map((p) => {
                const seat = presence?.(p.index) ?? null;
                return (
                  <Pawn
                    key={p.index}
                    ref={p.self ? pawn : undefined}
                    index={p.index}
                    color={pawnColorOf(p.index)}
                    x={p.x}
                    y={p.y}
                    self={p.self}
                    name={p.name}
                    showName={presence !== undefined}
                    state={pawnState(p.kind, seat)}
                    crown={leader === p.index}
                    order={orders.get(p.index)}
                    face={p.self && ownPortrait ? { id: ownPortrait, jobLevel, mood } : undefined}
                    pet={p.pet}
                    riding={p.self && (vehicle !== null || lifting)}
                    hidden={p.self && !ownPortrait && (vehicle !== null || lifting)}
                    moving={p.self && walk !== null && kind === "foot"}
                  />
                );
              })}
              {vehicle && <VehicleActor ref={vehicleRef} kind={vehicle} className="town-vehicle" />}
              {/* Recortes da arte sobre os atores: postes e árvores na frente de quem passa atrás deles (ordem pelo pé). */}
              {occluders.map((o) => {
                // Cada recorte é uma camada só do tamanho dele (a arte inteira deslocada por dentro), não do mapa todo.
                const xs = o.points.map(([x]) => x);
                const ys = o.points.map(([, y]) => y);
                const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
                return (
                  <div
                    key={o.id}
                    className="town-occ"
                    data-occluder={o.id}
                    style={{
                      left: x0,
                      top: y0,
                      width: Math.max(...xs) - x0,
                      height: Math.max(...ys) - y0,
                      clipPath: `polygon(${o.points.map(([x, y]) => `${x - x0}px ${y - y0}px`).join(", ")})`,
                      zIndex: footZ(Math.max(...ys)),
                    }}
                  >
                    <ArtPicture art={ART} level={artLevel} alt="" draggable={false} style={{ left: -x0, top: -y0, width: IMAGE.width, height: IMAGE.height }} />
                  </div>
                );
              })}
            </div>
          ),
          estados: (
            <svg className="town-hi" viewBox={`0 0 ${IMAGE.width} ${IMAGE.height}`} aria-hidden="true" focusable="false">
              {shown && (
                <g data-highlight={shown.id}>
                  {/* Sombra desenhada (o mapa não usa filtros). */}
                  <rect
                    x={shown.rect[0] - 4}
                    y={shown.rect[1] - 1}
                    width={shown.rect[2] - shown.rect[0] + 8}
                    height={shown.rect[3] - shown.rect[1] + 8}
                    rx="18"
                    fill="none"
                    stroke="#3b2a20"
                    strokeWidth="12"
                    opacity="0.16"
                  />
                  <rect
                    x={shown.rect[0] - 4}
                    y={shown.rect[1] - 4}
                    width={shown.rect[2] - shown.rect[0] + 8}
                    height={shown.rect[3] - shown.rect[1] + 8}
                    rx="18"
                    fill="rgba(255,255,255,0.14)"
                    stroke="#3b2a20"
                    strokeWidth="7"
                    opacity="0.55"
                  />
                  <rect
                    x={shown.rect[0] - 4}
                    y={shown.rect[1] - 4}
                    width={shown.rect[2] - shown.rect[0] + 8}
                    height={shown.rect[3] - shown.rect[1] + 8}
                    rx="18"
                    fill="none"
                    stroke="#fff6d8"
                    strokeWidth="3.5"
                  />
                </g>
              )}
              {/* A cabine do elevador fica acima dos pinos da torre, para a subida aparecer. */}
              {lifting && (
                <g ref={liftRef}>
                  <LiftCabin width={LIFT.cabin[0]} height={LIFT.cabin[1]} x={0} y={0} />
                </g>
              )}
            </svg>
          ),
          pins: (
            <>
              {/* Prédio inteiro: atalho de toque e mouse para o mesmo lugar do pino (o pino é o botão acessível). */}
              {sceneDestinations.map((d) => {
                const [x0, y0, x1, y1] = d.rect;
                return (
                  <div
                    key={d.id}
                    className="town-area"
                    data-area={d.id}
                    aria-hidden="true"
                    style={{ left: pctX(x0), top: pctY(y0), width: pctX(x1 - x0), height: pctY(y1 - y0) }}
                    onClick={() => info(d.id) && onHitClick(d)}
                    onPointerEnter={(e) => e.pointerType === "mouse" && setHover(d.id)}
                    onPointerLeave={() => setHover((h) => (h === d.id ? null : h))}
                  />
                );
              })}
              {pinOrder.map((d) => {
                const place = info(d.id);
                if (!place) return null;
                const shake = rejected?.type === "WalkRejected" && rejected.to === d.id;
                const tip = pinTip(d);
                const active = d.id === selected || (d.id === shownId && !place.isCurrent);
                return (
                  <div
                    key={`${d.id}${shake ? `:${stamp.current.n}` : ""}`}
                    className="town-pin-anchor"
                    data-pin={d.id}
                    data-category={d.category}
                    data-selected={active ? "true" : undefined}
                    data-current={place.isCurrent ? "true" : undefined}
                    style={{ left: tip.x, top: tip.y }}
                  >
                    {(active || place.isCurrent) && <img className="town-pin-ring" src={ringUrl()} alt="" draggable={false} />}
                    <button
                      type="button"
                      className={`town-hit${place.isCurrent ? " is-current" : ""}${shake ? " is-rejected" : ""}`}
                      data-place={d.id}
                      title={d.note}
                      aria-label={`${d.label}, ${CATEGORY_LABEL[d.category]}, ${place.isCurrent ? "local atual" : `caminhar${place.trip?.options[0].quote.sameBuilding ? ", mesmo prédio, pelo elevador" : ""}${place.trip?.alternatives ? ", com outras formas de ir" : ""}`}`}
                      onClick={() => onHitClick(d)}
                      onPointerEnter={(e) => e.pointerType === "mouse" && setHover(d.id)}
                      onPointerLeave={() => setHover((h) => (h === d.id ? null : h))}
                      onFocus={() => !usingPointer.current && setFocused(d.id)}
                      onBlur={() => setFocused((f) => (f === d.id ? null : f))}
                    >
                      <img className="town-pin-img" src={pinUrl(d.category)} alt="" draggable={false} />
                    </button>
                  </div>
                );
              })}
            </>
          ),
        }}
      />
      {!replayPawn && <div className="town-banner" ref={bannerRef} data-state={walk ? "walking" : shown ? "preview" : "here"} data-fit={bannerFit.fit ? undefined : "no"} style={bannerFit.style}>
        {!walk && !shown && <HudIcon name="destinos" size={18} className="town-banner-pin" />}
        <span className="town-banner-kicker">{walk ? MOVING_KICKER[kind] : shown ? (shownInfo?.isCurrent ? "Você está aqui" : "Destino") : "Você está em"}</span>
        <h2>{bannerName}</h2>
        {touchSelected && shown && (
          <button type="button" className="town-banner-go" aria-label={`Ir para ${shown.label}`} onClick={() => go(shown.id)}>
            Ir
          </button>
        )}
        {!walk && shown && !shownInfo?.isCurrent && shownTrip?.options[0].quote.sameBuilding && (
          <span className="town-banner-detail">Mesmo prédio: sem deslocamento, só o elevador</span>
        )}
        {!walk && shown && !shownInfo?.isCurrent && shownTrip && !choosing && (shownTrip.options[0].quote.sleepSaved > 0 || alternativesHint(shownTrip)) && (
          <span className="town-banner-detail">
            {[...quoteSavings(shownTrip.options[0].quote), alternativesHint(shownTrip)].filter(Boolean).join(" · ")}
          </span>
        )}
      </div>}
      <PinChips stage={stage} town={root} items={chips} selectedId={activeChip} phone={sheet} width={size.w} height={size.h} />
      {!replayPawn && sheet && <MiniMap stage={stage} players={miniPlayers} width={size.w} height={size.h} />}
      {choosing && selected && !walk && info(selected)?.trip && (
        <TripChooser
          placeName={nameOf(selected)}
          trip={info(selected)!.trip!}
          mode={pick}
          onMode={setPick}
          onConfirm={(option) => go(selected, option)}
          onCancel={() => {
            root.current?.querySelector<HTMLElement>(`.town-hit[data-place="${selected}"]`)?.focus();
            setSelected(null);
          }}
          sleepActive={state.player.restBonus !== null}
          sheet={sheet}
          style={anchor}
        />
      )}
    </div>
  );
}
