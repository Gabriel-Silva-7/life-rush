import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import type { TravelMode } from "../../rules";
import type { StageProps } from "../../viewkit";
import {
  IMAGE,
  PAWN_HEIGHT,
  destinations as sceneDestinations,
  doorPoint,
  occluders,
  townLayout,
  townPath,
  townPathLength,
  townPositionOnPath,
} from "../../viewkit/town";
import type { TownDestination } from "../../viewkit/town";
import { alternativesHint, quoteSavings } from "../../viewkit/travel";
import type { TripOption } from "../../viewkit/travel";
import { walkProgress } from "../../viewkit/walk";
import { Character2D } from "../a/Character2D";
import type { Character2DHandle } from "../a/Character2D";
import { TripChooser } from "./TripChooser";
import art from "../../src/assets/town/litoral.webp";
import "./town.css";

// Cidade litoral: a arte pré-renderizada (1672×941) é o fundo. Áreas clicáveis, destaque, oclusores e o boneco ficam
// em pixels da imagem. Mapa limpo: sem etiquetas permanentes; o nome do destino fica na faixa do topo.

const pctX = (x: number) => `${((x / IMAGE.width) * 100).toFixed(3)}%`;
const pctY = (y: number) => `${((y / IMAGE.height) * 100).toFixed(3)}%`;
const identity = (x: number, y: number) => ({ x, y });
const PAWN_SIZE = PAWN_HEIGHT / 2.1;
// Telefone (mesmo corte do CSS): a escolha de viagem vira uma folha embaixo da tela; no desktop, um balão junto do destino.
const PHONE_MAX_WIDTH = 640;
const CHOOSER_WIDTH = 384;
const CHOOSER_HEIGHT = 300;
// Faixa livre do mapa no telefone (abaixo do HUD e da faixa do destino, acima da folha): o destino selecionado rola até ela.
const PHONE_BAND_TOP = 176;
const PHONE_SHEET_HEIGHT = 360;
// Os dois acessos da torre ganham um pino fixo e pequeno (são o mesmo prédio): casa = coral, cobertura = dourado.
const TOWER_PINS = new Set(["home", "cobertura"]);

function Pin({ dest, large }: { dest: TownDestination; large?: boolean }) {
  const [x, y] = dest.pinAt;
  const gold = dest.id === "cobertura";
  const k = large ? 1.25 : 0.9;
  return (
    <g className="town-pin" data-pin={dest.id} transform={`translate(${x} ${y}) scale(${k})`}>
      <path d="M0 0 C-9 -12 -15 -19 -15 -27 a15 15 0 1 1 30 0 C15 -19 9 -12 0 0Z" fill={gold ? "#f2b632" : "#e8664f"} stroke="#3b2a20" strokeWidth="3" strokeLinejoin="round" />
      {gold ? (
        <path d="M0 -37 L3.6 -29.2 L12 -28.2 L5.9 -22.6 L7.6 -14.2 L0 -18.4 L-7.6 -14.2 L-5.9 -22.6 L-12 -28.2 L-3.6 -29.2Z" fill="#fff6d8" stroke="#3b2a20" strokeWidth="1.6" strokeLinejoin="round" />
      ) : (
        <path d="M-9 -26 L0 -36 L9 -26 V-17 H-9Z M-2.4 -17 V-23 H2.4 V-17" fill="#fff6d8" stroke="#3b2a20" strokeWidth="1.6" strokeLinejoin="round" />
      )}
    </g>
  );
}

