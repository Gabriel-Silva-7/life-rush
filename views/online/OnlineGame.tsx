import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ReactNode } from "react";
import type { Action, GameEvent, TurnRecord } from "../../rules";
import type { SeatView } from "../../rules/online";
import { autoName, botSeats, intentOf, isMyTurn, newActionId, presenceOf, roomRefusalText, SENDING_AFTER_MS, stepsBehind, summaryDue } from "../../viewkit/live/match";
import type { MatchInput, MatchState } from "../../viewkit/live/match";
import type { Outbound } from "../../viewkit/live";
import { stageViewAt } from "../../viewkit/replay";
import { hudScoreFromView } from "../../viewkit/scoreHud";
import type { Outfit } from "../../viewkit/scene";
import { townLabelOf } from "../../viewkit/town";
import { prefersReducedMotion } from "../../viewkit/walk";
import { Play, stages } from "../../src/Play";
import { Modal, ResultPanel, ScoreTable, TurnFeed } from "../flow/Flow";
import { ScorePanel } from "../flow/Score";
import { useFeedback } from "../feedback/FeedbackLayer";
import { useSound } from "../../viewkit/sound";
import { SummaryScreen } from "../hotseat/HotSeat";
import { LiveReplay, LiveReplayList, Replay } from "../replay/Replay";
import { TurnClockHud } from "./TurnClockHud";
import "./online.css";

// A partida online na tela de um jogador. Tudo vem do estado da partida no cliente (só o que o servidor mandou): na
// própria vez, o jogo de sempre sobre a `view` dele, com as jogadas indo ao servidor como intenções; fora dela, o replay
// ao vivo da vez de quem joga, o placar e as últimas jogadas; o resumo da semana para todos ao mesmo tempo; o resultado.

export interface OnlineGameProps {
  readonly code: string;
  readonly match: MatchState;
  readonly clockReceivedAt: number;
  readonly dispatch: (input: MatchInput) => void;
  /** Manda uma mensagem pela conexão da sala; `false` se ela não está aberta. */
  readonly send: (message: Outbound) => boolean;
  /** "Sair" (no fim) ou "Sair da partida" (confirmado): manda sair, fecha a conexão e volta à tela inicial. */
  readonly onExit: () => void;
  /** Estado da conexão ("Reconectando…" ou, depois de desistir, o "Reconectar"). */
  readonly connection: ReactNode;
  /** Aviso do servidor (erro de mensagem). */
  readonly notice: string | null;
  /** A URL de quando o jogo abriu (a vista: cidade ou lista). */
  readonly search: string;
  /** Falso nos testes: sem a animação da caminhada. */
  readonly animate?: boolean;
}

