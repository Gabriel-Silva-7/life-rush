import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { ComponentType } from "react";
import dialogue from "../../content/bot-dialogue.json";
import { findOffer } from "../../rules";
import type { TurnRecord } from "../../rules";
import { destinationsFor } from "../../viewkit";
import type { StageProps } from "../../viewkit";
import { stageViewAt, travelKind } from "../../viewkit/replay";
import type { WalkAnim } from "../../viewkit/walk";
import { MoodPortrait } from "../town/StageCharacter";
import "./replay.css";

export const BOT_TURN_MS = 2500;
const TRAVEL_MS = 1450;
const NO_EVENTS = [] as const;
const noop = () => undefined;

export type BotTurn = { readonly turn: TurnRecord; readonly portraitId: string; readonly jobLevel: number };

export function botMoment(turn: TurnRecord) {
  const recent = [...turn.steps].reverse();
  const action = recent.find((step) => step.kind === "result" && step.event.actionId !== "rest")
    ?? recent.find((step) => step.kind === "result" || step.kind === "bank");
  const lastTravel = recent.find((step) => step.kind === "travel");
  const travel = action ? recent.slice(recent.indexOf(action) + 1).find((step) => step.kind === "travel") ?? lastTravel : lastTravel;
  const actionPlace = action?.kind === "result" ? action.event.placeId : null;
  const placeId = travel?.to ?? actionPlace ?? turn.startPlaceId;
  const offer = action?.kind === "result" ? findOffer(action.event.placeId, action.event.actionId, action.event.jobId) : undefined;
  let kind: keyof typeof dialogue = travel ? "travel" : "end";
  if (action?.kind === "bank") kind = "bank";
  else if (offer) {
    if (offer.kind === "work" || offer.actionId === "odd_job") kind = "work";
    else if (offer.leisure) kind = "leisure";
    else if (offer.meals > 0) kind = "eat";
    else if (offer.actionId === "study" || offer.actionId === "rest") kind = offer.actionId;
    else if (offer.actionId === "train" || offer.actionId === "heal") kind = "health";
    else kind = "action";
  }
  const lines = dialogue[kind];
  const line = lines[(turn.week + turn.player) % lines.length];
  return { travel, placeId, text: line.replace("{ação}", offer?.label ?? "") };
}

function BotScene({ bot, placeId, Stage, walk }: { bot: BotTurn; placeId: string; Stage: ComponentType<StageProps>; walk: WalkAnim | null }) {
  const { turn, portraitId, jobLevel } = bot;
  const view = stageViewAt(placeId);
  return (
    <section className="proto-stage" aria-label="Mapa" inert>
      <Suspense fallback={<p className="proto-loading" role="status">Carregando mapa…</p>}>
        <Stage
          state={view}
          events={NO_EVENTS}
          destinations={destinationsFor(view)}
          dispatch={noop}
          walk={walk}
          outfit="b"
          replayPawn={{ index: turn.player, name: turn.name, portraitId, jobLevel }}
        />
      </Suspense>
    </section>
  );
}

export function BotTurns({ bots, Stage, reduced, onDone, onSkipAll }: {
  bots: readonly BotTurn[];
  Stage: ComponentType<StageProps>;
  reduced: boolean;
  onDone: () => void;
  onSkipAll?: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [clock, setClock] = useState<{ startedAt: number; pausedAt?: number }>(() => ({ startedAt: performance.now() }));
  const [arrived, setArrived] = useState(false);
  const skip = useRef<HTMLButtonElement>(null);
  const bot = bots[index];
  const { travel, placeId, text } = botMoment(bot.turn);
  const paused = clock.pausedAt !== undefined;
  const walk = useMemo<WalkAnim | null>(() => travel && !reduced && !arrived ? {
    id: bot.turn.player,
    from: travel.from,
    to: travel.to,
    kind: travelKind(travel),
    durationMs: TRAVEL_MS,
    ...clock,
  } : null, [travel, reduced, arrived, bot.turn.player, clock]);

  useEffect(() => skip.current?.focus(), []);
  useEffect(() => {
    if (paused) return;
    const elapsed = performance.now() - clock.startedAt;
    const timer = window.setTimeout(() => {
      if (index + 1 >= bots.length) {
        onDone();
        return;
      }
      setIndex(index + 1);
      setClock({ startedAt: performance.now() });
      setArrived(false);
    }, BOT_TURN_MS - elapsed);
    return () => window.clearTimeout(timer);
  }, [index, bots.length, clock, paused, onDone]);

  useEffect(() => {
    if (!walk || paused) return;
    const timer = window.setTimeout(() => setArrived(true), TRAVEL_MS - (performance.now() - walk.startedAt));
    return () => window.clearTimeout(timer);
  }, [walk, paused]);

  function togglePause() {
    const now = performance.now();
    setClock(({ startedAt, pausedAt }) => pausedAt === undefined
      ? { startedAt, pausedAt: now }
      : { startedAt: startedAt + (now - pausedAt) });
  }

  return (
    <div className="proto rp bot-turn" data-view="cidade" data-screen="bot-turn" onKeyDown={(event) => {
      if (event.key === "Escape") onDone();
    }}>
      <BotScene key={index} bot={bot} placeId={placeId} Stage={Stage} walk={walk} />
      <header className="bot-turn-band">
        <div className="bot-turn-face"><MoodPortrait id={bot.portraitId} jobLevel={bot.jobLevel} mood="feliz" /></div>
        <div className="bot-turn-bubble" role="status" aria-atomic="true">
          <h2>{bot.turn.name} <small>· Bot</small></h2>
          <p>{text}</p>
        </div>
        <div className="bot-turn-controls" role="group" aria-label="Controles da vez dos bots">
          <button type="button" className="pm-back" onClick={togglePause}>{paused ? "Continuar" : "Pausar"}</button>
          <button ref={skip} type="button" className="pm-back" onClick={onDone}>Pular</button>
          {onSkipAll && <button type="button" className="pm-back" onClick={onSkipAll}>Pular todos sempre</button>}
        </div>
      </header>
    </div>
  );
}
