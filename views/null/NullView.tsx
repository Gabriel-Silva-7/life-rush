import type { GameEvent } from "../../rules";
import type { FlowProps, ViewProps } from "../../viewkit";
import { describeEvent } from "../../viewkit/describe";
import { SoundToggle } from "../../viewkit/sound";
import { EventPanel, ObjectivePanel, ResultPanel, ScoreTable, SummaryPanel, WeatherBadge } from "../flow/Flow";

const feedback = {
  unknown_destination: "Destino desconhecido.",
  unknown_mode: "Modo de viagem desconhecido.",
  unknown_payment: "Forma de pagamento desconhecida.",
  same_place: "Você já está nesse lugar.",
  no_car: "Você ainda não tem carro.",
  no_service: "O ônibus só serve trechos longos.",
  no_pass: "Você não tem passe ativo.",
  no_ticket: "Você não tem bilhete.",
  insufficient_money: "Dinheiro insuficiente para a tarifa.",
  insufficient_hours: "Horas insuficientes para caminhar até esse destino.",
};

function describeNullEvent(event: GameEvent | undefined, props: ViewProps): string {
  switch (event?.type) {
    case "Walked":
      return `Caminhada concluída. Custo: ${event.hours} h.`;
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
  const last = events.filter((event) => !("player" in event) || event.player === state.viewer).at(-1);
  return (
    <main>
      <header>
        <h1>Life Rush</h1>
        {flow.playerLabel && <p className="ts-turn">Vez de <strong>{flow.playerLabel}</strong></p>}
        <dl>
          <div><dt>Semana</dt><dd>{state.week}</dd></div>
          <div><dt>Horas restantes</dt><dd>{state.hours} h</dd></div>
          <div><dt>Dinheiro</dt><dd aria-label="Dinheiro">${state.player.money}</dd></div>
          <div><dt>Saúde</dt><dd>{state.player.health}</dd></div>
          <div><dt>Educação</dt><dd>{state.player.education}</dd></div>
          <div><dt>Felicidade</dt><dd>{state.player.happiness}</dd></div>
          <div><dt>Estresse</dt><dd>{state.player.stress}</dd></div>
        </dl>
        <p><WeatherBadge view={state} /></p>
        <SoundToggle className="sound-toggle" />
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

      {!ended && state.pendingEvent && (
        <section aria-labelledby="event-title">
          <h2 id="event-title">Evento da semana</h2>
          <EventPanel view={state} dispatch={dispatch} />
        </section>
      )}

      <section aria-labelledby="score-title">
        <h2 id="score-title">Placar</h2>
        <ScoreTable view={state} />
        <ObjectivePanel view={state} />
      </section>

      {!ended && (
        <section aria-labelledby="destinations-title">
          <h2 id="destinations-title">Lugares</h2>
          <ul>
            {destinations.map(({ place, hours, isCurrent }) => (
              <li key={place.id}>
                <button
                  type="button"
                  disabled={isCurrent}
                  onClick={() => dispatch({ type: "Walk", to: place.id })}
                >
                  <strong>{place.label}</strong>
                  <span>{isCurrent ? "Local atual" : `Caminhar · ${hours} h`}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="feedback" role="status">{describeNullEvent(last, props)}</p>
      {!ended && (
        <button className="end-week" type="button" onClick={() => dispatch({ type: "EndWeek" })}>
          Encerrar semana
        </button>
      )}
    </main>
  );
}
