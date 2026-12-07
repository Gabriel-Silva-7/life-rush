import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Os números de XP e a lista de conquistas vivem em content/xp.json, na raiz do repositório (PROVISÓRIOS), junto do
// resto do conteúdo do jogo: o jogo lê os critérios das conquistas, o servidor lê o XP. Este módulo só os lê e tipa.
// O caminho relativo é o mesmo em src/xp/ (dev e testes: server/src/xp → raiz) e em dist/src/xp/ (imagem: /app).

export interface AchievementDef {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** `game`: pode chegar durante a partida. `end`: só junto do evento de fim de partida. */
  readonly when: "game" | "end";
}

export interface XpConfig {
  readonly week: { readonly base: number; readonly perItem: number; readonly max: number; readonly mealsRequired: number; readonly items: readonly string[] };
  readonly end: {
    readonly finish: number;
    readonly objective: number;
    readonly place: Readonly<Record<string, number>>;
    /** XP pela pontuação final por categorias: `xp` a cada `per` pontos, até `max`. */
    readonly score: { readonly per: number; readonly xp: number; readonly max: number };
    readonly minWeeksCredited: number;
  };
  readonly achievementXp: number;
  readonly level: { readonly base: number; readonly step: number };
  readonly titles: readonly { readonly minLevel: number; readonly name: string }[];
  /** `maxScore`: total possível da pontuação por categorias (o relatório de fim não passa disso). */
  readonly limits: { readonly maxWeeksPerGame: number; readonly maxEventsPerMinute: number; readonly maxScore: number };
  readonly achievements: readonly AchievementDef[];
  readonly pendingAchievements: readonly { readonly id: string; readonly name: string; readonly description: string; readonly blockedBy: string }[];
}

/** `XP_CONFIG` troca o arquivo (testes, ajuste local); o padrão é content/xp.json. */
export function xpConfigPath(): string {
  return process.env.XP_CONFIG || join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "content", "xp.json");
}

export const xpConfig = JSON.parse(readFileSync(xpConfigPath(), "utf8")) as XpConfig;

export const achievementById = new Map(xpConfig.achievements.map((def) => [def.id, def]));
