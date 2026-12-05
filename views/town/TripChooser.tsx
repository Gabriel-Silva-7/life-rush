import { useEffect, useRef } from "react";
import type { CSSProperties } from "react";
import type { TravelMode } from "../../rules";
import { goLabel, goText, modeNames, quoteSavings, sleepTravelRule } from "../../viewkit/travel";
import type { TripOption, TripOptions } from "../../viewkit/travel";
import { TransportIcon } from "./icons";

export interface TripChooserProps {
  readonly placeName: string;
  readonly trip: TripOptions;
  /** Modo marcado (só estado de tela; marcar nunca cobra nada). */
  readonly mode: TravelMode;
  readonly onMode: (mode: TravelMode) => void;
  /** Só o botão de confirmação chama isto, com o modo marcado. */
  readonly onConfirm: (option: TripOption) => void;
  readonly onCancel: () => void;
  /** Há um bônus de sono ativo: mostra a regra usada. */
  readonly sleepActive: boolean;
  /** Telefone: folha embaixo da tela. Desktop: balão ao lado do destino (`style`). */
  readonly sheet: boolean;
  readonly style?: CSSProperties;
}

/** Custo do modo para este destino, em texto curto (“2 h · $8”, “1 h · grátis”, “indisponível”). */
function costText(option: TripOption): string {
  const { quote } = option;
  if (quote.blocker === "no_service" || quote.blocker === "no_car") return "indisponível";
  const pay = quote.passUsed ? "Passe ativo, $0" : quote.ticketUsed ? "bilhete pré-pago" : quote.fare > 0 ? `$${quote.fare}` : "grátis";
  return `${quote.hours} h · ${pay}`;
}

/**
 * Escolha do modo para o destino selecionado: a pé, ônibus e carro com tempo total e tarifa (ou bilhete) à vista.
 * Só os modos que cabem e ajudam são acionáveis; os outros ficam inativos com o motivo em texto. Marcar um modo e
 * cancelar nunca cobram: só o botão de confirmação despacha o `Walk`.
 */
export function TripChooser({ placeName, trip, mode, onMode, onConfirm, onCancel, sleepActive, sheet, style }: TripChooserProps) {
  const go = useRef<HTMLButtonElement>(null);
  const chosen = trip.options.find((option) => option.mode === mode && option.actionable) ?? trip.options.find((option) => option.actionable);

  // Enter no destino e Enter aqui = ir a pé (o padrão); as outras opções ficam logo antes, nas setas ou no Shift+Tab.
  useEffect(() => {
    go.current?.focus();
  }, [placeName]);

  return (
    <section className="town-trip" data-sheet={sheet ? "true" : undefined} role="group" aria-label={`Como ir para ${placeName}`} style={style}>
      <header className="tt-head">
        <strong>Como ir para {placeName}?</strong>
        <button type="button" className="tt-cancel" onClick={onCancel}>Cancelar</button>
      </header>
      <fieldset className="tt-modes">
        <legend className="sr-only">Modo de viagem para {placeName}</legend>
        {trip.options.map((option) => {
          const note = option.actionable ? (option.perk ?? quoteSavings(option.quote).join(" · ")) : option.reason;
          return (
            <label
              key={option.mode}
              className="tt-mode"
              data-mode={option.mode}
              data-actionable={option.actionable ? "true" : "false"}
              data-selected={chosen?.mode === option.mode ? "true" : undefined}
            >
              <input
                type="radio"
                name="trip-mode"
                value={option.mode}
                checked={chosen?.mode === option.mode}
                disabled={!option.actionable}
                aria-describedby={`tt-note-${option.mode}`}
                onChange={() => onMode(option.mode)}
              />
              <TransportIcon kind={option.mode} size={26} />
              <span className="tt-text">
                <span className="tt-line">
                  <strong>{modeNames[option.mode]}</strong>
                  <span className="tt-cost">{costText(option)}</span>
                </span>
                <small id={`tt-note-${option.mode}`}>{note}</small>
              </span>
            </label>
          );
        })}
      </fieldset>
      {sleepActive && <p className="tt-rule">{sleepTravelRule()}</p>}
      {chosen && (
        <button
          ref={go}
          type="button"
          className="tt-go"
          data-paid={chosen.paid ? "true" : undefined}
          aria-label={goLabel(placeName, chosen)}
          onClick={() => onConfirm(chosen)}
        >
          {goText(chosen)}
        </button>
      )}
    </section>
  );
}
