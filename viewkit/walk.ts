// Animação de caminhada compartilhada. Quem dispara é o App (um único relógio); as vistas só
// leem o progresso e desenham. Como o progresso vem de `startedAt`, trocar de vista no meio da
// caminhada continua do ponto certo.
export interface WalkAnim {
  readonly id: number;
  readonly from: string;
  readonly to: string;
  readonly startedAt: number;
  readonly durationMs: number;
  readonly pausedAt?: number;
  /** Como se desloca (ausente = a pé). */
  readonly kind?: WalkKind;
  /** Movimento reduzido: o veículo e o elevador aparecem parados em vez de deslizar. */
  readonly reduced?: boolean;
}

export function walkProgress(walk: WalkAnim, now: number): number {
  return walk.durationMs <= 0 ? 1 : Math.min(1, Math.max(0, ((walk.pausedAt ?? now) - walk.startedAt) / walk.durationMs));
}

/** Como o boneco se desloca: a pé, de ônibus, de carro ou pelo elevador (lugares do mesmo prédio). */
export type WalkKind = "foot" | "bus" | "car" | "lift";

/** O tipo de deslocamento de uma viagem feita (evento `Walked`): as regras dizem o que foi, a cena só desenha. */
export function walkKindOf(walked: { readonly mode?: "foot" | "bus" | "car"; readonly sameBuilding?: boolean }): WalkKind {
  if (walked.sameBuilding) return "lift";
  return walked.mode === "bus" || walked.mode === "car" ? walked.mode : "foot";
}

/** Movimento reduzido pedido pelo sistema: o veículo e o elevador não deslizam, só aparecem. */
export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
