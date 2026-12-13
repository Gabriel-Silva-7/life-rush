import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { findOffer, prankById, prankInsurance } from "../../rules";
import type { GameEvent } from "../../rules";
import { feedbackFor, feedbackMs, feedbackTiming, MAX_FEEDBACK_MS, staggerFor } from "../../viewkit/feedback";
import type { Feedback, FeedbackTarget, WalletBefore } from "../../viewkit/feedback";
import type { SoundEngine } from "../../viewkit/sound";
import { prefersReducedMotion } from "../../viewkit/walk";
import { FeedbackGlyphArt } from "./glyphs";
import { OfferArt } from "../town/OfferArt";
import "./feedback.css";

// Camada de retorno das ações: o desenho estoura no ponto da ação e os números andam até o contador do HUD que mudou.
// Fica por cima de tudo, sem receber cliques, e cada efeito some sozinho (nada espera a animação acabar).

/** Onde fica cada contador do HUD. Sem o contador na tela (outra vista), o número sobe a partir do ponto da ação. */
const TARGETS: Readonly<Record<FeedbackTarget, string>> = {
  cash: '[data-wallet="cash"]',
  bank: '[data-wallet="bank"]',
  debt: '[data-wallet="debt"]',
  health: '.ts-meter[data-stat="health"]',
  education: '.ts-meter[data-stat="education"]',
  happiness: '.ts-meter[data-stat="happiness"]',
  stress: '.ts-meter[data-stat="stress"]',
  meals: '[data-counter="meals"]',
  fridge: '[data-stat="fridge"]',
};

/** Um clique só vale como ponto de saída se for desta jogada (bem recente). */
const RECENT_CLICK_MS = 1000;
/** Sem contador na tela: o número sobe este tanto a partir do ponto da ação. */
const RISE_PX = 70;

export interface FeedbackRequest {
  /** Eventos que as regras devolveram (podem vir eventos de outros jogadores: ficam de fora). */
  readonly events: readonly GameEvent[];
  /** Quem agiu. */
  readonly player: number;
  /** Mão, banco e dívida antes da jogada (dá a variação exata das operações do banco). */
  readonly before?: WalletBefore | null;
  /** A partida acabou com esta jogada (escolhe o som de fim de partida). */
  readonly gameEnded?: boolean;
  /**
   * De onde o efeito sai: um elemento ou um ponto da tela. Sem ele vale o último botão clicado, se for desta jogada;
   * senão, o centro da tela (jogadas sem clique, como a vez de outro jogador).
   */
  readonly origin?: Element | { readonly x: number; readonly y: number } | null;
  /** Falso para só animar, sem som. */
  readonly sound?: boolean;
}

export interface FeedbackApi {
  /** Dispara o retorno (som e animação) de uma jogada já resolvida pelas regras. Devolve os efeitos mostrados. */
  readonly fire: (request: FeedbackRequest) => readonly Feedback[];
  /** Apaga na hora todo efeito ainda na tela (o aparelho vai passar de mão: nada do jogador anterior pode ficar). */
  readonly clear: () => void;
}

const inert: FeedbackApi = { fire: () => [], clear: () => undefined };
const FeedbackContext = createContext<FeedbackApi>(inert);

/** O retorno de ações da partida (sem anfitrião, nada acontece). */
export function useFeedback(): FeedbackApi {
  return useContext(FeedbackContext);
}