export function OnlineGame({ code, match, clockReceivedAt, dispatch, send, onExit, connection, notice, search, animate = true }: OnlineGameProps) {
  const feedback = useFeedback();
  const [location, setLocation] = useState(search);
  const [outfit, setOutfit] = useState<Outfit>("a");
  // Pergunta das horas sobrando (só deste aparelho): a semana em que já perguntou e o "não perguntar de novo".
  const [leftover, setLeftover] = useState<{ readonly skip: boolean; readonly asked: number }>({ skip: false, asked: 0 });
  // "Ver turno de X": a última vez de outro jogador, de novo (só tela).
  const [watch, setWatch] = useState<TurnRecord | null>(null);
  const origin = useRef<HTMLElement | null>(null);
  const [sending, setSending] = useState(false);
  // "Sair da partida": pede confirmação (o automático assume o lugar até o fim).
  const [confirmLeave, setConfirmLeave] = useState(false);
  // Placar e últimas jogadas de quem assiste: abertos na tela larga; no celular, fechados por cima do mapa.
  const [sideOpen, setSideOpen] = useState(() => typeof window !== "undefined" && window.innerWidth > 640);
  const { view, you } = match;
  const viewName = new URLSearchParams(location).get("view") ?? "cidade";
  const town = viewName === "cidade";
  const Stage = town ? (stages.get("cidade") ?? null) : null;
  const reduced = !Stage || prefersReducedMotion();
  const labelOf = town ? townLabelOf : undefined;
  const mine = isMyTurn(match);
  const presence = (player: number) => presenceOf(match.seats[player]);
  const behind = stepsBehind(match);
  const summary = summaryDue(match);
  const clock = match.clock;
  const turnKey = `${view.week}:${view.turn}`;
  const warnedTurn = useRef<string | null>(null);
  const sound = useSound();
  const timer = clock?.remainingMs != null && (
    <TurnClockHud
      remainingMs={clock.remainingMs}
      running={clock.running}
      receivedAt={clockReceivedAt}
      onWarning={() => {
        if (warnedTurn.current === turnKey) return;
        warnedTurn.current = turnKey;
        sound.play("clockWarning");
      }}
    />
  );

  useEffect(() => {
    if (mine && !match.seats[you]?.left && !watch && !summary && !match.catchUp && (reduced || behind === 0)
      && clock?.remainingMs != null && !clock.running) {
      send({ type: "ready" });
    }
  }, [mine, match.seats, you, watch, summary, match.catchUp, reduced, behind, clock, send]);

  // Retorno (som e números voando) da própria jogada, quando o resultado chega; e o "não" de uma recusa.
  const firedOwn = useRef(match.own?.n ?? 0);
  useEffect(() => {
    const own = match.own;
    if (!own || own.n === firedOwn.current) return;
    firedOwn.current = own.n;
    feedback.fire({ events: own.events, player: you, before: own.before });
  }, [match.own, feedback, you]);
  const firedRefusal = useRef(match.refusal?.n ?? 0);
  useEffect(() => {
    const refusal = match.refusal;
    if (!refusal || refusal.n === firedRefusal.current) return;
    firedRefusal.current = refusal.n;
    if (refusal.event) feedback.fire({ events: [refusal.event], player: you, before: null });
  }, [match.refusal, feedback, you]);

  // "enviando…" no botão escolhido, se a resposta demora.
  const pendingId = match.pending?.id ?? null;
  useEffect(() => {
    if (!pendingId) return;
    const button = origin.current;
    const timer = window.setTimeout(() => {
      setSending(true);
      button?.setAttribute("data-sending", "enviando…");
      button?.setAttribute("aria-busy", "true");
    }, SENDING_AFTER_MS);
    return () => {
      window.clearTimeout(timer);
      setSending(false);
      button?.removeAttribute("data-sending");
      button?.removeAttribute("aria-busy");
    };
  }, [pendingId]);

  // Sem animação (movimento reduzido ou vista em lista): quem assiste fica sempre em dia; a lista mostra a vez ao vivo.
  useEffect(() => {
    if (reduced && behind > 0) dispatch({ kind: "skip" });
  }, [reduced, behind, dispatch]);

  /** Uma jogada vira uma intenção para o servidor; a tela só muda quando a `view` nova chegar. */
  function onAct(action: Action): readonly GameEvent[] {
    if (match.pending) return [];
    const id = newActionId();
    const intent = intentOf(action);
    origin.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    dispatch({ kind: "sent", id, action: intent });
    if (!send({ type: "act", id, action: intent })) dispatch({ kind: "unsent", id });
    return [];
  }

  function closeSummary(week: number) {
    dispatch({ kind: "seen", week });
    if (mine) dispatch({ kind: "skip" });
  }

  const playing = view.phase === "playing";
  const musicScene = watch ? "calm" : !playing ? "finale" : summary ? "calm" : "main";
  useEffect(() => sound.setMusicScene(musicScene), [sound, musicScene]);
  useEffect(() => () => sound.setMusicScene("calm"), [sound]);
  // A confirmação de "Sair da partida" fica por cima da tela atual (fora da faixa fixa, que não serve de base para ela).
  const leaveDialog =
    confirmLeave && playing
      ? createPortal(
          <div className="proto ol-leave-layer" data-screen="online-leave">
            <Modal
              id="online-leave"
              kicker={`Sala ${code} · semana ${view.week} de ${view.weeks}`}
              title="Sair da partida?"
              describedBy="online-leave-text"
              onEscape={() => setConfirmLeave(false)}
              focusButton
              footer={
                <>
                  <button type="button" className="pm-back" onClick={() => setConfirmLeave(false)}>Continuar jogando</button>
                  <button type="button" className="fl-leave" onClick={onExit}>Sair da partida</button>
                </>
              }
            >
              <p id="online-leave-text" className="fl-small">
                Um bot joga no seu lugar até o fim. Seu nome continua no placar, como “{autoName(match.seats[you]?.name ?? view.player.name)}”, e você não volta a jogar nesta partida.
              </p>
            </Modal>
          </div>,
          document.body,
        )
      : null;
  const status = (
    <>
      {timer}
      {connection}
      <PresenceLine seats={match.seats} you={you} />
      {notice && <p className="ol-alert ol-game-alert" role="alert">{notice}</p>}
      {sending && <p className="ol-sending" role="status">enviando…</p>}
      {match.refusal && !match.refusal.event && match.refusal.n > match.shown.n && <p className="ol-alert ol-game-alert" role="alert">{roomRefusalText(match.refusal.reason)}</p>}
      {playing && !match.seats[you]?.left && (
        <button type="button" className="ol-leave" onClick={() => setConfirmLeave(true)}>Sair da partida</button>
      )}
      {leaveDialog}
    </>
  );

  if (watch) {
    return (
      <>
        <Replay
          key={`${watch.player}.${watch.week}`}
          turns={[watch]}
          Stage={Stage}
          stageView={stageViewAt}
          reduced={reduced}
          labelOf={labelOf}
          kicker="Última vez"
          onDone={() => setWatch(null)}
        />
        <div className="ol-game-status">{timer}</div>
      </>
    );
  }

  if (view.phase === "ended") {
    return <OnlineEnd code={code} match={match} onAgain={() => send({ type: "again" })} onExit={onExit} status={status} />;
  }

  const last = view.lastSummary;
  if (summary && last) {
    return (
      <>
        <SummaryScreen week={last.week} weeks={view.weeks} summary={last} bots={botSeats(match.seats)} onContinue={() => closeSummary(last.week)} />
        <div className="ol-game-status">{status}</div>
      </>
    );
  }

  const turnSeat = match.seats[view.turn];
  const turnName = turnSeat?.auto ? autoName(turnSeat.name) : (turnSeat?.name ?? view.players[view.turn]?.name ?? "");
  const turnKind = match.seats[view.turn]?.kind ?? "human";
  const others = match.recent.filter((turn) => turn.player !== you);
  const onWatch = (player: number) => setWatch(others.find((turn) => turn.player === player) ?? null);

  if (mine && (reduced || behind === 0)) {
    const humans = Math.max(2, match.seats.filter((seat) => seat.kind === "human").length);
    return (
      <>
        <Play
          key={`${code}:${view.week}`}
          view={view}
          humans={humans}
          events={match.shown.events}
          animate={animate}
          location={location}
          outfit={outfit}
          seenWeek={match.seenWeek}
          saveWarning={null}
          onAct={onAct}
          onAckSummary={() => undefined}
          onNewGame={() => undefined}
          onLocation={setLocation}
          onOutfit={setOutfit}
          turns={others}
          onWatch={onWatch}
          leftover={{
            ask: !leftover.skip && leftover.asked !== view.week,
            skip: leftover.skip,
            onAsked: () => setLeftover((current) => ({ ...current, asked: view.week })),
            onSkip: (skip) => setLeftover((current) => ({ ...current, skip })),
          }}
          score={hudScoreFromView(view)}
          catchUp={match.catchUp && match.catchUp.player === you ? { data: match.catchUp, onClose: () => dispatch({ kind: "catchUpSeen" }) } : undefined}
          arrived={match.own ? { n: match.own.n, events: match.own.events } : undefined}
          ownTurn
          presence={presence}
        />
        <div className="ol-game-status">{status}</div>
      </>
    );
  }

  // Quem assiste (ou quem vai jogar e ainda tem jogadas dos outros para ver): o replay ao vivo, o placar e as últimas jogadas.
  const side = (
    <aside className="ol-watch" aria-label="Partida ao vivo">
      <p className="ts-turn ol-watch-turn" role="status">
        {mine ? <strong>Sua vez: veja o que os outros fizeram</strong> : <>Vez de <strong>{turnName}</strong>{turnKind === "bot" ? " (bot)" : ""}</>}
      </p>
      <p className="ol-small">Semana {view.week} de {view.weeks} · sala {code}</p>
      {mine && <button type="button" className="mm-button is-primary ol-go" onClick={() => dispatch({ kind: "skip" })}>Ir para a minha vez</button>}
      <details className="ol-watch-more" open={sideOpen} onToggle={(event) => setSideOpen(event.currentTarget.open)}>
        <summary>Placar e últimas jogadas</summary>
        <section aria-label="Placar">
          <ScoreTable view={view} presence={presence} />
        </section>
        <TurnFeed turns={others} onWatch={onWatch} labelOf={labelOf} />
      </details>
      {status}
    </aside>
  );

  if (reduced || !Stage) {
    const open = match.queue[0] && !match.queue[0].done ? match.queue[0].record : null;
    return (
      <div className="proto hs-screen ol-watch-screen" data-screen="online-watch">
        <LiveReplayList turn={open} waiting={mine ? null : turnName} labelOf={labelOf}>
          {side}
        </LiveReplayList>
      </div>
    );
  }

  return (
    <LiveReplay
      turns={match.queue}
      step={match.step}
      behind={behind}
      Stage={Stage}
      stageView={stageViewAt}
      labelOf={labelOf}
      waiting={mine ? null : { player: view.turn, name: turnName, kind: turnKind, placeId: view.players[view.turn]?.placeId ?? view.placeId }}
      portraitOf={(player) => view.players[player]?.portraitId}
      kicker="Ao vivo"
      onAdvance={() => dispatch({ kind: "advance" })}
      onSkip={() => dispatch({ kind: "skip" })}
    >
      {side}
    </LiveReplay>
  );
}

