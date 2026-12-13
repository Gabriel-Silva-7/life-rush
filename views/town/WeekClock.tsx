import { useId } from "react";
import { clockModel, slicePath } from "../../viewkit/clock";
import { weekSpoken, previewNoteText } from "../../viewkit/hours";
import type { HoursPreview } from "../../viewkit/hours";
import { weekLength, weekLow } from "../../viewkit/time";
import "./clock.css";

/** Mostrador da semana, com fatias para o tempo gasto, restante, bloqueado e em prévia. */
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
  const id = useId();
  const elapsed = (1 - model.left / model.total) * 360;
  return (
    <span className="week-clock" data-preview={preview?.kind} data-low={weekLow(model.left, model.total) ? "true" : undefined} data-short={length !== undefined && length < model.total ? "true" : undefined}>
      <svg viewBox="0 0 100 100" role="img" aria-label={weekSpoken(model.left, preview, player)} focusable="false">
        <defs>
          <pattern id={id + "-blocked"} width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="12" height="12" fill="#8a7a66" />
            <path d="M0 0V12" stroke="#5f5040" strokeWidth="8" />
          </pattern>
          <pattern id={id + "-walk"} width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="12" height="12" fill="#f6c84c" />
            <path d="M0 0V12" stroke="#c98a1c" strokeWidth="8" />
          </pattern>
        </defs>
        <circle className="wc-rim" cx="50" cy="50" r="47" />
        {model.slices.map((slice) => (
          <path
            key={slice.kind}
            className="wc-slice"
            data-slice={slice.kind}
            data-hours={slice.to - slice.from}
            d={slicePath(slice.from, slice.to, model.total, 41)}
            fill={slice.kind === "walk" || slice.kind === "blocked" ? "url(#" + id + "-" + slice.kind + ")" : undefined}
          />
        ))}
        <path className="wc-marks" d="M50 12v6M88 50h-6M50 88v-6M12 50h6" />
        <path className="wc-hand" d="M50 56V24" transform={"rotate(" + elapsed + " 50 50)"} />
        <circle className="wc-pin" cx="50" cy="50" r="4" />
      </svg>
    </span>
  );
}

/** Etiqueta da prévia, ao lado do relógio (só visual; o leitor de tela já tem o texto no mostrador). Sem número. */
export function WeekClockNote({ preview }: { preview: HoursPreview | null }) {
  if (!preview) return null;
  return (
    <span className="wc-note" aria-hidden="true">
      {previewNoteText(preview)}
    </span>
  );
}
