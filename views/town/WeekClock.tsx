import { useId } from "react";
import { clockModel, slicePath } from "../../viewkit/clock";
import { clockSpoken, costBreakdown } from "../../viewkit/hours";
import type { HoursPreview } from "../../viewkit/hours";
import "./clock.css";

const TICKS = Array.from({ length: 6 }, (_, index) => (index * 360) / 6);

/**
 * Relógio em pizza das horas da semana. As horas já gastas ficam apagadas, as que restam em verde; a prévia (a caminhada
 * em listras, a ação em cheio) ocupa as próximas horas. Se não cabe, a fatia vai até o fim e o relógio fica marcado
 * como “não cabe”. O texto alternativo diz as horas que restam e a prévia. Só lê: nunca muda o jogo.
 */
export function WeekClock({ left, preview = null, showNumber = true }: { left: number; preview?: HoursPreview | null; showNumber?: boolean }) {
  const hatch = useId();
  const model = clockModel(left, preview);
  const fit = preview ? (preview.fits ? "ok" : "short") : undefined;
  return (
    <span className="week-clock" data-preview={preview?.kind} data-fit={fit}>
      <svg viewBox="0 0 100 100" role="img" aria-label={clockSpoken(model.left, preview)}>
        <defs>
          <pattern id={hatch} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="7" height="7" className="wc-hatch-bg" />
            <rect width="3" height="7" className="wc-hatch-bar" />
          </pattern>
        </defs>
        <circle className="wc-face" cx="50" cy="50" r="46" />
        {model.slices.map((slice) => (
          <path
            key={slice.kind}
            className="wc-slice"
            data-slice={slice.kind}
            data-hours={slice.to - slice.from}
            d={slicePath(slice.from, slice.to, model.total)}
            fill={slice.kind === "walk" ? `url(#${hatch})` : undefined}
          />
        ))}
        {TICKS.map((angle) => (
          <line key={angle} className="wc-tick" x1="50" y1="6" x2="50" y2="15" transform={`rotate(${angle} 50 50)`} />
        ))}
        <circle className="wc-rim" cx="50" cy="50" r="46" />
      </svg>
      {showNumber && <span className="wc-num" aria-hidden="true">{`${model.left} h`}</span>}
    </span>
  );
}

/** Texto curto da prévia (só visual; o leitor de tela já tem o dele no relógio): “−3 h · 1 h de caminhada + 2 h” ou “faltam 2 h”. */
export function previewNote(preview: HoursPreview): string {
  if (preview.kind === "bank" && preview.total === 0) return "grátis nesta visita";
  const split = preview.walk > 0 && preview.action > 0 ? ` · ${costBreakdown(preview)}` : "";
  return preview.fits ? `−${preview.total} h${split}` : `faltam ${preview.missing} h · custa ${preview.total} h`;
}

/** Etiqueta da prévia, ao lado do relógio. Fora do número do relógio, para este continuar sendo só as horas que restam. */
export function WeekClockNote({ preview }: { preview: HoursPreview | null }) {
  if (!preview) return null;
  return (
    <span className="wc-note" data-fit={preview.fits ? "ok" : "short"} aria-hidden="true">
      {previewNote(preview)}
    </span>
  );
}
