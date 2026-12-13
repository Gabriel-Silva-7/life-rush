import { NextObjective } from "../flow/NextObjective";
import type { GameEvent } from "../../rules";
import type { FlowProps, ViewProps } from "../../viewkit";
import { describeEvent } from "../../viewkit/describe";
import { TIME_UP, weekLength, weekPhase } from "../../viewkit/time";
import { walletItems } from "../../viewkit/hud";
import { MusicToggle, SoundToggle } from "../../viewkit/sound";
import { CatchUpPanel, EndWeekButton, EndWeekWarning, EventPanel, ObjectivePanel, ResultPanel, ScoreTable, SummaryPanel, TurnFeed, WeatherBadge } from "../flow/Flow";
import { NewsCard } from "../flow/Gazeta";
import { FinalWeekBanner, LastChancePanel } from "../flow/LastWeek";
import { RoleCard, RoleChoicePanel } from "../flow/Role";
import { ScorePanel } from "../flow/Score";

const feedback = {
  unknown_destination: "Destino desconhecido.",
  unknown_mode: "Modo de viagem desconhecido.",
  unknown_payment: "Forma de pagamento desconhecida.",
  same_place: "Você já está nesse lugar.",
  no_car: "Você ainda não tem carro.",
  no_service: "O ônibus não serve este trecho.",
  no_pass: "Você não tem passe ativo.",
  no_ticket: "Você não tem bilhete.",
  insufficient_money: "Falta dinheiro em mão para a tarifa.",
  debt_limit: "A dívida está no limite: só comida e pagar a dívida.",
  insufficient_hours: TIME_UP,
};

function describeNullEvent(event: GameEvent | undefined, props: ViewProps): string {
  switch (event?.type) {
    case "Walked":
      return "Caminhada concluída.";
    case "WalkRejected":
      return event.reason in feedback ? feedback[event.reason as keyof typeof feedback] : describeEvent(event, props.state);
    default:
      return describeEvent(event, props.state);
  }
}

/** Vista de diagnóstico: o mesmo jogo e o mesmo fluxo (evento, resumo, placar, resultado), em linha e sem arte. */
export function NullView(props: ViewProps & { readonly flow: FlowProps }) {
  const { state, events, destinations, dispatch, flow } = props;
  const ended = state.phase === "ended";
  // O que o jogador acabou de fazer (ou, depois de encerrar o turno, o que a semana trouxe).
  const last = events.filter((event) => event.type !== "TurnStarted" && (!("player" in event) || event.player === state.viewer)).at(-1);
  return (
    <main>
      <header>
        <h1>Life Rush</h1>
        {flow.ownTurn ? <p className="ts-turn"><strong>Sua vez</strong></p> : flow.playerLabel && <p className="ts-turn">Vez de <strong>{flow.playerLabel}</strong></p>}
        <dl>
          <div><dt>Semana</dt><dd>{state.week}</dd></div>
          <div><dt>Tempo da semana</dt><dd aria-label="Tempo da semana" data-hours={state.hours}>{weekPhase(state.hours, undefined, weekLength(state.player))}</dd></div>
          {walletItems(state.player).map((item) => (
            <div key={item.key}><dt>{item.label}</dt><dd aria-label={`${item.label}: ${item.text}`}>{item.text}</dd></div>
          ))}
          <div><dt>Saúde</dt><dd>{state.player.health}</dd></div>
          <div><dt>Educação</dt><dd>{state.player.education}</dd></div>
          <div><dt>Felicidade</dt><dd>{state.player.happiness}</dd></div>
          <div><dt>Estresse</dt><dd>{state.player.stress}</dd></div>
        </dl>
        <p><WeatherBadge view={state} /></p>
        <NextObjective view={state} />
        <SoundToggle className="sound-toggle" />
        <MusicToggle className="sound-toggle" />
        {flow.onOpenSaves && <button type="button" className="saves-button" onClick={flow.onOpenSaves}>Jogos salvos</button>}
      </header>

      {ended && (
        <section aria-labelledby="result-title">
          <h2 id="result-title">Fim de jogo</h2>
          <ResultPanel view={state} />
          <button type="button" onClick={flow.onNewGame}>Novo jogo</button>
        </section>
      )}

      {!ended && flow.summaryDue && state.lastSummary && (
        <section aria-labelledby="summary-title">
          <h2 id="summary-title">Resumo da semana {state.lastSummary.week}</h2>
          <SummaryPanel summary={state.lastSummary} view={state} />
          <button type="button" onClick={flow.onAckSummary}>Continuar</button>
        </section>
      )}

      {!ended && flow.catchUp && (
        <section aria-labelledby="catch-up-title">
          <h2 id="catch-up-title">Desde a sua última vez</h2>
          <CatchUpPanel data={flow.catchUp.data} />
          <button type="button" onClick={flow.catchUp.onClose}>Começar a minha vez</button>
        </section>
      )}

      {!ended && state.roleChoice && (
        <section aria-labelledby="role-choice-title">
          <h2 id="role-choice-title">Escolha seu papel</h2>
          <RoleChoicePanel view={state} offer={state.roleChoice} dispatch={dispatch} />
        </section>
      )}

      {!ended && !flow.summaryDue && state.lastChance && (
        <section aria-labelledby="last-chance-title">
          <h2 id="last-chance-title">Última chance</h2>
          {flow.lastChanceDue && <FinalWeekBanner week={state.week} weeks={state.weeks} />}
          <LastChancePanel view={state} chance={state.lastChance} />
          {flow.lastChanceDue && flow.onAckLastChance && <button type="button" onClick={flow.onAckLastChance}>Continuar</button>}
        </section>
      )}

      {!ended && state.pendingEvent && (
        <section aria-labelledby="event-title">
          <h2 id="event-title">Evento da semana</h2>
          <NewsCard news={state.news} week={state.week} />
          <EventPanel view={state} dispatch={dispatch} />
        </section>
      )}

      {!ended && flow.endWeek && (
        <section aria-labelledby="end-week-title" aria-describedby="end-week-warning">
          <h2 id="end-week-title">Antes de encerrar a semana</h2>
          <EndWeekWarning prompt={flow.endWeek} id="end-week-warning" />
          <button type="button" onClick={flow.endWeek.onStay}>Voltar e planejar</button>
          <button type="button" onClick={flow.endWeek.onConfirm}>Encerrar mesmo assim</button>
        </section>
      )}

      <section aria-labelledby="score-title">
        <h2 id="score-title">Placar</h2>
        <ScorePanel view={state}>
          <ScoreTable view={state} presence={flow.presence} />
        </ScorePanel>
        <RoleCard view={state} />
        <ObjectivePanel view={state} />
        <TurnFeed turns={flow.turns ?? []} onWatch={flow.onWatch} />
      </section>

      {!ended && (
        <section aria-labelledby="destinations-title">
          <h2 id="destinations-title">Lugares</h2>
          <ul>
            {destinations.map(({ place, isCurrent }) => (
              <li key={place.id}>
                <button
                  type="button"
                  disabled={isCurrent}
                  onClick={() => dispatch({ type: "Walk", to: place.id })}
                >
                  <strong>{place.label}</strong>
                  <span>{isCurrent ? "Local atual" : "Caminhar"}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="feedback" role="status">{describeNullEvent(last, props)}</p>
      {!ended && (
        <EndWeekButton view={state} className="end-week" onClick={() => dispatch({ type: "EndWeek" })} />
      )}
    </main>
  );
}
