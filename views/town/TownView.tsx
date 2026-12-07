import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { preload } from "react-dom";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import type { TravelMode } from "../../rules";
import type { StageProps } from "../../viewkit";
import {
  IMAGE,
  PAWN_HEIGHT,
  destinations as sceneDestinations,
  LIFT,
  CATEGORY_LABEL,
  doorPoint,
  occluders,
  pinTip,
  townLiftPath,
  townPath,
  townPathLength,
  townPositionOnPath,
} from "../../viewkit/town";
import type { TownDestination } from "../../viewkit/town";
import { alternativesHint, chosenOption, footShortfall, quoteSavings } from "../../viewkit/travel";
import type { TripOption } from "../../viewkit/travel";
import { walkProgress } from "../../viewkit/walk";
import { Character2D } from "../a/Character2D";
import type { Character2DHandle } from "../a/Character2D";
import { useHoursTarget } from "./preview";
import { TripChooser } from "./TripChooser";
import { LiftCabin, Vehicle } from "./Vehicle";
import type { VehicleHandle } from "./Vehicle";
import { ArtPicture, townArt, useArtLevel } from "./ArtPicture";
import { artSources } from "../../viewkit/art";
import { MapStage, useMapRuntime } from "./MapStage";
import type { MapStageHandle } from "./MapStage";
import { PinChips, pinUrl, ringUrl } from "./MapPins";
import type { ChipItem } from "./MapPins";
import { MiniMap } from "./MiniMap";
import { HudIcon } from "./hud/HudIcon";
import "./town.css";

// Cidade litoral: a arte pré-renderizada (1672×941) é a camada de base do palco do mapa. Áreas clicáveis, destaque,
// oclusores e o boneco ficam nas outras camadas, em pixels da imagem. Cada lugar tem um pino da sua categoria; o nome
// aparece num chip só no pino ativo, e o nome do destino em foco também fica na faixa do topo.

const pctX = (x: number) => `${((x / IMAGE.width) * 100).toFixed(3)}%`;
const pctY = (y: number) => `${((y / IMAGE.height) * 100).toFixed(3)}%`;
const identity = (x: number, y: number) => ({ x, y });
const PAWN_SIZE = PAWN_HEIGHT / 2.1;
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

