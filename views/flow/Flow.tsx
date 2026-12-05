import { useEffect, useRef } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import balance from "../../content/balance.json";
import { eventById, optionBlocker, weatherExtra } from "../../rules";
import type { Action, EventOption, GameView, WeekSummary } from "../../rules";
import { optionLabels } from "../../viewkit/describe";
import { maintenanceLines, money, objectiveText, resultHeadline, statKeys, statNames, statWithDelta, weatherText } from "../../viewkit/flow";
import "./flow.css";

// Blocos do fluxo da partida (evento, resumo, placar, objetivo, resultado). São só apresentação: leem a projeção
// (`GameView`) e devolvem ações para o App. `FlowDialogs` os põe em diálogos na cidade; a vista Null os mostra em linha.

export function WeatherBadge({ view }: { view: GameView }) {
  return (
    <span className="fl-weather" data-weather={view.weather}>
      {weatherText(view.weather, view.weatherExtra)}
    </span>
  );
}

export function ObjectivePanel({ view }: { view: GameView }) {
  if (!view.objective) {
    return <p className="fl-objective is-hidden">Objetivo secreto: será revelado a você na semana {balance.objectives.revealWeek}.</p>;
  }
  const { label, text } = objectiveText(view.objective.id);
  return (
    <p className="fl-objective" data-objective={view.objective.id}>
      <strong>Seu objetivo secreto: {label}.</strong> {text} <span className="fl-small">Só você vê isto. Vale na semana {balance.objectives.checkWeek}.</span>
    </p>
  );
}

function stressDeduction(penalty: number): string {
  return penalty > 0 ? `−${penalty}` : "0";
}

