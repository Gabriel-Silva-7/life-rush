import jobsData from "../content/jobs.json";
import type { JobState } from "./types";

export interface Job {
  readonly id: string;
  readonly label: string;
  readonly placeId: string;
  /** Salário por hora (inteiro). */
  readonly wage: number;
  readonly minEducation: number;
  readonly shiftStress: number;
  /** Nível do cargo (1 a 3): conta na pontuação de Carreira. */
  readonly level: number;
}

export const jobs: readonly Job[] = jobsData.jobs;
export const jobsVersion = jobsData.version;
export const shiftHours = jobsData.shift.hours;
export const shiftXp = jobsData.shift.xp;
export const promotion = jobsData.promotion;

export function jobById(id: string): Job | undefined {
  return jobs.find((job) => job.id === id);
}

/** Salário/h atual: base, ou base × 125 / 100 com divisão inteira depois da promoção. */
export function wageOf(job: JobState): number {
  const base = jobById(job.jobId)?.wage ?? 0;
  return job.promoted ? Math.floor((base * promotion.wageNumerator) / promotion.wageDenominator) : base;
}

/**
 * O emprego que o jogador perde ao fazer esta oferta, ou `null` se nada se perde. Só candidatar-se a outra vaga
 * (`kind: "apply"` com `job` diferente do atual) larga o emprego de hoje: o motor então zera o xp e a promoção.
 * Candidatar-se à própria vaga é recusado (`already_employed`) e não perde nada.
 */
export function jobLostBy(current: JobState | null, offer: { readonly kind?: string; readonly job?: string }): JobState | null {
  if (!current || offer.kind !== "apply" || !offer.job || offer.job === current.jobId) return null;
  return current;
}

/** Quantos turnos levam à promoção (xp da promoção dividido pelo xp de cada turno, arredondado para cima). */
export const shiftsToPromotion = Math.ceil(promotion.xp / shiftXp);

/** Pagamento de um turno de `hours` horas. */
export function shiftPay(job: JobState, hours: number): number {
  return wageOf(job) * hours;
}

/** XP depois de um turno e se a promoção (uma vez, xp ≥ 6) aconteceu nele. */
export function afterShift(job: JobState): { readonly job: JobState; readonly promotedNow: boolean } {
  const xp = job.xp + shiftXp;
  const promotedNow = !job.promoted && xp >= promotion.xp;
  return { job: { jobId: job.jobId, xp, promoted: job.promoted || promotedNow }, promotedNow };
}
