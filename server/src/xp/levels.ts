import type { XpConfig } from "./config.js";
import { xpConfig } from "./config.js";

/** XP necessário para passar do nível `n` para o `n+1`: base + passo × (n − 1). */
export function xpToNext(level: number, config: XpConfig = xpConfig): number {
  return config.level.base + config.level.step * (level - 1);
}

export interface LevelInfo {
  readonly level: number;
  /** XP já acumulado dentro do nível atual. */
  readonly into: number;
  /** XP total para passar deste nível ao próximo. */
  readonly needed: number;
  readonly title: string;
}

export function levelOf(totalXp: number, config: XpConfig = xpConfig): LevelInfo {
  let level = 1;
  let rest = Math.max(0, Math.floor(totalXp));
  while (rest >= xpToNext(level, config)) {
    rest -= xpToNext(level, config);
    level += 1;
  }
  return { level, into: rest, needed: xpToNext(level, config), title: titleFor(level, config) };
}

/** O título visual do nível: o maior `minLevel` já alcançado. Nada de vantagem no jogo. */
export function titleFor(level: number, config: XpConfig = xpConfig): string {
  let title = config.titles[0].name;
  for (const entry of config.titles) if (level >= entry.minLevel) title = entry.name;
  return title;
}