/** Placar público: nunca mostra objetivo. */
export function ScoreTable({ view }: { view: GameView }) {
  const deductions = new Map(view.result?.ranking.map((row) => [row.player, row.breakdown.stressPenalty]));
  return (
    <table className="fl-table" aria-label="Placar da partida">
      <caption className="sr-only">Placar: semana {view.week} de {view.weeks}</caption>
      <thead>
        <tr>
          <th scope="col">Jogador</th>
          {statKeys.map((key) => <th key={key} scope="col">{statNames[key]}</th>)}
        </tr>
      </thead>
      <tbody>
        {view.players.map((player) => {
          const penalty = deductions.get(player.index);
          return (
            <tr key={player.index} data-player={player.index} aria-current={!view.shared && player.index === view.viewer ? "true" : undefined}>
              <th scope="row">
                {player.name}
                {!view.shared && player.index === view.viewer && <small> (você)</small>}
                {player.debt && <small> · em dívida</small>}
              </th>
              {statKeys.map((key) => (
                <td key={key}>
                  {money(key, player[key])}
                  {key === "stress" && penalty !== undefined && (
                    <small className="fl-penalty"><span className="sr-only">Desconto de estresse </span>{stressDeduction(penalty)} pts</small>
                  )}
                </td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function EventPanel({ view, dispatch }: { view: GameView; dispatch: (action: Action) => void }) {
  const def = view.pendingEvent ? eventById(view.pendingEvent) : undefined;
  if (!def) return null;
  const blocker = (option: EventOption) => optionBlocker(view.player, option);
  return (
    <div className="fl-event" data-event={def.id}>
      <p className="fl-kicker">Semana {view.week} · <WeatherBadge view={view} /></p>
      <h3 className="fl-title">{def.label}</h3>
      <p>{def.blurb}</p>
      <ul className="fl-choices" aria-label="Escolhas">
        {def.options.map((option, index) => {
          const reason = blocker(option);
          return (
            <li key={option.label}>
              <button
                type="button"
                className="fl-choice"
                data-option={index}
                aria-disabled={reason ? "true" : undefined}
                onClick={() => dispatch({ type: "ChooseEvent", eventId: def.id, optionIndex: index, by: view.viewer })}
              >
                <span className="fl-choice-label">{option.label}</span>
                <span className="fl-chips">
                  {optionLabels(option).map((label) => <span key={label} className="fl-chip">{label}</span>)}
                </span>
                {reason && <span className="fl-reason">{reason === "insufficient_money" ? "Sem dinheiro para isso." : "Sem horas para isso."}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="fl-small">Texto provisório.</p>
    </div>
  );
}

export function SummaryPanel({ summary, view }: { summary: WeekSummary; view?: Pick<GameView, "viewer" | "shared"> }) {
  const viewer = view && !view.shared ? view.viewer : null;
  return (
    <div className="fl-summary" data-week={summary.week}>
      <p className="fl-kicker">Clima da semana: {weatherText(summary.weather, weatherExtra(summary.weather))}</p>
      <table className="fl-table" aria-label={`Resumo da semana ${summary.week}`}>
        <thead>
          <tr>
            <th scope="col">Jogador</th>
            {statKeys.map((key) => <th key={key} scope="col">{statNames[key]}</th>)}
          </tr>
        </thead>
        <tbody>
          {summary.players.map((player) => (
            <tr key={player.player} data-player={player.player}>
              <th scope="row">{player.name}{player.player === viewer && <small> (você)</small>}</th>
              {statKeys.map((key) => {
                const cell = statWithDelta(key, player.start[key], player.end[key]);
                return <td key={key}>{cell.value}{cell.delta && <small className="fl-delta"> ({cell.delta})</small>}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {summary.players.map((player) => (
        <section key={player.player} className="fl-notes" data-player={player.player}>
          <h4>{player.name}</h4>
          <ul>
            {maintenanceLines(player.maintenance).map((line) => <li key={line}>{line}</li>)}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function ResultPanel({ view }: { view: GameView }) {
  const result = view.result;
  if (!result) return null;
  return (
    <div className="fl-result">
      <p className="fl-headline" data-winner={result.winner}>{resultHeadline(view)}</p>
      <ol className="fl-ranking" aria-label="Classificação final">
        {result.ranking.map((row) => (
          <li key={row.player} data-player={row.player} data-rank={row.rank} aria-current={!view.shared && row.player === view.viewer ? "true" : undefined}>
            <span className="fl-rank">{row.rank}º</span>
            <span className="fl-name">{row.name}{!view.shared && row.player === view.viewer && " (você)"}</span>
            <strong className="fl-score" aria-label={`${row.score} pontos`}>{row.score}</strong>
            <span className="fl-breakdown">
              Dinheiro {row.breakdown.money} · Saúde {row.breakdown.health} · Educação {row.breakdown.education} · Felicidade {row.breakdown.happiness} · Objetivo {row.objectiveDone ? `+${row.breakdown.objective}` : "não cumprido"} · Estresse {stressDeduction(row.breakdown.stressPenalty)}
            </span>
          </li>
        ))}
      </ol>
      {view.objective && <ObjectivePanel view={view} />}
      <p className="fl-small">
        Dinheiro, Saúde, Educação e Felicidade somam pontos. O objetivo dá +{balance.objectives.bonus}. A cada {balance.score.stress.divisor} pontos de estresse acima de {balance.score.stress.threshold}, perde-se 1 ponto.
      </p>
      <p className="fl-small">
        Empate: objetivo cumprido, mais dinheiro, mais Saúde, quem joga primeiro.
      </p>
    </div>
  );
}

const FOCUSABLE = 'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * Diálogo modal no padrão do menu do lugar (aria-modal, foco preso). `onEscape` ausente = não fecha com Esc.
 * `focusButton`: o foco inicial vai para o botão do rodapé (a passagem do hot-seat) e não para o diálogo.
 */
export function Modal({ id, title, kicker, children, footer, onEscape, focusButton = false }: { id: string; title: string; kicker: string; children: ReactNode; footer?: ReactNode; onEscape?: () => void; focusButton?: boolean }) {
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    const button = focusButton ? dialog.current?.querySelector<HTMLElement>(".pm-foot button") : null;
    (button ?? dialog.current)?.focus();
  }, [id, focusButton]);

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape" && onEscape) {
      event.stopPropagation();
      onEscape();
      return;
    }
    if (event.key !== "Tab" || !dialog.current) return;
    const items = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="place-scrim">
      <section ref={dialog} className="place-menu fl-dialog" data-dialog={id} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} tabIndex={-1} onKeyDown={onKeyDown}>
        <header className="pm-head">
          <div className="pm-title">
            <p className="pm-kicker">{kicker}</p>
            <h3 id={`${id}-title`}>{title}</h3>
          </div>
        </header>
        <div className="fl-body">{children}</div>
        {footer && <footer className="pm-foot">{footer}</footer>}
      </section>
    </div>
  );
}

export interface FlowDialogsProps {
  readonly view: GameView;
  readonly dispatch: (action: Action) => void;
  /** Há resumo de semana ainda não visto. */
  readonly summaryDue: boolean;
  readonly onAckSummary: () => void;
  readonly onNewGame: () => void;
  readonly scoreboardOpen: boolean;
  readonly onCloseScoreboard: () => void;
}

/** Prioridade: resultado final → resumo da semana → evento pessoal; o placar abre por botão. */
export function FlowDialogs({ view, dispatch, summaryDue, onAckSummary, onNewGame, scoreboardOpen, onCloseScoreboard }: FlowDialogsProps) {
  if (view.phase === "ended") {
    return (
      <Modal id="result" kicker={`Semana ${view.weeks} de ${view.weeks}`} title="Fim de jogo" footer={<button type="button" className="pm-back" onClick={onNewGame}>Novo jogo</button>}>
        <ResultPanel view={view} />
        <ScoreTable view={view} />
      </Modal>
    );
  }
  if (summaryDue && view.lastSummary) {
    const last = view.lastSummary;
    return (
      <Modal id="summary" kicker={`Semana ${last.week} de ${view.weeks}`} title={`Resumo da semana ${last.week}`} onEscape={onAckSummary} footer={<button type="button" className="pm-back" onClick={onAckSummary}>Continuar</button>}>
        <SummaryPanel summary={last} view={view} />
        {view.objective && <ObjectivePanel view={view} />}
      </Modal>
    );
  }
  if (view.pendingEvent) {
    return (
      <Modal id="event" kicker="Abertura da semana" title="O que vai ser?">
        <EventPanel view={view} dispatch={dispatch} />
      </Modal>
    );
  }
  if (scoreboardOpen) {
    return (
      <Modal id="scoreboard" kicker={`Semana ${view.week} de ${view.weeks}`} title="Placar" onEscape={onCloseScoreboard} footer={<button type="button" className="pm-back" onClick={onCloseScoreboard}>Voltar ao mapa</button>}>
        <ScoreTable view={view} />
        <ObjectivePanel view={view} />
        <p className="fl-small"><WeatherBadge view={view} /></p>
      </Modal>
    );
  }
  return null;
}
