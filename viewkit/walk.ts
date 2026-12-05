// Animação de caminhada compartilhada. Quem dispara é o App (um único relógio); as vistas só
// leem o progresso e desenham. Como o progresso vem de `startedAt`, trocar de vista no meio da
// caminhada continua do ponto certo.
export interface WalkAnim {
  readonly id: number;
  readonly from: string;
  readonly to: string;
  readonly startedAt: number;
  readonly durationMs: number;
}

export function walkProgress(walk: WalkAnim, now: number): number {
  return walk.durationMs <= 0 ? 1 : Math.min(1, Math.max(0, (now - walk.startedAt) / walk.durationMs));
}
