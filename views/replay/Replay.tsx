import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { ComponentType, ReactNode, Ref } from "react";
import { bankOps, bankPlaceId, offersAt } from "../../rules";
import type { GameView, TurnRecord, TurnStep } from "../../rules";
import { destinationsFor } from "../../viewkit";
import type { StageProps } from "../../viewkit";
import { liveSpeed } from "../../viewkit/live/match";
import type { LiveTurn } from "../../viewkit/live/match";
import { placeLabel } from "../../viewkit/describe";
import type { LabelResolver } from "../../viewkit/describe";
import { replayTiming, stepDurations, stepText, travelKind, turnLines } from "../../viewkit/replay";
import type { ReplayTiming } from "../../viewkit/replay";
import { useReplaySpeed } from "../../viewkit/replayPreferences";
import { bankOpText } from "../../viewkit/venues";
import type { WalkAnim } from "../../viewkit/walk";
import { Modal } from "../flow/Flow";
import { useFeedback } from "../feedback/FeedbackLayer";
import { PlaceGlyph, StatIcon } from "../town/icons";
import { Portrait } from "../town/Portrait";
import "../../src/prototype.css";
import "../town/menu.css";
import "../flow/flow.css";
import "../hotseat/hotseat.css";
import "./replay.css";

// A vez de outro jogador, reproduzida: o boneco anda pela cidade com a mesma animação de viagem, o menu do lugar abre, a
// ação escolhida fica em destaque e dispara o mesmo retorno (som e animação) da jogada do humano. Só lê a gravação
// (`TurnRecord`, já na versão pública quando é de outro humano): nada aqui muda o jogo nem gasta horas de ninguém.

export interface ReplayProps {
  /** As vezes a mostrar, na ordem (já na versão pública). */
  readonly turns: readonly TurnRecord[];
  /** A vista da cidade (mapa); `null` = sem mapa, só a lista. */
  readonly Stage: ComponentType<StageProps> | null;
  /** Monta a projeção neutra que o mapa desenha (o boneco num lugar; nada de jogador nenhum). */
  readonly stageView: (placeId: string) => GameView;
  /** Movimento reduzido: sem animação, só a lista do que cada um fez. */
  readonly reduced: boolean;
  readonly labelOf?: LabelResolver;
  /** Título curto do que está sendo visto (“Vez dos outros”, “Última vez”). */
  readonly kicker: string;
  readonly onDone: () => void;
  readonly onSkipAll?: () => void;
  readonly timing?: ReplayTiming;
}

const noop = () => undefined;
const NO_EVENTS = [] as const;

/** Onde o boneco está antes do passo `index` (a chegada da última viagem anterior). */
function placeBefore(turn: TurnRecord, index: number): string {
  let at = turn.startPlaceId;
  for (const step of turn.steps.slice(0, index)) if (step.kind === "travel") at = step.to;
  return at;
}

const kindLabel = (turn: TurnRecord) => (turn.kind === "bot" ? "bot" : "humano");

export function Replay({ turns, Stage, stageView, reduced, labelOf, kicker, onDone, onSkipAll, timing = replayTiming }: ReplayProps) {
  // Sem mapa ou com movimento reduzido: direto para a lista de todas as vezes.
  if (reduced || !Stage) return <ReplayList turns={turns} labelOf={labelOf} kicker={kicker} onDone={onDone} />;
  return <ReplayWatch turns={turns} Stage={Stage} stageView={stageView} labelOf={labelOf} kicker={kicker} onDone={onDone} onSkipAll={onSkipAll} timing={timing} />;
}

/** Lista do que cada um fez (movimento reduzido, sem mapa). Uma tela só, um botão. */
function ReplayList({ turns, labelOf, kicker, onDone }: Pick<ReplayProps, "turns" | "labelOf" | "kicker" | "onDone">) {
  const title = turns.length === 1 ? `Vez de ${turns[0].name}` : "O que os outros fizeram";
  return (
    <div className="proto hs-screen rp-list-screen" data-screen="replay-list">
      <Modal id="replay-list" kicker={kicker} title={title} onEscape={onDone} footer={<button type="button" className="pm-back rp-done" onClick={onDone}>Continuar</button>}>
        {turns.map((turn) => <TurnList key={`${turn.player}:${turn.week}`} turn={turn} labelOf={labelOf} heading={turns.length > 1} />)}
      </Modal>
    </div>
  );
}