export default function TownView({ state, events, destinations: places, dispatch, walk, outfit, selectedId, onSelect }: StageProps) {
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pawn = useRef<Character2DHandle>(null);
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
  const layout = useMemo(() => townLayout(size.w, size.h), [size]);

  useLayoutEffect(() => {
    pawn.current?.setOutfit(outfit);
  }, [outfit]);

  // Boneco: na porta quando parado; pelas ruas enquanto anda. A rolagem o acompanha (sempre mostra o local atual).
  useEffect(() => {
    const handle = pawn.current;
    if (!handle) return;
    const follow = (x: number, y: number) => {
      const box = scroller.current;
      if (!box || !layout.scrollable) return;
      box.scrollLeft = x * layout.scale - size.w / 2;
      box.scrollTop = y * layout.scale - size.h / 2;
    };
    if (!walk) {
      const door = doorPoint(state.placeId);
      handle.setPose(door.x, door.y, 0, 0, 0);
      follow(door.x, door.y);
      return;
    }
    const path = townPath(walk.from, walk.to);
    const total = townPathLength(path);
    let raf = 0;
    const frame = () => {
      const t = walkProgress(walk, performance.now());
      const s = townPositionOnPath(path, t);
      const phase = ((t * total) / 24) * Math.PI;
      handle.setPose(s.x, s.y, s.dx, Math.sin(phase), Math.abs(Math.sin(phase)) * 4);
      follow(s.x, s.y);
      if (t < 1) raf = requestAnimationFrame(frame);
      else handle.setPose(s.x, s.y, 0, 0, 0);
    };
    frame();
    return () => cancelAnimationFrame(raf);
  }, [walk, state.placeId, layout, size.w, size.h]);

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

  function go(id: string, option?: TripOption) {
    setSelected(null);
    // A pé é o `Walk{to}` de sempre; ônibus e carro levam modo e pagamento explícitos (a cotação vem das regras).
    dispatch(option?.action ?? { type: "Walk", to: id });
  }

  function onHitClick(d: TownDestination) {
    const touch = pointerType.current === "touch" || pointerType.current === "pen";
    if (touch || info(d.id)?.trip?.alternatives) setSelected(d.id);
    else go(d.id);
  }

  // Selecionou outro destino: a escolha volta ao padrão (a pé). No telefone, o destino rola para a faixa livre do mapa e
  // no desktop o balão fica ao lado dele; o nome, o pino e a porta continuam à vista.
  useLayoutEffect(() => {
    setPick("foot");
    const dest = selected ? sceneDestinations.find((d) => d.id === selected) : undefined;
    const box = scroller.current;
    if (!dest || !choosing || !box) {
      setAnchor(undefined);
      return;
    }
    const cx = ((dest.rect[0] + dest.rect[2]) / 2) * layout.scale;
    if (sheet) {
      const band = (PHONE_BAND_TOP + (size.h - PHONE_SHEET_HEIGHT)) / 2;
      // Enquanto a escolha está aberta o mapa ganha um espaçador embaixo (abaixo), então o destino sempre consegue subir
      // até a faixa livre, mesmo nos prédios da metade de baixo.
      box.scrollLeft = cx - size.w / 2;
      box.scrollTop = ((dest.rect[1] + dest.rect[3]) / 2) * layout.scale - band;
      setAnchor(undefined);
      return;
    }
    const left = Math.min(Math.max(8, cx - box.scrollLeft - CHOOSER_WIDTH / 2), Math.max(8, size.w - CHOOSER_WIDTH - 8));
    const below = dest.rect[3] * layout.scale - box.scrollTop + 8;
    const above = dest.rect[1] * layout.scale - box.scrollTop - 8;
    setAnchor(below + CHOOSER_HEIGHT <= size.h ? { left, top: below } : { left, top: Math.max(64, above - CHOOSER_HEIGHT) });
  }, [selected, choosing, sheet, layout, size.w, size.h]);

  const background = "#3aa7c4";
  const bannerName = walk ? nameOf(walk.to) : (shown?.label ?? current?.label ?? "");
  return (
    <div className="town" ref={root} data-view="cidade" data-place={state.placeId} style={{ background }} onKeyDown={(e) => {
        usingPointer.current = false;
        if (e.key === "Escape" && selected) {
          // Cancelar a seleção não cobra nada e devolve o foco ao destino que estava selecionado.
          root.current?.querySelector<HTMLElement>(`.town-hit[data-place="${selected}"]`)?.focus();
          setSelected(null);
        }
      }}>
      <div
        className="town-scroller"
        ref={scroller}
        onPointerDown={(e: ReactPointerEvent) => {
          pointerType.current = e.pointerType || "mouse";
          usingPointer.current = true;
          if ((e.target as HTMLElement).closest(".town-hit") === null) setSelected(null);
        }}
      >
        <div className="town-world" style={{ width: layout.width, height: layout.height }} data-scale={layout.scale.toFixed(4)}>
          <img className="town-art" src={art} alt="Cidade litorânea de Life Rush vista de cima: ruas em diagonal, praça com fonte, torre residencial, mercado, cinema, terminal, clínica, academia, lojas, praia à esquerda." draggable={false} />
          <svg className="town-pawn" viewBox={`0 0 ${IMAGE.width} ${IMAGE.height}`} aria-hidden="true" focusable="false">
            <Character2D ref={pawn} project={identity} size={PAWN_SIZE} />
          </svg>
          {occluders.map((o) => (
            <div
              key={o.id}
              className="town-occ"
              data-occluder={o.id}
              style={{ clipPath: `polygon(${o.points.map(([x, y]) => `${pctX(x)} ${pctY(y)}`).join(", ")})` }}
            >
              <img src={art} alt="" draggable={false} />
            </div>
          ))}
          <svg className="town-hi" viewBox={`0 0 ${IMAGE.width} ${IMAGE.height}`} aria-hidden="true" focusable="false">
            {sceneDestinations.filter((d) => TOWER_PINS.has(d.id) && d.id !== shown?.id).map((d) => <Pin key={d.id} dest={d} />)}
            {shown && (
              <g data-highlight={shown.id}>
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
                <Pin dest={shown} large />
              </g>
            )}
          </svg>
          {sceneDestinations.map((d) => {
            const place = info(d.id);
            if (!place) return null;
            const [x0, y0, x1, y1] = d.rect;
            const shake = rejected?.type === "WalkRejected" && rejected.to === d.id;
            return (
              <button
                key={`${d.id}${shake ? `:${stamp.current.n}` : ""}`}
                type="button"
                className={`town-hit${place.isCurrent ? " is-current" : ""}${shake ? " is-rejected" : ""}`}
                data-place={d.id}
                title={d.note}
                aria-label={`${d.label}, ${place.isCurrent ? "local atual" : `caminhar, ${place.hours} h${place.trip?.alternatives ? ", com outras formas de ir" : ""}`}`}
                style={{ left: pctX((x0 + x1) / 2), top: pctY((y0 + y1) / 2), width: pctX(x1 - x0), height: pctY(y1 - y0) }}
                onClick={() => onHitClick(d)}
                onPointerEnter={(e) => e.pointerType === "mouse" && setHover(d.id)}
                onPointerLeave={() => setHover((h) => (h === d.id ? null : h))}
                onFocus={() => !usingPointer.current && setFocused(d.id)}
                onBlur={() => setFocused((f) => (f === d.id ? null : f))}
              />
            );
          })}
        </div>
        {choosing && sheet && <div className="town-spacer" aria-hidden="true" style={{ height: PHONE_SHEET_HEIGHT, width: layout.width }} />}
      </div>
      <div className="town-banner" data-state={walk ? "walking" : shown ? "preview" : "here"}>
        <span className="town-banner-kicker">{walk ? "Caminhando para" : shown ? (shownInfo?.isCurrent ? "Você está aqui" : "Destino") : "Você está em"}</span>
        <h2>{bannerName}</h2>
        {!walk && shown && !shownInfo?.isCurrent && (
          <span className="town-banner-cost" aria-label={`Custo: ${shownInfo?.hours} horas`}>{shownInfo?.hours} h</span>
        )}
        {touchSelected && shown && (
          <button type="button" className="town-banner-go" aria-label={`Ir para ${shown.label}, ${shownInfo?.hours} h`} onClick={() => go(shown.id)}>
            Ir
          </button>
        )}
        {!walk && shown && !shownInfo?.isCurrent && shownTrip && !choosing && (shownTrip.options[0].quote.sleepSaved > 0 || alternativesHint(shownTrip)) && (
          <span className="town-banner-detail">
            {[...quoteSavings(shownTrip.options[0].quote), alternativesHint(shownTrip)].filter(Boolean).join(" · ")}
          </span>
        )}
      </div>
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
