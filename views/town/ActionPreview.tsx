import type { ActionPreview as ActionPreviewData, GameView, Offer } from "../../rules";
import { clockPreview, effectItems, extraItems, previewHoursText, previewMoneyText, requirementText, visibleBlocker, visibleRequirements } from "../../viewkit/actionPreview";
import type { LabelResolver } from "../../viewkit/describe";
import { WeekClock } from "./WeekClock";

export interface ActionPreviewProps {
  /** A prévia calculada pelas regras (`actionPreview`): a única fonte dos números e dos requisitos. */
  readonly preview: ActionPreviewData;
  readonly offer: Offer;
  readonly state: Pick<GameView, "player" | "hours">;
  /** Nome curto da ação (título da prévia). */
  readonly label: string;
  readonly id?: string;
  readonly labelOf?: LabelResolver;
}

/**
 * Prévia de uma ação (lugar, vaga, compra ou curso): o trecho dela na barra da semana (sem número de horas), dinheiro,
 * efeitos com seta e número, e os requisitos com ✅ ou ❌ e o texto do que falta. O tempo nunca vira requisito à vista:
 * o jogador descobre o limite tentando. Só lê: nunca muda o jogo.
 */
export function ActionPreview({ preview, offer, state, label, id, labelOf }: ActionPreviewProps) {
  const effects = effectItems(preview);
  const extras = extraItems(preview);
  const clock = clockPreview(preview, state.hours, label);
  const requirements = visibleRequirements(preview);
  const titleId = id ? `${id}-title` : undefined;
  return (
    <section className="ap" id={id} aria-labelledby={titleId} aria-label={titleId ? undefined : `Prévia: ${label}`} data-blocked={visibleBlocker(preview)?.reason}>
      <h5 className="ap-title" id={titleId}>Prévia: {label}</h5>
      <div className="ap-cost">
        <WeekClock left={state.hours} player={state.player} preview={clock} />
        <dl className="ap-numbers">
          <div className="ap-time">
            <dt>Tempo</dt>
            <dd>{previewHoursText(preview)}</dd>
          </div>
          <div className="ap-money" data-sign={preview.money.max > 0 ? "plus" : preview.money.min < 0 ? "minus" : "zero"}>
            <dt>Dinheiro</dt>
            <dd>{previewMoneyText(preview)}</dd>
          </div>
        </dl>
      </div>
      {(effects.length > 0 || extras.length > 0) && (
        <ul className="ap-effects" aria-label="Efeitos">
          {effects.map((item) => (
            <li key={item.attribute} className="ap-effect" data-direction={item.direction} data-tone={item.tone}>
              <span aria-hidden="true">{item.text}</span>
              <span className="sr-only">{item.spoken}</span>
            </li>
          ))}
          {extras.map((text) => (
            <li key={text} className="ap-effect" data-direction="none">{text}</li>
          ))}
        </ul>
      )}
      {requirements.length > 0 && (
        <ul className="ap-reqs" aria-label="Requisitos">
          {requirements.map((item, index) => (
            <li key={`${item.id}-${index}`} className="ap-req" data-ok={item.ok ? "true" : "false"} data-req={item.id}>
              <span className="ap-req-mark" aria-hidden="true">{item.ok ? "✅" : "❌"}</span>
              {item.ok && <span className="sr-only">Cumprido: </span>}
              <span>{requirementText(item, offer, state, labelOf)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
