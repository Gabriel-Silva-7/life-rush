import { clockModel } from "../../viewkit/clock";
import { weekSpoken, previewNoteText } from "../../viewkit/hours";
import type { HoursPreview } from "../../viewkit/hours";
import { weekLength, weekLow } from "../../viewkit/time";
import "./clock.css";

/**
 * Barra da semana, sem número (o tempo fica escondido do jogador). Enche conforme o tempo é gasto; nos últimos 20% muda de
 * cor. Depois de esgotamento ou internação a semana é menor: o começo da barra já vem bloqueado (listrado). A prévia de
 * uma ação ocupa o trecho seguinte (a caminhada listrada, a ação cheia) só até o fim da barra, sem dizer se cabe: o jogador
 * descobre o limite tentando. O texto alternativo fala da semana em palavras. Só lê: nunca muda o jogo.
 */
export function WeekClock({
  left,
  player,
  preview = null,
}: {
  left: number;
  player?: { readonly hospitalNext: boolean; readonly burnoutNext: boolean };
  preview?: HoursPreview | null;
}) {
  const length = player ? weekLength(player) : undefined;
  const model = clockModel(left, preview, undefined, length);
  return (
    <span className="week-clock" data-preview={preview?.kind} data-low={weekLow(model.left, model.total) ? "true" : undefined} data-short={length !== undefined && length < model.total ? "true" : undefined}>
      <span className="wc-bar" role="img" aria-label={weekSpoken(model.left, preview, player)}>
        {model.slices.map((slice) => (
          <span
            key={slice.kind}
            className="wc-slice"
            data-slice={slice.kind}
            data-hours={slice.to - slice.from}
            style={{ width: `${((slice.to - slice.from) / model.total) * 100}%` }}
          />
        ))}
      </span>
    </span>
  );
}

/** Etiqueta da prévia, ao lado da barra (só visual; o leitor de tela já tem o texto dela na barra). Sem número. */
export function WeekClockNote({ preview }: { preview: HoursPreview | null }) {
  if (!preview) return null;
  return (
    <span className="wc-note" aria-hidden="true">
      {previewNoteText(preview)}
    </span>
  );
}