/** Fim de jogo online: o resultado de todos (cada um vê o próprio objetivo; dos outros, só se cumpriram). */
function OnlineEnd({ code, match, onAgain, onExit, status }: { code: string; match: MatchState; onAgain: () => void; onExit: () => void; status: ReactNode }) {
  const { view, host, you, seats } = match;
  const isHost = host === you;
  const hostName = host === null ? null : (seats[host]?.name ?? null);
  return (
    <div className="proto hs-screen" data-screen="online-end">
      <Modal
        id="result"
        kicker={`Sala ${code} · semana ${view.weeks} de ${view.weeks}`}
        title="Fim de jogo"
        footer={
          <>
            {isHost && <button type="button" className="pm-back" onClick={onAgain}>Jogar de novo</button>}
            <button type="button" className="fl-leave" onClick={onExit}>Sair</button>
          </>
        }
      >
        <ResultPanel view={view} />
        {!isHost && <p className="fl-small ol-end-wait">{hostName ? `${hostName} (anfitrião) pode chamar todo mundo para jogar de novo.` : "O anfitrião saiu da sala."}</p>}
        <ScorePanel view={view}>
          <ScoreTable view={view} presence={(player) => presenceOf(seats[player])} />
        </ScorePanel>
        {status}
      </Modal>
    </div>
  );
}

/** Quem está fora agora (caiu, automático ou saiu), para todos verem em qualquer tela da partida. */
function PresenceLine({ seats, you }: { seats: readonly SeatView[]; you: number }) {
  const away = seats.flatMap((seat, index) => {
    const presence = presenceOf(seat);
    return presence && index !== you ? [{ index, name: seat.name, presence }] : [];
  });
  if (away.length === 0) return null;
  return (
    <ul className="ol-presence" aria-label="Quem está fora">
      {away.map(({ index, name, presence }) => (
        <li key={index} data-presence={presence}>
          {presence === "away" ? <><strong>{name}</strong> caiu · esperando voltar</> : <><strong>{autoName(name)}</strong>{presence === "left" ? " · saiu da partida" : ""}</>}
        </li>
      ))}
    </ul>
  );
}
