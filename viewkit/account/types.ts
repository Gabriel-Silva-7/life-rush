// Formatos da API de contas (servidor em server/). O cliente só os lê; nada aqui é regra de jogo.

export interface LevelInfo {
  readonly level: number;
  readonly into: number;
  readonly needed: number;
  readonly title: string;
}

export interface AccountSummary {
  readonly id: string;
  readonly displayName: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly hasPassword: boolean;
  readonly googleLinked: boolean;
  readonly xp: number;
  readonly level: LevelInfo;
  readonly achievements: readonly { readonly id: string; readonly earnedAt: string }[];
}

export interface AchievementInfo {
  readonly id: string;
  readonly name: string;
  readonly description: string;
}

export interface XpPublicConfig {
  readonly provisional: boolean;
  readonly achievementXp: number;
  readonly achievements: readonly AchievementInfo[];
}

export interface Providers {
  readonly google: boolean;
  readonly passwordReset: boolean;
  readonly emailVerification: boolean;
}

/** O que o cliente afirma ter acontecido (o servidor calcula o XP e aplica limites). */
export type ReportBody =
  | { readonly kind: "week"; readonly week: number; readonly meals: boolean; readonly leisure: boolean; readonly noBurnout: boolean; readonly noHospital: boolean; readonly achievements: readonly string[] }
  | { readonly kind: "end"; readonly place: number; readonly objectiveDone: boolean; readonly score: number; readonly achievements: readonly string[] }
  | { readonly kind: "achievements"; readonly achievements: readonly string[] };

export type ReportRequest = ReportBody & { readonly gameId: string; readonly seat: number };

export interface Award {
  readonly kind: "week" | "end" | "achievement";
  readonly xp: number;
  readonly ref?: string;
}

export interface ReportResponse {
  readonly duplicate: boolean;
  readonly awards: readonly Award[];
  readonly xp: number;
  readonly level: LevelInfo;
}

/**
 * Resultado de uma chamada. `offline`: a API não respondeu (fora do ar, sem rede): o jogo segue e tenta de novo depois.
 * `refused`: o servidor entendeu e recusou (não adianta repetir).
 */
export type ApiResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly kind: "offline" | "unauthenticated" | "limited" | "refused" | "error"; readonly status: number; readonly code: string; readonly message: string; readonly retryAfter?: number };
