import { useState } from "react";

const speedKey = "life-rush.replay-speed";
const skipKey = "life-rush.skip-bot-replays";
const memory = new Map<string, string>();

function read(key: string) {
  if (memory.has(key)) return memory.get(key);
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
    memory.delete(key);
  } catch {
    memory.set(key, value);
  }
}

export function useReplaySpeed(speeds: readonly number[]) {
  const [chosen, setChosen] = useState(() => Number(read(speedKey)));
  const speed = speeds.includes(chosen) ? chosen : speeds[0] ?? 1;
  function choose(value: number) {
    setChosen(value);
    write(speedKey, String(value));
  }
  return [speed, choose] as const;
}

export function useSkipBotReplays() {
  const [skip, setSkip] = useState(() => read(skipKey) === "true");
  function choose(value: boolean) {
    setSkip(value);
    write(skipKey, String(value));
  }
  return [skip, choose] as const;
}
