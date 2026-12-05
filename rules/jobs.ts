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
