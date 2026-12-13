import { useModalFocus } from "../../viewkit/modalFocus";
import { SEMANA_CHEIA } from "../../viewkit/time";
import { useState } from "react";
import type { ReactNode } from "react";
import balance from "../../content/balance.json";
import { chapterOf, defaultWeeks, eventById, headlineById, optionBlocker, weatherExtra, weekChecklist } from "../../rules";
import type { Action, CatchUp, EventOption, GameView, TurnRecord, WeekSummary } from "../../rules";
import type { LabelResolver } from "../../viewkit/describe";
import { changeText, turnHeadline } from "../../viewkit/replay";
import { describeEvent, optionLabels, optionOdds } from "../../viewkit/describe";
import { evictionCardText, rentNoticeLines } from "../../viewkit/hud";
import type { BotReplayPreference, EndWeekPrompt, FlowProps, Presence, PresenceOf } from "../../viewkit";
import { cityPressureNote, explainsCityPressure, hospitalLine, hungerLine, maintenanceLines, rentLine, money, objectiveText, resultHeadline, statKeys, statNames, statWithDelta, weatherText, leftoverHoursText, skipLeftoverLabel, weekChecklistText, weekEndQuestion, weekEndWarnings } from "../../viewkit/flow";
import { StatIcon } from "../town/icons";
import { NewsBackToNormal, NewsCard } from "./Gazeta";
import { FinalWeekBanner, LastChancePanel } from "./LastWeek";
import { finalWeekTitle } from "../../viewkit/lastChance";
import { petWeekLines } from "../../viewkit/pets";
import { scheduleVibeJamReview } from "../../viewkit/vibeJamReview";
import { PetCard, PetLeftCard } from "./Pet";
import { PrankCard, PrankNoticeActions, PrankNoticePanel, prankDue } from "./Prank";
import { RoleCard, RoleChoicePanel } from "./Role";
import { FinalTieBreakNote, ScorePanel } from "./Score";
import { WeekCardArt } from "./WeekCard";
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
  const chapter = chapterOf(view.week);
  const reveal = (chapter - 1) * defaultWeeks + balance.objectives.revealWeek;
  if (!view.objective) {
    return <p className="fl-objective is-hidden">Objetivo secreto: será revelado a você na semana {reveal}.</p>;
  }
  const check = view.weeks > defaultWeeks ? chapter * defaultWeeks : balance.objectives.checkWeek;
  const { label, text } = objectiveText(view.objective.id, view.week, view.weeks);
  return (
    <p className="fl-objective" data-objective={view.objective.id}>
      <strong>Seu objetivo secreto: {label}.</strong> {text} <span className="fl-small">Só você vê isto. Vale na semana {check}.</span>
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
              {player.inDebt && <small> · dívida em aberto</small>}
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

export function EventPanel({ view, dispatch, card = false }: { view: GameView; dispatch: (action: Action) => void; card?: boolean }) {
  const def = view.pendingEvent ? eventById(view.pendingEvent) : undefined;
  if (!def) return null;
  const blocker = (option: EventOption) => optionBlocker(view.player, option);
  return (
    <div className="fl-event" data-event={def.id}>
      <p className="fl-kicker">Semana {view.week} · <WeatherBadge view={view} /></p>
      {!card && <h3 className="fl-title">{def.label}</h3>}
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
  const own = summary.players.find((row) => row.player === viewer);
  return (
    <div className="fl-summary" data-week={summary.week}>
      <ul className="week-highlights" aria-label="Destaques da semana">
        {(["money", "education", "health"] as const).map((stat) => {
          const delta = (row: WeekSummary["players"][number]) => row.end[stat] - row.start[stat];
          const best = summary.players.reduce((top, row) => delta(row) > delta(top) ? row : top);
          const row = own ?? best;
          const cell = statWithDelta(stat, row.start[stat], row.end[stat]);
          return (
            <li key={stat} data-highlight={stat}>
              <StatIcon kind={stat} size={22} />
              <span>{statNames[stat]}</span>
              <strong>{cell.delta ? (stat === "money" ? cell.delta.replace(/^(.)/, "$1$$") : cell.delta) : "Sem mudança"}</strong>
              {!own && cell.delta && <small>{row.name}</small>}
            </li>
          );
        })}
      </ul>
      <details className="week-log">
        <summary>Registro completo</summary>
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
      </details>
    </div>
  );
}

export function ResultPanel({ view }: { view: GameView }) {
  const result = view.result;
  if (!result) return null;
  return (
    <div className="fl-result" {...(import.meta.env.VITE_VIBEJAM_GAME_ID ? { ref: scheduleVibeJamReview } : {})}>
      <p className="fl-headline" data-winner={result.winner}>{resultHeadline(view)}</p>
      <ol className="fl-ranking" aria-label="Classificação final">
        {result.ranking.map((row) => (
          <li key={row.player} data-player={row.player} data-rank={row.rank} aria-current={!view.shared && row.player === view.viewer ? "true" : undefined}>
            <span className="fl-rank">{row.rank}º</span>
            <span className="fl-name">{row.name}{view.players[row.player]?.kind === "bot" && <BotTag />}{!view.shared && row.player === view.viewer && " (você)"}</span>
            <strong className="fl-score" aria-label={`${row.score} pontos`}>{row.score}</strong>
            <span className="fl-breakdown">{row.objectivesDone !== undefined
              ? `${row.objectivesDone} de ${chapterOf(view.weeks)} objetivos cumpridos`
              : row.objectiveDone ? "Objetivo cumprido" : "Objetivo não cumprido"}</span>
          </li>
        ))}
      </ol>
      {view.objective && <ObjectivePanel view={view} />}
      <FinalTieBreakNote weeks={view.weeks} />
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
  const todo = weekChecklist(view.player, view.week);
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

export function Modal({ id, title, kicker, children, footer, onEscape, focusButton = false, describedBy, card = false }: { id: string; title: string; kicker: string; children: ReactNode; footer?: ReactNode; onEscape?: () => void; focusButton?: boolean; describedBy?: string; card?: boolean }) {
  const focus = useModalFocus(id, onEscape, focusButton ? ".pm-foot button" : undefined);

  return (
    <div className="place-scrim">
      <section {...focus} className="place-menu fl-dialog" data-dialog={id} data-card={card ? "true" : undefined} role="dialog" aria-modal="true" aria-labelledby={card && id === "event" ? `${id}-kicker ${id}-title` : `${id}-title`} aria-describedby={describedBy} tabIndex={-1}>
        <header className="pm-head">
          <div className="pm-title">
            <p id={`${id}-kicker`} className="pm-kicker">{kicker}</p>
            <h3 id={`${id}-title`}>{title}</h3>
          </div>
        </header>
        <div className="fl-body">{children}</div>
        {footer && <footer className="pm-foot" aria-labelledby={`${id}-title`}>{footer}</footer>}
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
  readonly cards?: boolean;
  readonly promotion?: FlowProps["promotion"];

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
  readonly botReplay?: BotReplayPreference;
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
  readonly idle?: ReactNode;
}

/**
 * Prioridade: resultado final → resumo da semana → resumo da vez dos outros → escolha do papel → aviso da última semana
 * com a "Última chance" (só na última semana, uma vez por jogador) → abertura da semana (o jornal, se há manchete, e o
 * evento pessoal) → carta do despejo → carta do aluguel → carta de pegadinha (com a decisão da multa) → aviso de
 * encerramento; o placar abre por botão. O jornal vem no mesmo cartão de abertura, antes do evento: é lido antes de
 * qualquer ação e não custa horas.
 */
type WeekEffect = { id: string; title: string; line: string };

function maintenanceCards(report: WeekSummary["players"][number]["maintenance"]): WeekEffect[] {
  return [
    { id: "hunger", title: "Faltou comer", line: hungerLine(report) },
    { id: "rent", title: report.rentLate ? "Aluguel atrasado" : "Aluguel cobrado", line: rentLine(report) },
    { id: "hospital", title: "Internação", line: hospitalLine(report) },
  ].filter((effect): effect is WeekEffect => effect.line !== null);
}

function WeekEffectCard({ effect, kicker, onNext }: { effect: WeekEffect; kicker: string; onNext: () => void }) {
  return (
    <Modal id={`week-${effect.id}`} kicker={kicker} title={effect.title} card focusButton
      footer={<button className="pm-back" type="button" onClick={onNext}>Continuar</button>}>
      <WeekCardArt group="effects" id={effect.id} />
      <p className="week-card-effect">{effect.line}</p>
    </Modal>
  );
}

export function FlowDialogs({ view, dispatch, summaryDue, onAckSummary, onNewGame, scoreboardOpen, onCloseScoreboard, endWeek, turns = [], onWatch, botReplay, catchUp, labelOf, lastChanceDue = false, onAckLastChance, presence, weekFull = false, cards = false, promotion, idle = null }: FlowDialogsProps) {
  const [newsSeen, setNewsSeen] = useState<number | null>(null);
  const [effectsSeen, setEffectsSeen] = useState<ReadonlySet<string>>(() => new Set());
  const closingWeek = summaryDue ? view.lastSummary?.week : catchUp?.data.weeks.at(-1)?.week;
  const ownRow = view.shared ? undefined : summaryDue
    ? view.lastSummary?.players.find((row) => row.player === view.viewer)
    : catchUp?.data.weeks.at(-1)?.row;
  const effectKey = (id: string) => `${view.viewer}:${closingWeek}:${id}`;
  const effect = cards && ownRow && maintenanceCards(ownRow.maintenance).find(({ id }) => !effectsSeen.has(effectKey(id)));
  const headline = view.pendingEvent && cards && newsSeen !== view.week ? headlineById(view.news) : undefined;
  const pending = view.pendingEvent ? eventById(view.pendingEvent) : undefined;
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
  if (cards && promotion) {
    return <WeekEffectCard effect={{ id: "promotion", title: "Promoção!", line: describeEvent(promotion.event, view, labelOf) }} kicker={`Semana ${view.week} · Trabalho`} onNext={promotion.onClose} />;
  }
  if (effect && closingWeek !== undefined) {
    return <WeekEffectCard key={effectKey(effect.id)} effect={effect} kicker={`Virada da semana ${closingWeek}`} onNext={() => setEffectsSeen((seen) => new Set([...seen, effectKey(effect.id)]))} />;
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
  if (headline) {
    return (
      <Modal id="week-news" kicker={`Semana ${view.week} · A Gazeta do Corre`} title={headline.headline} card focusButton
        footer={<button type="button" className="pm-back" onClick={() => setNewsSeen(view.week)}>Continuar</button>}>
        <WeekCardArt group="news" id={headline.id} />
        <NewsCard news={view.news} week={view.week} compact />
      </Modal>
    );
  }
  if (cards && pending) {
    return (
      <Modal key={`${view.week}:${pending.id}`} id="event" kicker="O que vai ser?" title={pending.label} card>
        <WeekCardArt group="choices" id={pending.id} />
        <EventPanel view={view} dispatch={dispatch} card />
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
      <Modal id="eviction" kicker={`Semana ${view.week} de ${view.weeks}`} title={card.title} card={cards} focusButton={cards} onEscape={close} footer={<button type="button" className="pm-back" onClick={close}>Entendi</button>}>
        {cards && <WeekCardArt group="effects" id="rent" />}
        <ul className="fl-rent">
          {card.lines.map((line) => <li key={line}>{line}</li>)}
        </ul>
      </Modal>
    );
  }
  if (view.canAct && view.player.housing.rentNotice) {
    const close = () => dispatch({ type: "CloseRentNotice", by: view.viewer });
    return (
      <Modal id="rent" kicker={`Semana ${view.week} de ${view.weeks}`} title="Aluguel vence esta semana" card={cards} focusButton={cards} onEscape={close} footer={<button type="button" className="pm-back" onClick={close}>Entendi</button>}>
        {cards && <WeekCardArt group="effects" id="rent" />}
        <ul className="fl-rent">
          {rentNoticeLines(view.player, view.week).map((line) => <li key={line}>{line}</li>)}
        </ul>
      </Modal>
    );
  }
  if (prankDue(view)) {
    const fine = view.player.prank.fineDue;
    return (
      <Modal id="prank" kicker={`Semana ${view.week} · começo do turno`} title={fine ? "Multa-surpresa!" : "Recado da Banca do Zoeiro"} footer={<PrankNoticeActions view={view} dispatch={dispatch} />} card={cards} focusButton>
        {cards && <WeekCardArt group="effects" id="prank" />}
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
        {botReplay && (
          <label>
            <input type="checkbox" checked={botReplay.skip} onChange={(event) => botReplay.onChange(event.currentTarget.checked)} />
            Pular todos os replays automáticos dos bots
          </label>
        )}
        <TurnFeed turns={turns} onWatch={onWatch} labelOf={labelOf} />
      </Modal>
    );
  }
  return idle;
}
