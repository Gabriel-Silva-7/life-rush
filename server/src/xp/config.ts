import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Os números de XP e a lista de conquistas vivem em content/xp.json, na raiz do repositório (PROVISÓRIOS), junto do
// resto do conteúdo do jogo: o jogo lê os critérios das conquistas, o servidor lê o XP. Este módulo só os lê e tipa.
// Em dev e nos testes este módulo está em server/src/xp/ (três níveis até a raiz do repositório); no build ele vai
// dentro do pacote do esbuild, em dist/src/ (dois níveis até /app, onde a imagem põe content/xp.json).

export interface AchievementDef {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** `game`: pode chegar durante a partida. `end`: só junto do evento de fim de partida ou depois dele. */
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
  const here = dirname(fileURLToPath(import.meta.url));
  const root = here.endsWith(join("dist", "src")) ? join(here, "..", "..") : join(here, "..", "..", "..");
  return process.env.XP_CONFIG || join(root, "content", "xp.json");
}

export const xpConfig = JSON.parse(readFileSync(xpConfigPath(), "utf8")) as XpConfig;

export const achievementById = new Map(xpConfig.achievements.map((def) => [def.id, def]));