export default function TownView({ state, events, destinations: places, dispatch, walk, outfit, selectedId, onSelect }: StageProps) {
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<MapStageHandle>(null);
  const runtime = useMapRuntime();
  const pawn = useRef<Character2DHandle>(null);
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

  useLayoutEffect(() => {
    pawn.current?.setOutfit(outfit);
  }, [outfit]);

  // Meio de deslocamento da viagem em curso: a pé (o boneco anda), de ônibus ou de carro (o veículo anda pela rua e o
  // boneco some até chegar) ou pelo elevador da torre (mesmo prédio: a cabine sobe ou desce pela fachada).
  const kind = walk?.kind ?? "foot";
  const vehicle = walk && (kind === "bus" || kind === "car") ? kind : null;
  const lifting = walk !== null && kind === "lift";

  // Boneco: na porta quando parado; pelas ruas enquanto anda. A rolagem o acompanha (sempre mostra o local atual).
  useEffect(() => {
    const handle = pawn.current;
    if (!handle) return;
    const follow = (x: number, y: number) => stage.current?.focus(x, y);
    const { loop } = runtime;
    if (!walk) {
      const door = doorPoint(state.placeId);
      handle.setPose(door.x, door.y, 0, 0, 0);
      follow(door.x, door.y);
      return;
    }
    if (lifting) {
      // Sobe ou desce pela torre: a cabine vai do andar de um lugar ao do outro; o boneco reaparece na porta do destino.
      const [a, b] = townLiftPath(walk.from, walk.to);
      const door = doorPoint(walk.to);
      handle.setPose(door.x, door.y, 0, 0, 0);
      const place = (t: number) => {
        const y = a.y + (b.y - a.y) * easeInOut(t);
        liftRef.current?.setAttribute("transform", `translate(${a.x} ${y.toFixed(2)})`);
        follow(a.x, y);
      };
      const frame = () => {
        const t = walkProgress(walk, performance.now());
        place(t);
        return t < 1;
      };
      if (walk.reduced) place(1);
      else if (frame()) return loop.add(frame);
      return;
    }
    const path = townPath(walk.from, walk.to);
    const total = townPathLength(path);
    if (vehicle) {
      // O boneco está dentro do veículo: já fica na porta do destino e só reaparece quando a viagem acaba.
      const end = path[path.length - 1];
      handle.setPose(end.x, end.y, 0, 0, 0);
      const drive = (t: number) => {
        const s = townPositionOnPath(path, t);
        const tilt = Math.max(-14, Math.min(14, Math.atan2(s.dy, Math.abs(s.dx) < 0.05 ? 1 : Math.abs(s.dx)) * 18));
        vehicleRef.current?.setPose(s.x, s.y, s.dx, walk.reduced ? 0 : tilt, walk.reduced ? 0 : Math.abs(Math.sin(((t * total) / 30) * Math.PI)) * 1.6);
        follow(s.x, s.y);
      };
      const frame = () => {
        const t = walkProgress(walk, performance.now());
        drive(t);
        return t < 1;
      };
      if (walk.reduced) drive(1);
      else if (frame()) return loop.add(frame);
      return;
    }
    const frame = () => {
      const t = walkProgress(walk, performance.now());
      const s = townPositionOnPath(path, t);
      const phase = ((t * total) / 24) * Math.PI;
      handle.setPose(s.x, s.y, s.dx, Math.sin(phase), Math.abs(Math.sin(phase)) * 4);
      follow(s.x, s.y);
      if (t < 1) return true;
      handle.setPose(s.x, s.y, 0, 0, 0);
      return false;
    };
    if (frame()) return loop.add(frame);
  }, [walk, state.placeId, size.w, size.h, runtime]);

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
  // Sem horas para ir (e sem outra forma que sirva): o destino continua à vista, mas não anda; o motivo fica escrito.
  const shownShort = shown && !shownInfo?.isCurrent ? footShortfall(shownTrip, state.hours) : 0;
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
    if (d.id !== state.placeId && (touch || trip?.alternatives || footShortfall(trip, state.hours) > 0)) setSelected(d.id);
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
  const chipIds = [...new Set([shownId, walk?.to].filter((id): id is string => typeof id === "string"))];
  const chips: ChipItem[] = chipIds.flatMap((id) => {
    const d = sceneDestinations.find((x) => x.id === id);
    if (!d) return [];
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
            <>
              <svg className="town-pawn" viewBox={`0 0 ${IMAGE.width} ${IMAGE.height}`} aria-hidden="true" focusable="false" data-moving={walk ? kind : undefined}>
                <g style={vehicle || lifting ? { display: "none" } : undefined} data-hidden={vehicle || lifting ? "true" : undefined}>
                  <Character2D ref={pawn} project={identity} size={PAWN_SIZE} />
                </g>
                {vehicle && <Vehicle ref={vehicleRef} kind={vehicle} />}
              </svg>
              {/* Recortes da arte sobre o boneco: postes e árvores na frente dele. */}
              {occluders.map((o) => (
                <div
                  key={o.id}
                  className="town-occ"
                  data-occluder={o.id}
                  style={{ clipPath: `polygon(${o.points.map(([x, y]) => `${pctX(x)} ${pctY(y)}`).join(", ")})` }}
                >
                  <ArtPicture art={ART} level={artLevel} alt="" draggable={false} />
                </div>
              ))}
            </>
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
                const short = place.isCurrent ? 0 : footShortfall(place.trip, state.hours);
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
                      aria-disabled={short > 0 ? "true" : undefined}
                      aria-label={`${d.label}, ${CATEGORY_LABEL[d.category]}, ${place.isCurrent ? "local atual" : `caminhar, ${place.hours} h${place.trip?.options[0].quote.sameBuilding ? ", mesmo prédio, pelo elevador" : ""}${place.trip?.alternatives ? ", com outras formas de ir" : ""}${short > 0 ? `, faltam ${short} h` : ""}`}`}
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
      <div className="town-banner" ref={bannerRef} data-state={walk ? "walking" : shown ? "preview" : "here"} data-fit={bannerFit.fit ? undefined : "no"} style={bannerFit.style}>
        {!walk && !shown && <HudIcon name="destinos" size={18} className="town-banner-pin" />}
        <span className="town-banner-kicker">{walk ? MOVING_KICKER[kind] : shown ? (shownInfo?.isCurrent ? "Você está aqui" : "Destino") : "Você está em"}</span>
        <h2>{bannerName}</h2>
        {!walk && shown && !shownInfo?.isCurrent && (
          <span className="town-banner-cost" aria-label={`Custo: ${shownInfo?.hours} horas`}>{shownInfo?.hours} h</span>
        )}
        {shownShort > 0 && <span className="town-banner-short" id="town-short">faltam {shownShort} h</span>}
        {touchSelected && shown && (
          <button
            type="button"
            className="town-banner-go"
            aria-disabled={shownShort > 0 ? "true" : undefined}
            aria-describedby={shownShort > 0 ? "town-short" : undefined}
            aria-label={`Ir para ${shown.label}, ${shownInfo?.hours} h`}
            onClick={() => shownShort === 0 && go(shown.id)}
          >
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
      </div>
      <PinChips stage={stage} items={chips} selectedId={selected ?? shownId} phone={sheet} width={size.w} height={size.h} />
      {sheet && <MiniMap stage={stage} players={miniPlayers} width={size.w} height={size.h} />}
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