function TurnList({ turn, labelOf, heading }: { turn: TurnRecord; labelOf?: LabelResolver; heading: boolean }) {
  return (
    <section className="rp-turn" data-player={turn.player} data-masked={turn.masked ? "true" : undefined}>
      {heading && <h4>{turn.name} <small>({kindLabel(turn)}, semana {turn.week})</small></h4>}
      <ol className="rp-lines">
        {turnLines(turn, labelOf).map((line, index) => <li key={index}>{line}</li>)}
      </ol>
      {turn.masked && <p className="fl-small rp-masked">Dinheiro e evento pessoal de outro humano não aparecem.</p>}
    </section>
  );
}

function ReplayWatch({ turns, Stage, stageView, labelOf, kicker, onDone, onSkipAll, timing }: Omit<ReplayProps, "reduced" | "Stage" | "timing"> & { Stage: ComponentType<StageProps>; timing: ReplayTiming }) {
  const [index, setIndex] = useState(0);
  const [stepIndex, setStepIndex] = useState(0);
  const [speed, setSpeed] = useReplaySpeed(timing.speeds);
  const [summary, setSummary] = useState(false);
  const [walk, setWalk] = useState<WalkAnim | null>(null);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const walkId = useRef(0);
  const card = useRef<HTMLElement>(null);
  const feedback = useFeedback();
  const turn = turns[index];
  const durations = useMemo(() => stepDurations(turn, "cidade", timing), [turn, timing]);
  const step: TurnStep | undefined = summary ? undefined : turn.steps[stepIndex];
  const at = summary ? placeBefore(turn, turn.steps.length) : placeBefore(turn, stepIndex);

  // Cada passo: anima (viagem), dispara o retorno (resultado e banco) e agenda o próximo na velocidade escolhida.
  useEffect(() => {
    if (summary || !step) return;
    const ms = Math.max(1, Math.round(durations[stepIndex] / speedRef.current));
    if (step.kind === "travel") {
      setWalk({ id: ++walkId.current, from: step.from, to: step.to, startedAt: performance.now(), durationMs: ms, kind: travelKind(step), reduced: false });
    } else {
      setWalk(null);
    }
    if (step.kind === "result" || step.kind === "bank") {
      // Uma cópia do evento: o mesmo passo visto de novo volta a tocar o som.
      const chosen = card.current?.querySelector('[data-chosen="true"]') ?? card.current ?? null;
      feedback.fire({ events: [{ ...step.event }], player: turn.player, before: null, origin: chosen });
    }
    const timer = window.setTimeout(() => {
      if (stepIndex + 1 < turn.steps.length) setStepIndex(stepIndex + 1);
      else finish();
    }, ms);
    return () => window.clearTimeout(timer);
  }, [index, stepIndex, summary]);

  function finish() {
    setWalk(null);
    setSummary(true);
  }

  function next() {
    if (index + 1 >= turns.length) {
      onDone();
      return;
    }
    setIndex(index + 1);
    setStepIndex(0);
    setSummary(false);
  }

  const view = stageView(at);
  const destinations = destinationsFor(view);
  const name = (id: string) => placeLabel(id, labelOf);
  const caption = step ? stepText(step, turn, labelOf) : "Fim da vez.";
  const remaining = turns.length - index - 1;

  return (
    <div className="proto rp" data-view="cidade" data-screen="replay" data-player={turn.player} data-step={step?.kind ?? "summary"}>
      <section className="proto-stage" aria-label={`Mapa: vez de ${turn.name}`} inert>
        <Suspense fallback={<p className="proto-loading" role="status">Carregando vista…</p>}>
          <Stage state={view} events={NO_EVENTS} destinations={destinations} dispatch={noop} walk={walk} outfit="b" selectedId={null} onSelect={noop} />
        </Suspense>
      </section>

      <header className="rp-band" aria-label={`Vez de ${turn.name}`}>
        <Portrait id={view.players[turn.player]?.portraitId} className="rp-portrait" />
        <div className="rp-who">
          <p className="pm-kicker">{kicker} · semana {turn.week}{turns.length > 1 ? ` · ${index + 1} de ${turns.length}` : ""}</p>
          <h2>Vez de {turn.name} <small>({kindLabel(turn)})</small></h2>
          <p className="rp-caption" role="status" aria-live="polite">{caption}</p>
        </div>
        <ReplayTargets masked={turn.masked} />
        <div className="rp-controls" role="group" aria-label="Controles do replay">
          {timing.speeds.map((value) => (
            <button key={value} type="button" className="rp-speed" aria-pressed={speed === value} disabled={summary} onClick={() => setSpeed(value)}>
              {value}x
            </button>
          ))}
          <button type="button" className="rp-skip" disabled={summary} onClick={finish}>Pular</button>
        </div>
      </header>

      {step && (step.kind === "open" || step.kind === "choose" || step.kind === "result" || step.kind === "bank") && (
        <PlaceCard ref={card} placeId={step.kind === "open" || step.kind === "choose" ? step.placeId : step.kind === "result" ? step.event.placeId : at} step={step} name={name} who={turn.name} />
      )}
      {step?.kind === "event" && <EventCard ref={card} text={caption} who={turn.name} />}

      {summary && (
        <Modal
          id="replay-summary"
          kicker={`Vez de ${turn.name} · semana ${turn.week}`}
          title="Resumo da vez"
          onEscape={next}
          footer={
            <>
              {remaining > 0 && <button type="button" className="rp-skip-all" onClick={onSkipAll ?? onDone}>Pular todos</button>}
              <button type="button" className="pm-back rp-done" onClick={next}>{remaining > 0 ? `Próximo: ${turns[index + 1].name}` : "Continuar"}</button>
            </>
          }
        >
          <TurnList turn={turn} labelOf={labelOf} heading={false} />
        </Modal>
      )}
    </div>
  );
}

