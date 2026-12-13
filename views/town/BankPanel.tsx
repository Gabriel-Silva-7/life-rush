import { useState } from "react";
import { bankBlocker, bankHours, bankVisitHours, bankMax, bankOps, debtCap, weeklyInterestBps } from "../../rules";
import type { Action, BankOp, GameView } from "../../rules";
import { bankBlockerText } from "../../viewkit/describe";
import { bankOpText } from "../../viewkit/venues";
import { takesTime } from "../../viewkit/time";
import { townLabelOf } from "../../viewkit/town";
import { useHoursTarget } from "./preview";
import { FeedbackGlyphArt } from "../feedback/glyphs";

/** Valor digitado: vazio ou texto que não é número vira `NaN` (as regras recusam e explicam). */
const parseAmount = (text: string): number => (text.trim() === "" ? Number.NaN : Number(text));

function BankRow({ op, state, dispatch }: { op: BankOp; state: GameView; dispatch: (action: Action) => void }) {
  const [text, setText] = useState("");
  const { player } = state;
  const copy = bankOpText(op);
  const amount = parseAmount(text);
  // A primeira operação da visita gasta tempo. As seguintes, enquanto o jogador continua no banco, são grátis.
  const hours = bankHours(player);
  const cost = hours > 0 ? takesTime(hours) : "grátis nesta visita";
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  useHoursTarget(`bank:${op}`, hovered || focused ? { kind: "bank", op } : null);
  const max = bankMax(player, op);
  const empty = text.trim() === "";
  // Faltar tempo não bloqueia antes do toque: as regras recusam sem gastar nada ("Não dá mais tempo esta semana").
  const blocked = empty ? null : bankBlocker(player, op, amount);
  const reason = blocked === "insufficient_hours" ? null : blocked;
  const inputId = `pm-bank-${op}`;
  return (
    <li
      className="pm-offer is-bank"
      data-op={op}
      data-blocked={reason ?? undefined}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      <div className="pm-bank-heading">
        <span className="pm-action-icon" aria-hidden="true"><FeedbackGlyphArt glyph={op === "deposit" || op === "repay" ? "vaultIn" : "vaultOut"} /></span>
        <h4>{copy.label}</h4>
      </div>
      <div className="pm-offer-info">
        <div className="pm-bank-field">
          <label htmlFor={inputId}>Valor ($)</label>
          <input
            id={inputId}
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={text}
            placeholder={max > 0 ? String(max) : "0"}
            onChange={(event) => setText(event.target.value)}
          />
          <button type="button" className="pm-bank-max" aria-label={`${copy.label}: usar o valor máximo, $${max}`} onClick={() => setText(String(max))}>
            Máx.
          </button>
        </div>
        {reason && <p className="pm-reason sr-only" id={`${inputId}-reason`}>{bankBlockerText(reason, op, state, townLabelOf)}</p>}
      </div>
      {/* aria-disabled (e não disabled): o clique ainda chega às regras, que recusam sem mudar nada e explicam o motivo. */}
      <button
        type="button"
        className="pm-do"
        aria-disabled={empty || reason ? "true" : undefined}
        aria-describedby={reason ? `${inputId}-reason` : undefined}
        aria-label={`${copy.label}${empty ? "" : ` $${amount}`}, ${cost}`}
        onClick={() => {
          dispatch({ type: "Bank", op, amount });
          if (!empty && reason === null) setText("");
        }}
      >
        {copy.button}
      </button>
      <details className="pm-bank-details">
        <summary aria-label={`Prévia: ${copy.label}`}>i</summary>
        <p>{copy.blurb}</p>
        <ul className="pm-chips" aria-label="Custo e efeitos">
          <li className="pm-chip is-time">{cost}</li>
          {copy.chips.map((chip) => (
            <li key={chip} className="pm-chip">{chip}</li>
          ))}
          <li className="pm-chip">até ${max}</li>
        </ul>
        {reason && <p className="pm-reason">{bankBlockerText(reason, op, state, townLabelOf)}</p>}
      </details>
    </li>
  );
}

/** Operações do banco: valor livre, uma regra só (`Bank`). Mostra o limite e os juros da dívida a partir das regras. */
export function BankPanel({ state, dispatch }: { state: GameView; dispatch: (action: Action) => void }) {
  const rate = weeklyInterestBps / 100;
  return (
    <>
      <ul className="pm-offers pm-bank-list" aria-label="Operações do banco">
        {bankOps.map((op) => (
          <BankRow key={op} op={op} state={state} dispatch={dispatch} />
        ))}
      </ul>
      <details className="pm-place-details">
        <summary>Sobre as operações</summary>
      <p className="pm-gate" role="note" data-tone="info">
        A primeira operação de cada visita gasta tempo ({takesTime(bankVisitHours)}). As seguintes são grátis enquanto você estiver no banco. Quanto mais dinheiro na mão, maior a chance de assalto; o que está no banco fica a salvo. Dívida: limite de ${debtCap} no total e juros de {rate}% por semana, cobrados na virada. Com a dívida no limite, só dá para comprar comida e pagar a dívida.
      </p>
      </details>
    </>
  );
}
