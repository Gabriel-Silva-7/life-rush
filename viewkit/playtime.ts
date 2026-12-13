import { chapterOf } from "../rules";

const storageKey = "vj26.playtime";
const maxRecords = 200;
const maxTurnSeconds = 30 * 60;

export function readPlaytime(): readonly number[] {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? "null");
    if (!Array.isArray(raw)) return [];
    return raw.filter((seconds): seconds is number =>
      typeof seconds === "number" && seconds > 0 && seconds <= maxTurnSeconds,
    ).slice(-maxRecords);
  } catch {
    return [];
  }
}

export function recordPlaytime(seconds: number): readonly number[] {
  const records = readPlaytime();
  if (!(seconds > 0 && seconds <= maxTurnSeconds)) return records;
  const next = [...records, seconds].slice(-maxRecords);
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(next));
    return next;
  } catch {
    return records;
  }
}

export function clearPlaytime(): readonly number[] {
  try {
    window.localStorage.removeItem(storageKey);
    return [];
  } catch {
    return readPlaytime();
  }
}

export function estimatePlaytime(weeks: number, humans: number, records: readonly number[]): string {
  if (records.length) {
    const average = records.reduce((sum, seconds) => sum + seconds, 0) / records.length;
    return `${Math.ceil(average * weeks * humans / 60)} min`;
  }
  const turns = chapterOf(weeks) * humans;
  return `${12 * turns} a ${18 * turns} min`;
}

/** Conta só o tempo visível de um turno, mesmo quando ele é interrompido. */
export function createPlaytimeClock(now = () => performance.now()) {
  let elapsed = 0;
  let since: number | null = null;
  return {
    visible(active: boolean) {
      if (active && since === null) since = now();
      if (!active && since !== null) {
        elapsed += now() - since;
        since = null;
      }
    },
    finish(at = now()) {
      const ms = elapsed + (since === null ? 0 : Math.max(0, at - since));
      elapsed = 0;
      since = null;
      return ms / 1_000;
    },
  };
}

export function playtimeFor(weeks: number, humans: number, records: readonly number[]): string {
  return `${estimatePlaytime(weeks, humans, records)} ${records.length ? "pela média deste aparelho" : "pela estimativa inicial"}`;
}
