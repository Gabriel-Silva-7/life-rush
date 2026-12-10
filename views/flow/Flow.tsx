import { SEMANA_CHEIA } from "../../viewkit/time";
import { useEffect, useRef } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import balance from "../../content/balance.json";
import { eventById, optionBlocker, weatherExtra, weekChecklist } from "../../rules";
import type { Action, CatchUp, EventOption, GameView, TurnRecord, WeekSummary } from "../../rules";
import type { LabelResolver } from "../../viewkit/describe";
import { changeText, turnHeadline } from "../../viewkit/replay";
import { optionLabels, optionOdds } from "../../viewkit/describe";
import { evictionCardText, rentNoticeLines } from "../../viewkit/hud";
import type { EndWeekPrompt, Presence, PresenceOf } from "../../viewkit";
import { cityPressureNote, explainsCityPressure, maintenanceLines, money, objectiveText, resultHeadline, statKeys, statNames, statWithDelta, weatherText, leftoverHoursText, skipLeftoverLabel, weekChecklistText, weekEndQuestion, weekEndWarnings } from "../../viewkit/flow";
import { StatIcon } from "../town/icons";
import { NewsBackToNormal, NewsCard } from "./Gazeta";
import { FinalWeekBanner, LastChancePanel } from "./LastWeek";
import { finalWeekTitle } from "../../viewkit/lastChance";
import { petWeekLines } from "../../viewkit/pets";
import { PetCard, PetLeftCard } from "./Pet";
import { PrankCard, PrankNoticeActions, PrankNoticePanel, prankDue } from "./Prank";
import { RoleCard, RoleChoicePanel } from "./Role";
import { ScorePanel } from "./Score";
import { BotTag } from "./BotTag";
import "./flow.css";
import "./score.css";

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

/**
 * Cabeçalhos das colunas de atributos. Em telas largas valem os nomes; no telefone o nome inteiro não cabe sem quebrar
 * palavra, então vale o ícone do atributo e o nome fica só para leitor de tela.
 */
function StatHeads() {
  return statKeys.map((key) => (
    <th key={key} scope="col" className="fl-stat-head">
      <span className="fl-stat-name">{statNames[key]}</span>
      <span className="fl-stat-icon"><StatIcon kind={key} size={20} /></span>
    </th>
  ));
}

/** Placar público: nunca mostra objetivo. A coluna Pontos é o total de agora. */
/** Selo de presença ao lado do nome (online): "caiu" para quem está fora há pouco; "(automático)" para quem o bot joga. */
function PresenceTag({ presence }: { presence: Presence | null | undefined }) {
  if (!presence) return null;
  if (presence === "away") return <span className="fl-presence is-away" data-presence="away">caiu</span>;
  return <small className="fl-presence-auto" data-presence={presence}> (automático)</small>;
}

