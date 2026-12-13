import { useEffect, useState } from "react";
import online from "../../content/online.json";

const SECOND = 1000;
const WARNING_MS = 30 * SECOND;

export function TurnClockHud({ remainingMs, running, receivedAt, onWarning }: {
  remainingMs: number;
  running: boolean;
  receivedAt: number;
  onWarning: () => void;
}) {
  const [now, setNow] = useState(() => performance.now());
  const remaining = running ? Math.max(0, remainingMs - Math.max(0, now - receivedAt)) : remainingMs;
  const seconds = Math.ceil(remaining / SECOND);
  const warning = running && remaining > 0 && remaining <= WARNING_MS;

  useEffect(() => {
    if (!running || remainingMs === 0) return;
    let timer: number | undefined;
    function update() {
      const current = performance.now();
      const left = remainingMs - (current - receivedAt);
      setNow(current);
      if (left > 0) timer = window.setTimeout(update, left % SECOND || SECOND);
    }
    update();
    return () => window.clearTimeout(timer);
  }, [remainingMs, running, receivedAt]);

  useEffect(() => {
    if (warning) onWarning();
  }, [warning, onWarning]);

  return (
    <div className="ol-turn-clock" role="timer" aria-label={online.clockText.remaining} data-warning={warning}>
      <span>{online.clockText.remaining}</span>
      <strong>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</strong>
    </div>
  );
}