/**
 * Onde os números do retorno pousam durante o replay: os mesmos alvos do HUD (mão, banco, dívida e atributos), só com o
 * nome, sem valor. Na vez de outro humano não há alvo de dinheiro (os números de dinheiro nem existem).
 */
function ReplayTargets({ masked }: { masked: boolean }) {
  const stats = ["health", "education", "happiness", "stress"] as const;
  return (
    <ul className="rp-targets" aria-hidden="true">
      {!masked && (["cash", "bank", "debt"] as const).map((key) => <li key={key} className="rp-target" data-wallet={key}>{key === "cash" ? "Mão" : key === "bank" ? "Banco" : "Dívida"}</li>)}
      {stats.map((key) => <li key={key} className="ts-meter rp-target" data-stat={key}><StatIcon kind={key} size={18} /></li>)}
    </ul>
  );
}

interface CardProps {
  readonly placeId: string;
  readonly step: Extract<TurnStep, { kind: "open" | "choose" | "result" | "bank" }>;
  readonly name: (id: string) => string;
  readonly who: string;
}

/** O menu do lugar como o outro o viu: as ações do lugar, a escolhida em destaque. Sem preço, mão ou bloqueios de ninguém. */
const PlaceCard = ({ ref, placeId, step, name, who }: CardProps & { ref: Ref<HTMLElement> }) => {
  const chosenKey = step.kind === "choose" ? `${step.actionId}:${step.jobId ?? ""}` : step.kind === "result" ? `${step.event.actionId}:${step.event.jobId ?? ""}` : null;
  // O banco não tem ações do catálogo: o menu dele são as quatro operações.
  const items = placeId === bankPlaceId
    ? bankOps.map((op) => ({ key: `bank:${op}`, label: bankOpText(op).label, chosen: step.kind === "bank" && step.event.op === op }))
    : offersAt(placeId).map((offer) => {
        const key = `${offer.actionId}:${offer.job ?? ""}`;
        return { key, label: offer.label, chosen: key === chosenKey };
      });
  return (
    <section ref={ref} className="place-menu rp-card" data-place={placeId} aria-label={`Menu de ${name(placeId)} na vez de ${who}`}>
      <header className="pm-head">
        <span className="pm-glyph"><PlaceGlyph id={placeId} size={34} /></span>
        <div className="pm-title">
          <p className="pm-kicker">{who} em</p>
          <h3>{name(placeId)}</h3>
        </div>
      </header>
      {items.length > 0 ? (
        <ul className="rp-offers">
          {items.map((item) => (
            <li key={item.key} className="rp-offer" data-chosen={item.chosen ? "true" : undefined} aria-current={item.chosen ? "true" : undefined}>
              {item.label}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rp-empty">Visita sem ação.</p>
      )}
    </section>
  );
};

const EventCard = ({ ref, text, who }: { ref: Ref<HTMLElement>; text: string; who: string }) => (
  <section ref={ref} className="place-menu rp-card" data-card="event" aria-label={`Evento da semana de ${who}`}>
    <header className="pm-head">
      <div className="pm-title">
        <p className="pm-kicker">Abertura da semana</p>
        <h3>{who} respondeu</h3>
      </div>
    </header>
    <p className="rp-offer" data-chosen="true">{text}</p>
  </section>
);

// ---------------------------------------------------------------------------------------------------------------------
// Ao vivo (online): a vez de outro jogador chega passo a passo e o replay anda atrás dela.

export interface LiveReplayProps {
  /** Vezes ainda não vistas até o fim, na ordem (a primeira é a que passa agora; a última pode estar em andamento). */
  readonly turns: readonly LiveTurn[];
  /** Passo da primeira vez que está na tela. */
  readonly step: number;
  /** Quantos passos já chegaram e ainda não foram vistos. */
  readonly behind: number;
  readonly Stage: ComponentType<StageProps>;
  readonly stageView: (placeId: string) => GameView;
  readonly labelOf?: LabelResolver;
  /** Quem joga agora e onde está, para quando não há passo novo (espera a próxima jogada). */
  readonly waiting: { readonly player: number; readonly name: string; readonly kind: TurnRecord["kind"]; readonly placeId: string } | null;
  /** Retrato de cada lugar (público). */
  readonly portraitOf?: (player: number) => string | undefined;
  /** Título curto (“Ao vivo”). */
  readonly kicker: string;
  /** O passo na tela acabou: o próximo. */
  readonly onAdvance: () => void;
  /** Pular para o estado atual (sem pedir nada ao servidor). */
  readonly onSkip: () => void;
  /** Placar, últimas jogadas e o que mais a tela de quem assiste mostra por cima do mapa. */
  readonly children?: ReactNode;
  readonly timing?: ReplayTiming;
}

/**
 * O replay ao vivo: o mesmo mapa, menu do lugar e retorno do replay comum, mas controlado de fora (o passo vem do estado
 * da partida). Quem fica mais de N passos atrás assiste em 2x até alcançar; "Pular" vai direto ao que já chegou.
 */
export function LiveReplay({ turns, step: stepIndex, behind, Stage, stageView, labelOf, waiting, portraitOf, kicker, onAdvance, onSkip, children, timing = replayTiming }: LiveReplayProps) {
  const [chosen, setChosen] = useReplaySpeed(timing.speeds);
  const [walk, setWalk] = useState<WalkAnim | null>(null);
  const walkId = useRef(0);
  const card = useRef<HTMLElement>(null);
  const feedback = useFeedback();
  const advance = useRef(onAdvance);
  advance.current = onAdvance;
  const live = turns[0] ?? null;
  const turn = live?.record ?? null;
  const step: TurnStep | null = turn?.steps[stepIndex] ?? null;
  const speed = liveSpeed(behind, chosen);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const durations = useMemo(() => (turn ? stepDurations(turn, "cidade", timing) : []), [turn, timing]);
  const key = turn && step ? `${turn.player}.${turn.week}.${stepIndex}` : null;

  useEffect(() => {
    if (!turn || !step) {
      setWalk(null);
      return;
    }
    const ms = Math.max(1, Math.round((durations[stepIndex] ?? timing.minStepMs) / speedRef.current));
    if (step.kind === "travel") {
      setWalk({ id: ++walkId.current, from: step.from, to: step.to, startedAt: performance.now(), durationMs: ms, kind: travelKind(step), reduced: false });
    } else {
      setWalk(null);
    }
    if (step.kind === "result" || step.kind === "bank") {
      const chosenItem = card.current?.querySelector('[data-chosen="true"]') ?? card.current ?? null;
      feedback.fire({ events: [{ ...step.event }], player: turn.player, before: null, origin: chosenItem });
    }
    const timer = window.setTimeout(() => advance.current(), ms);
    return () => window.clearTimeout(timer);
  }, [key]);

  const at = turn ? placeBefore(turn, step ? stepIndex : turn.steps.length) : (waiting?.placeId ?? "casa");
  const view = stageView(at);
  const destinations = destinationsFor(view);
  const name = (id: string) => placeLabel(id, labelOf);
  const who = turn ? { player: turn.player, name: turn.name, kind: turn.kind } : waiting;
  const caption = turn && step ? stepText(step, turn, labelOf) : waiting ? `Esperando a próxima jogada de ${waiting.name}…` : "Você está em dia com a partida.";
  const catching = speed > chosen;

  return (
    <div className="proto rp rp-live" data-view="cidade" data-screen="replay-live" data-player={who?.player} data-step={step?.kind ?? "waiting"} data-speed={speed}>
      <section className="proto-stage" aria-label={who ? `Mapa: vez de ${who.name}` : "Mapa"} inert>
        <Suspense fallback={<p className="proto-loading" role="status">Carregando vista…</p>}>
          <Stage state={view} events={NO_EVENTS} destinations={destinations} dispatch={noop} walk={walk} outfit="b" selectedId={null} onSelect={noop} />
        </Suspense>
      </section>

      <header className="rp-band" aria-label={who ? `Vez de ${who.name}` : "Partida"}>
        <Portrait id={who ? portraitOf?.(who.player) : undefined} className="rp-portrait" />
        <div className="rp-who">
          <p className="pm-kicker">{kicker}{turn ? ` · semana ${turn.week}` : ""}{behind > 0 ? ` · ${behind} ${behind === 1 ? "passo" : "passos"} atrás` : ""}</p>
          {who && <h2>Vez de {who.name} <small>({who.kind === "bot" ? "bot" : "humano"})</small></h2>}
          <p className="rp-caption" role="status" aria-live="polite">{caption}</p>
        </div>
        {turn && <ReplayTargets masked={turn.masked} />}
        <div className="rp-controls" role="group" aria-label="Controles do replay">
          {timing.speeds.map((value) => (
            <button key={value} type="button" className="rp-speed" aria-pressed={chosen === value} onClick={() => setChosen(value)}>
              {value}x
            </button>
          ))}
          {catching && <span className="rp-catching" role="note">Alcançando em {speed}x</span>}
          <button type="button" className="rp-skip" disabled={behind === 0} onClick={onSkip}>Pular para agora</button>
        </div>
      </header>

      {turn && step && (step.kind === "open" || step.kind === "choose" || step.kind === "result" || step.kind === "bank") && (
        <PlaceCard ref={card} placeId={step.kind === "open" || step.kind === "choose" ? step.placeId : step.kind === "result" ? step.event.placeId : at} step={step} name={name} who={turn.name} />
      )}
      {turn && step?.kind === "event" && <EventCard ref={card} text={caption} who={turn.name} />}
      {children}
    </div>
  );
}

/** A mesma fila em texto (movimento reduzido ou sem mapa): a vez em andamento cresce na tela, sem animação. */
export function LiveReplayList({ turn, waiting, labelOf, children }: { turn: TurnRecord | null; waiting: string | null; labelOf?: LabelResolver; children?: ReactNode }) {
  return (
    <section className="rp-live-list" data-screen="replay-live-list" aria-label={turn ? `Vez de ${turn.name}, ao vivo` : "Ao vivo"}>
      {turn ? (
        <>
          <h2>Vez de {turn.name} <small>({kindLabel(turn)}, semana {turn.week})</small></h2>
          <TurnList turn={turn} labelOf={labelOf} heading={false} />
        </>
      ) : null}
      <p className="rp-caption" role="status" aria-live="polite">{waiting ? `Esperando a próxima jogada de ${waiting}…` : "Você está em dia com a partida."}</p>
      {children}
    </section>
  );
}