/** `presence`: o selo de quem caiu ou está no automático (só no online). */
export function ScoreTable({ view, presence }: { view: GameView; presence?: PresenceOf }) {
  return (
    <table className="fl-table" aria-label="Placar da partida">
      <caption className="sr-only">Placar: semana {view.week} de {view.weeks}</caption>
      <thead>
        <tr>
          <th scope="col">Jogador</th>
          <StatHeads />
          <th scope="col" className="fl-points-head">Pontos</th>
        </tr>
      </thead>
      <tbody>
        {view.players.map((player) => (
          <tr key={player.index} data-player={player.index} aria-current={!view.shared && player.index === view.viewer ? "true" : undefined}>
            <th scope="row">
              {player.name}
              {player.kind === "bot" && <BotTag />}
              <PresenceTag presence={presence?.(player.index)} />
              {!view.shared && player.index === view.viewer && <small> (você)</small>}
              {player.inDebt && <small> · em dívida</small>}
            </th>
            {statKeys.map((key) => (
              <td key={key}>{money(key, player[key])}</td>
            ))}
            <td className="fl-points" data-score={player.score}>{player.score}</td>
          </tr>
        ))}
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
                <span className="fl-choice-label">
                  {option.label}
                  {option.social && <> <span className="fl-social" role="img" aria-label="opção social">🎉</span></>}
                </span>
                <span className="fl-chips">
                  {optionLabels(option, view.player).map((label) => <span key={label} className="fl-chip">{label}</span>)}
                  {optionOdds(option, view.player).map((label, odd) => <span key={odd} className="fl-chip fl-chip--odds">{label}</span>)}
                </span>
                {reason && <span className="fl-reason">{reason === "insufficient_money" ? "Falta dinheiro em mão." : "Não dá mais tempo esta semana."}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function SummaryPanel({ summary, view, bots }: { summary: WeekSummary; view?: Pick<GameView, "viewer" | "shared"> & Partial<Pick<GameView, "players">>; bots?: readonly number[] }) {
  const viewer = view && !view.shared ? view.viewer : null;
  const botSet = new Set(bots ?? view?.players?.filter((player) => player.kind === "bot").map((player) => player.index) ?? []);
  return (
    <div className="fl-summary" data-week={summary.week}>
      <p className="fl-kicker">Clima da semana: {weatherText(summary.weather, weatherExtra(summary.weather))}</p>
      <table className="fl-table" aria-label={`Resumo da semana ${summary.week}`}>
        <thead>
          <tr>
            <th scope="col">Jogador</th>
            <StatHeads />
          </tr>
        </thead>
        <tbody>
          {summary.players.map((player) => (
            <tr key={player.player} data-player={player.player}>
              <th scope="row">{player.name}{botSet.has(player.player) && <BotTag />}{player.player === viewer && <small> (você)</small>}</th>
              {statKeys.map((key) => {
                const cell = statWithDelta(key, player.start[key], player.end[key]);
                return <td key={key}>{cell.value}{cell.delta && <small className="fl-delta"> ({cell.delta})</small>}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <NewsBackToNormal news={summary.news ?? null} week={summary.week} />
      {explainsCityPressure(summary.week) && <p className="fl-note" data-note="city-pressure">{cityPressureNote()}</p>}
      {summary.players.map((player) => (
        <section key={player.player} className="fl-notes" data-player={player.player}>
          <h4>{player.name}{botSet.has(player.player) && <BotTag />}</h4>
          <ul>
            {maintenanceLines(player.maintenance).map((line) => <li key={line}>{line}</li>)}
            {player.pet && petWeekLines(player.pet).map((line) => <li key={line} data-pet-line={player.pet?.id}>{line}</li>)}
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
            <span className="fl-name">{row.name}{view.players[row.player]?.kind === "bot" && <BotTag />}{!view.shared && row.player === view.viewer && " (você)"}</span>
            <strong className="fl-score" aria-label={`${row.score} pontos`}>{row.score}</strong>
            <span className="fl-breakdown">{row.objectiveDone ? "Objetivo cumprido" : "Objetivo não cumprido"}</span>
          </li>
        ))}
      </ol>
      {view.objective && <ObjectivePanel view={view} />}
      <p className="fl-small">Empate: objetivo cumprido, mais dinheiro, mais Saúde, quem joga primeiro.</p>
    </div>
  );
}

/** Texto do aviso antes de encerrar a semana: uma frase por pendência, com os números calculados pelas regras. */
export function EndWeekWarning({ prompt, id }: { prompt: EndWeekPrompt; id: string }) {
  const lines = weekEndWarnings(prompt.preview);
  if (prompt.hoursLeft !== undefined) lines.push(leftoverHoursText(prompt.hoursLeft));
  return (
    <div className="fl-warning">
      <div id={id}>
        <ul>
          {lines.map((line) => <li key={line}>{line}</li>)}
        </ul>
        <p className="fl-ask">{weekEndQuestion}</p>
      </div>
      {prompt.hoursLeft !== undefined && prompt.onSkipLeftover && (
        <label className="fl-skip">
          <input type="checkbox" checked={prompt.skipLeftover ?? false} onChange={(event) => prompt.onSkipLeftover?.(event.target.checked)} />
          <span>{skipLeftoverLabel}</span>
        </label>
      )}
    </div>
  );
}

/**
 * Botão “Encerrar semana” com o resumo curto do que falta (refeição, lazer, aluguel, horas sobrando). O nome acessível
 * é só “Encerrar semana”; o resumo é a descrição. `icon` e `className` deixam cada vista vesti-lo do seu jeito.
 */
export function EndWeekButton({ view, onClick, disabled = false, className = "", icon }: { view: GameView; onClick: () => void; disabled?: boolean; className?: string; icon?: ReactNode }) {
  const todo = weekChecklist(view.player);
  return (
    <button
      type="button"
      className={`end-week-button${className ? ` ${className}` : ""}`}
      data-pending={todo.length > 0 ? "true" : undefined}
      aria-label="Encerrar semana"
      aria-describedby="end-week-todo"
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      <span className="ewb-text">
        <strong>Encerrar<span className="ewb-week"> semana</span></strong>
        <small id="end-week-todo">{weekChecklistText(todo)}</small>
      </span>
    </button>
  );
}

const FOCUSABLE = 'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * Diálogo modal no padrão do menu do lugar (aria-modal, foco preso). `onEscape` ausente = não fecha com Esc.
 * `focusButton`: o foco inicial vai para o botão do rodapé (a passagem do hot-seat) e não para o diálogo.
 */
export function Modal({ id, title, kicker, children, footer, onEscape, focusButton = false, describedBy }: { id: string; title: string; kicker: string; children: ReactNode; footer?: ReactNode; onEscape?: () => void; focusButton?: boolean; describedBy?: string }) {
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
      <section ref={dialog} className="place-menu fl-dialog" data-dialog={id} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={describedBy} tabIndex={-1} onKeyDown={onKeyDown}>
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

/**
 * Registro das últimas vezes dos outros jogadores (o feed do placar), com o botão para rever cada uma. As vezes já vêm
 * na versão pública: de outro humano, sem dinheiro nem evento pessoal.
 */
export function TurnFeed({ turns, onWatch, labelOf }: { turns: readonly TurnRecord[]; onWatch?: (player: number) => void; labelOf?: LabelResolver }) {
  if (turns.length === 0) return null;
  return (
    <section className="fl-feed-wrap" aria-labelledby="fl-feed-title">
      <h4 id="fl-feed-title">Últimas jogadas</h4>
      <ul className="fl-feed">
        {turns.map((turn) => (
          <li key={turn.player} data-player={turn.player}>
            <div>
              <strong>{turn.name}</strong>{turn.kind === "bot" && <BotTag />}
              <p>{turnHeadline(turn, labelOf)}</p>
            </div>
            {onWatch && <button type="button" className="pm-back fl-watch" onClick={() => onWatch(turn.player)}>{`Ver turno de ${turn.name}`}</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** O que aconteceu com o jogador desde a última vez dele: só os números dele e, dos outros, a vez pública. */
export function CatchUpPanel({ data, labelOf }: { data: CatchUp; labelOf?: LabelResolver }) {
  return (
    <div className="fl-catchup" data-catchup={data.player}>
      {data.changes.length > 0 && (
        <section>
          <h4>Seus contadores</h4>
          <ul>{data.changes.map((change) => <li key={change.key} data-change={change.key}>{changeText(change)}</li>)}</ul>
        </section>
      )}
      {data.weeks.map((entry) => (
        <section key={entry.week} data-week={entry.week}>
          <h4>Virada da semana {entry.week}</h4>
          <ul>
            {maintenanceLines(entry.row.maintenance).map((line) => <li key={line}>{line}</li>)}
            {entry.next && <li>Clima da nova semana: {weatherText(entry.next, weatherExtra(entry.next))}.</li>}
          </ul>
        </section>
      ))}
      {data.turns.length > 0 && (
        <section>
          <h4>Os outros jogaram</h4>
          <ul>{data.turns.map((turn) => <li key={`${turn.player}:${turn.week}`}><strong>{turn.name}{turn.kind === "bot" && <BotTag />}:</strong> {turnHeadline(turn, labelOf)}</li>)}</ul>
        </section>
      )}
    </div>
  );
}

/** Resumo "desde a sua última vez" aberto no começo da vez (hot-seat, depois de confirmar a passagem). */
export interface CatchUpPrompt {
  readonly data: CatchUp;
  readonly onClose: () => void;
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
  /** Aviso antes de encerrar a semana, aberto pelo jogador que está com o aparelho. */
  readonly endWeek?: EndWeekPrompt;
  /** Últimas vezes dos outros (feed do placar) e o “Ver turno de X”. */
  readonly turns?: readonly TurnRecord[];
  readonly onWatch?: (player: number) => void;
  /** Resumo do que aconteceu desde a última vez de quem está com o aparelho. */
  readonly catchUp?: CatchUpPrompt;
  readonly labelOf?: LabelResolver;
  /** Abertura da última semana ainda não vista por quem está com o aparelho: aviso e tela "Última chance". */
  readonly lastChanceDue?: boolean;
  readonly onAckLastChance?: () => void;
  /** Online: o selo de quem caiu ou está no automático, no placar. */
  readonly presence?: PresenceOf;
  /** A semana de quem está com o aparelho encerrou sozinha (semana cheia): o resumo começa pelo aviso. */
  readonly weekFull?: boolean;
}

/**
 * Prioridade: resultado final → resumo da semana → resumo da vez dos outros → escolha do papel → aviso da última semana
 * com a "Última chance" (só na última semana, uma vez por jogador) → abertura da semana (o jornal, se há manchete, e o
 * evento pessoal) → carta do despejo → carta do aluguel → carta de pegadinha (com a decisão da multa) → aviso de
 * encerramento; o placar abre por botão. O jornal vem no mesmo cartão de abertura, antes do evento: é lido antes de
 * qualquer ação e não custa horas.
 */
export function FlowDialogs({ view, dispatch, summaryDue, onAckSummary, onNewGame, scoreboardOpen, onCloseScoreboard, endWeek, turns = [], onWatch, catchUp, labelOf, lastChanceDue = false, onAckLastChance, presence, weekFull = false }: FlowDialogsProps) {
  if (view.phase === "ended") {
    return (
      <Modal id="result" kicker={`Semana ${view.weeks} de ${view.weeks}`} title="Fim de jogo" footer={<button type="button" className="pm-back" onClick={onNewGame}>Novo jogo</button>}>
        <ResultPanel view={view} />
        <ScorePanel view={view}>
          <ScoreTable view={view} presence={presence} />
        </ScorePanel>
      </Modal>
    );
  }
  if (summaryDue && view.lastSummary) {
    const last = view.lastSummary;
    return (
      <Modal id="summary" kicker={`Semana ${last.week} de ${view.weeks}`} title={`Resumo da semana ${last.week}`} onEscape={onAckSummary} footer={<button type="button" className="pm-back" onClick={onAckSummary}>Continuar</button>}>
        {weekFull && <p className="fl-week-full" role="status">{SEMANA_CHEIA}</p>}
        {(() => {
          const mine = view.shared ? undefined : last.players.find((row) => row.player === view.viewer)?.pet;
          return mine?.left ? <PetLeftCard report={mine} /> : null;
        })()}
        <SummaryPanel summary={last} view={view} />
        {view.objective && <ObjectivePanel view={view} />}
      </Modal>
    );
  }
  if (catchUp) {
    return (
      <Modal id="catch-up" kicker={`Semana ${view.week} de ${view.weeks}`} title="Desde a sua última vez" onEscape={catchUp.onClose} footer={<button type="button" className="pm-back" onClick={catchUp.onClose}>Começar a minha vez</button>}>
        <CatchUpPanel data={catchUp.data} labelOf={labelOf} />
      </Modal>
    );
  }
  if (view.roleChoice) {
    return (
      <Modal id="role-choice" kicker="Começo da partida" title="Escolha seu papel">
        <RoleChoicePanel view={view} offer={view.roleChoice} dispatch={dispatch} />
      </Modal>
    );
  }
  if (lastChanceDue && view.lastChance && onAckLastChance) {
    return (
      <Modal id="last-chance" kicker={`Semana ${view.week} de ${view.weeks}`} title={finalWeekTitle} onEscape={onAckLastChance} focusButton footer={<button type="button" className="pm-back" onClick={onAckLastChance}>Continuar</button>}>
        <FinalWeekBanner week={view.week} weeks={view.weeks} />
        <LastChancePanel view={view} chance={view.lastChance} />
      </Modal>
    );
  }
  if (view.pendingEvent) {
    return (
      <Modal id="event" kicker="Abertura da semana" title="O que vai ser?">
        <NewsCard news={view.news} week={view.week} />
        <EventPanel view={view} dispatch={dispatch} />
      </Modal>
    );
  }
  if (view.canAct && view.player.housing.evictionCard) {
    const close = () => dispatch({ type: "CloseRentNotice", by: view.viewer });
    const card = evictionCardText(view.player);
    return (
      <Modal id="eviction" kicker={`Semana ${view.week} de ${view.weeks}`} title={card.title} onEscape={close} footer={<button type="button" className="pm-back" onClick={close}>Entendi</button>}>
        <ul className="fl-rent">
          {card.lines.map((line) => <li key={line}>{line}</li>)}
        </ul>
      </Modal>
    );
  }
  if (view.canAct && view.player.housing.rentNotice) {
    const close = () => dispatch({ type: "CloseRentNotice", by: view.viewer });
    return (
      <Modal id="rent" kicker={`Semana ${view.week} de ${view.weeks}`} title="Aluguel vence esta semana" onEscape={close} footer={<button type="button" className="pm-back" onClick={close}>Entendi</button>}>
        <ul className="fl-rent">
          {rentNoticeLines(view.player).map((line) => <li key={line}>{line}</li>)}
        </ul>
      </Modal>
    );
  }
  if (prankDue(view)) {
    const fine = view.player.prank.fineDue;
    return (
      <Modal id="prank" kicker={`Semana ${view.week} · começo do turno`} title={fine ? "Multa-surpresa!" : "Recado da Banca do Zoeiro"} footer={<PrankNoticeActions view={view} dispatch={dispatch} />} focusButton>
        <PrankNoticePanel view={view} />
      </Modal>
    );
  }
  if (endWeek) {
    return (
      <Modal
        id="end-week"
        kicker={`Semana ${view.week} de ${view.weeks}`}
        title="Antes de encerrar a semana"
        describedBy="end-week-warning"
        onEscape={endWeek.onStay}
        focusButton
        footer={
          <>
            <button type="button" className="pm-back fl-stay" onClick={endWeek.onStay}>Voltar e planejar</button>
            <button type="button" className="fl-leave" onClick={endWeek.onConfirm}>Encerrar mesmo assim</button>
          </>
        }
      >
        <EndWeekWarning prompt={endWeek} id="end-week-warning" />
      </Modal>
    );
  }
  if (scoreboardOpen) {
    return (
      <Modal id="scoreboard" kicker={`Semana ${view.week} de ${view.weeks}`} title="Placar" onEscape={onCloseScoreboard} footer={<button type="button" className="pm-back" onClick={onCloseScoreboard}>Voltar ao mapa</button>}>
        <ScorePanel view={view}>
          <ScoreTable view={view} presence={presence} />
        </ScorePanel>
        {view.lastChance && <LastChancePanel view={view} chance={view.lastChance} />}
        <RoleCard view={view} />
        <PetCard view={view} />
        <PrankCard view={view} />
        <ObjectivePanel view={view} />
        <p className="fl-small"><WeatherBadge view={view} /></p>
        <TurnFeed turns={turns} onWatch={onWatch} labelOf={labelOf} />
      </Modal>
    );
  }
  return null;
}
