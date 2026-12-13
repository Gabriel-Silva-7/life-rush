import { useLayoutEffect, useRef, useState } from "react";
import type { GameView } from "../../rules";
import { targetLabel } from "../../viewkit/feedback";
import { walletItems, weekCounters } from "../../viewkit/hud";
import { prefersReducedMotion } from "../../viewkit/walk";
import type { HoursPreview } from "../../viewkit/hours";
import { weekHours } from "../../viewkit/hours";
import { weekLength, weekPhase } from "../../viewkit/time";
import { StatIcon } from "./icons";
import { HudIcon } from "./hud/HudIcon";
import { WeekClock, WeekClockNote } from "./WeekClock";

const stats = ["health", "education", "happiness", "stress"] as const;

export function StageCounter({ value, prefix = "", suffix = "" }: { value: number; prefix?: string; suffix?: string }) {
  const visual = useRef<HTMLSpanElement>(null);
  const current = useRef(value);
  const [shown, setShown] = useState(value);
  useLayoutEffect(() => {
    const from = current.current;
    if (from === value) return;
    if (prefersReducedMotion()) {
      current.current = value;
      setShown(value);
      return;
    }
    const start = performance.now();
    const pulse = visual.current?.animate?.(
      [{ backgroundColor: "transparent" }, { backgroundColor: "#ffda79", offset: 0.55 }, { backgroundColor: "transparent" }],
      { duration: 650, delay: 350 },
    );
    let frame: number;
    const count = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start - 350) / 650));
      current.current = Math.round(from + (value - from) * t);
      setShown(current.current);
      if (t < 1) frame = requestAnimationFrame(count);
    };
    frame = requestAnimationFrame(count);
    return () => {
      cancelAnimationFrame(frame);
      pulse?.cancel();
    };
  }, [value]);

  return <>
    <span className="sr-only">{prefix}{value}{suffix}</span>{" "}
    <span className="pm-count" ref={visual} aria-hidden="true">{prefix}{shown}{suffix}</span>
  </>;
}

export function PlaceHud({ state, preview, fridgeMax }: { state: GameView; preview: HoursPreview | null; fridgeMax?: number }) {
  const { player } = state;
  const { meals } = weekCounters(player);
  const phase = weekPhase(state.hours, weekHours, weekLength(player));
  return (
    <div className="pm-hud">
      <dl className="pm-wallet" aria-label="Seus recursos">
        {walletItems(player).map((item) => (
          <div key={item.key} className="pm-wallet-money" data-wallet={item.key}>
            <dt>{item.label}</dt><dd><StageCounter value={item.value} prefix="$" /></dd>
          </div>
        ))}
      </dl>
      <dl className="pm-vitals" aria-label="Seus indicadores">
        {stats.map((key) => (
          <div key={key} className="pm-vital" data-feedback-target={key} title={targetLabel(key)}>
            <dt><StatIcon kind={key} size={19} /><span className="sr-only">{targetLabel(key)}</span></dt>
            <dd><StageCounter value={player[key]} /></dd>
          </div>
        ))}
        <div className="pm-vital" data-feedback-target="meals" title="Refeições">
          <dt><HudIcon name="refeicao" size={18} /><span className="sr-only">Refeições</span></dt>
          <dd><StageCounter value={meals.count} suffix={`/${meals.required}`} /></dd>
        </div>
        {fridgeMax && <div className="pm-vital" data-feedback-target="fridge" title="Geladeira">
          <dt><StatIcon kind="fridge" size={19} /><span className="sr-only">Geladeira</span></dt>
          <dd><StageCounter value={player.fridge} suffix={`/${fridgeMax}`} /></dd>
        </div>}
      </dl>
      <div className="pm-clock">
        <span className="pm-week">Semana {state.week}</span>
        <WeekClock left={state.hours} player={player} preview={preview} />
        <p className="pm-hours-note" aria-hidden="true">
          {preview ? <WeekClockNote preview={preview} /> : <span className="pm-hours-idle">{phase}</span>}
        </p>
      </div>
    </div>
  );
}
