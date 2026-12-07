import type { ReactNode } from "react";
import type { GameView } from "../../../rules";
import { pendingItems } from "../../../viewkit/hudCorners";
import type { PendingId } from "../../../viewkit/hudCorners";
import type { HoursPreview } from "../../../viewkit/hours";
import { WeekClock, WeekClockNote } from "../WeekClock";
import { HudIcon } from "./HudIcon";
import type { HudIconName } from "./HudIcon";

// Canto de baixo, à direita: as pílulas do que está pendente na semana (só o que falta; resolvido, some), o relógio das
// horas que restam com a semana, e o “Encerrar semana”. Passar o mouse ou focar uma pílula mostra o aviso
// “Antes de encerrar a semana” (só aviso: o jogo nunca bloqueia). No celular as pílulas viram um número no botão.

const PILL_ICON: Readonly<Record<PendingId, HudIconName>> = { meals: "refeicao", leisure: "lazer", rent: "moradia", fridge: "geladeira" };

export function HudDock({ state, preview, endWeek, nav }: { state: GameView; preview: HoursPreview | null; endWeek: ReactNode; nav?: ReactNode }) {
  const pending = pendingItems(state);
  return (
    <div className="town-end-dock hud-dock" data-pending={pending.length}>
      {pending.length > 0 && (
        <div className="hud-pending">
          <ul className="hud-pills" aria-label="Pendências da semana">
            {pending.map((item) => (
              <li key={item.id} className="hud-pill" data-pending-id={item.id} tabIndex={0} aria-describedby="hud-pending-tip">
                <HudIcon name={PILL_ICON[item.id]} size={16} />
                <span>{item.pill}</span>
              </li>
            ))}
          </ul>
          <div className="hud-tip hud-pending-tip" id="hud-pending-tip" role="tooltip">
            <strong>Antes de encerrar a semana</strong>
            <ul>
              {pending.map((item) => (
                <li key={item.id}>
                  <HudIcon name={PILL_ICON[item.id]} size={16} />
                  <span>{item.line}</span>
                  {item.cost && <span className="ts-points" data-tone="minus">{item.cost}</span>}
                </li>
              ))}
            </ul>
            <small>{state.hours > 0 ? `${state.hours} h ainda sobrando. ` : ""}Você pode encerrar mesmo assim.</small>
          </div>
        </div>
      )}
      <div className="hud-week-card">
        <div className="hud-clock">
          <div role="group" aria-label="Horas restantes"><WeekClock left={state.hours} preview={preview} /></div>
          {preview && <div className="wc-slot" aria-hidden="true"><WeekClockNote preview={preview} /></div>}
        </div>
        <p className="hud-week">
          <strong><span className="hud-long">Semana</span><span className="hud-short" aria-hidden="true">Sem.</span> {state.week}</strong>
          <small>de {state.weeks} · {state.hours} h sobrando</small>
        </p>
        {nav}
        {endWeek && (
          <div className="hud-end">
            {endWeek}
            {pending.length > 0 && <span className="hud-end-badge" aria-hidden="true">{pending.length}</span>}
          </div>
        )}
      </div>
    </div>
  );
}