export function FeedbackProvider({ api, children }: { api: FeedbackApi; children: ReactNode }) {
  return <FeedbackContext.Provider value={api}>{children}</FeedbackContext.Provider>;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Shot {
  readonly id: number;
  readonly feedback: Feedback;
  readonly origin: Point;
  /** Onde cada número pousa (centro do contador ou acima do ponto de saída). */
  readonly landings: readonly (Point & { readonly found: boolean })[];
  readonly reduced: boolean;
  readonly ms: number;
}

function centerOf(element: Element): Point {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/**
 * O contador que o jogador está vendo: o último da página (um diálogo aberto, como o menu do lugar, vem depois do HUD
 * e fica por cima dele, com a sua própria cópia de mão, banco e dívida).
 */
function visibleTarget(key: FeedbackTarget): Element | null {
  const local = document.querySelector(`.place-menu [data-feedback-target="${key}"]`);
  if (local) return local;
  const all = document.querySelectorAll(TARGETS[key]);
  return all.length > 0 ? all[all.length - 1] : null;
}

function viewportCenter(): Point {
  return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
}

/** Dá o tremor curto no botão da ação recusada (reinicia se já estava tremendo). */
function shake(element: Element, ms: number) {
  element.classList.remove("fx-shake");
  void (element as HTMLElement).offsetWidth;
  element.classList.add("fx-shake");
  window.setTimeout(() => element.classList.remove("fx-shake"), ms);
}

/**
 * Anfitrião do retorno das ações: guarda os efeitos em andamento, lembra o último botão clicado e devolve a função
 * `fire` (para o App e para quem precisar mostrar a jogada de outro jogador) e a camada a desenhar.
 */
export function useFeedbackHost(sound: SoundEngine): { api: FeedbackApi; layer: ReactNode } {
  const [shots, setShots] = useState<readonly Shot[]>([]);
  const lastClick = useRef<{ element: Element; at: number } | null>(null);
  const nextId = useRef(0);
  const timers = useRef(new Set<number>());
  const soundRef = useRef(sound);
  soundRef.current = sound;

  useEffect(() => {
    const onClick = (event: Event) => {
      if (event.target instanceof Element) lastClick.current = { element: event.target.closest("button, a, [role='button']") ?? event.target, at: performance.now() };
    };
    window.addEventListener("click", onClick, true);
    const pending = timers.current;
    return () => {
      window.removeEventListener("click", onClick, true);
      for (const timer of pending) window.clearTimeout(timer);
      pending.clear();
    };
  }, []);

  const api = useMemo<FeedbackApi>(() => ({
    fire(request) {
      if (request.sound !== false) soundRef.current.notify(request.events, request.player, request.gameEnded ?? false);
      const list = feedbackFor(request.events, request.player, request.before);
      if (list.length === 0 || typeof window === "undefined") return list;
      const recent = lastClick.current && performance.now() - lastClick.current.at <= RECENT_CLICK_MS && lastClick.current.element.isConnected
        ? lastClick.current.element
        : null;
      const source = request.origin === undefined ? recent : request.origin;
      const origin = source instanceof Element ? centerOf(source) : source ?? viewportCenter();
      const reduced = prefersReducedMotion();
      const made = list.map((feedback): Shot => {
        const landings = feedback.deltas.map((delta) => {
          const target = visibleTarget(delta.target);
          if (target) return { ...centerOf(target), found: true };
          return { x: origin.x, y: origin.y - RISE_PX, found: false };
        });
        const ms = Math.min(MAX_FEEDBACK_MS, reduced ? feedbackTiming.staticMs : feedbackMs(feedback.deltas.length));
        return { id: ++nextId.current, feedback, origin, landings, reduced, ms };
      });
      for (const shot of made) {
        if (shot.feedback.refused && !shot.reduced && source instanceof Element) shake(source, feedbackTiming.shakeMs);
        const timer = window.setTimeout(() => {
          timers.current.delete(timer);
          setShots((current) => current.filter((item) => item.id !== shot.id));
        }, shot.ms);
        timers.current.add(timer);
      }
      setShots((current) => [...current, ...made]);
      return list;
    },
    clear() {
      for (const timer of timers.current) window.clearTimeout(timer);
      timers.current.clear();
      setShots([]);
    },
  }), []);

  const layer = (
    <div className="fx-layer" aria-hidden="true">
      {shots.map((shot) => <ShotView key={shot.id} shot={shot} />)}
    </div>
  );
  return { api, layer };
}

function ShotView({ shot }: { shot: Shot }) {
  const { feedback, origin, landings, reduced } = shot;
  const trigger = feedback.trigger;
  const item = (feedback.kind === "buy" || feedback.kind === "move") && trigger.type === "ActionDone"
    ? findOffer(trigger.placeId, trigger.actionId, trigger.jobId)
    : undefined;
  const clusterX = Math.min(window.innerWidth - 80, Math.max(80, origin.x));
  const laneGap = window.innerWidth > 760 ? 36 : 29;
  const clusterY = Math.max(16 + (feedback.deltas.length - 1) * laneGap, origin.y - 42);
  const itemStyle = { left: clusterX, top: origin.y, ["--burst" as string]: `${feedbackTiming.burstMs}ms` };
  const product = item ?? (trigger.type === "InsuranceBought" ? prankInsurance
    : trigger.type === "PrankSent" ? prankById(trigger.effect) : undefined);
  const arrival = product && (
    <span className="fx-item" style={itemStyle}>
      {item ? <OfferArt offer={item} size={45} /> : <FeedbackGlyphArt glyph="bag" />}
      <strong>{product.label}</strong>
    </span>
  );
  if (reduced) {
    return (
      <div className="fx-shot" data-kind={feedback.kind} data-reduced="true">
        {arrival}
        {feedback.deltas.map((delta, index) => (
          <span
            key={delta.target}
            className="fx-delta is-static"
            data-target={delta.target}
            data-tone={delta.tone}
            style={{ left: clusterX, top: clusterY - index * laneGap }}
          >
            {delta.text}
          </span>
        ))}
      </div>
    );
  }
  const glyphStyle = { left: origin.x, top: origin.y, ["--burst" as string]: `${feedbackTiming.burstMs}ms` } as CSSProperties;
  return (
    <div className="fx-shot" data-kind={feedback.kind} data-ms={shot.ms}>
      {arrival}
      {!product && feedback.glyph !== "shake" && (
        <span className="fx-glyph" data-glyph={feedback.glyph} style={glyphStyle}>
          <FeedbackGlyphArt glyph={feedback.glyph} text={feedback.text} />
        </span>
      )}
      {feedback.deltas.map((delta, index) => {
        const land = landings[index];
        const style = {
          left: origin.x,
          top: origin.y,
          ["--dx" as string]: `${land.x - origin.x}px`,
          ["--dy" as string]: `${land.y - origin.y}px`,
          ["--fly" as string]: `${feedbackTiming.flyMs}ms`,
          ["--lift-x" as string]: `${clusterX - origin.x}px`,
          ["--lift-y" as string]: `${clusterY - origin.y - index * laneGap}px`,
          ["--delay" as string]: `${index * staggerFor(feedback.deltas.length)}ms`,
        } as CSSProperties;
        return (
          <span key={delta.target} className="fx-delta" data-target={delta.target} data-tone={delta.tone} data-landed={land.found ? "hud" : "rise"} style={style}>
            {delta.text}
          </span>
        );
      })}
    </div>
  );
}
