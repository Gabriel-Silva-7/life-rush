// Empregos na interface: a linha da vaga, a confirmação de contratação e o aviso de troca de emprego (os requisitos da
// vaga vêm da prévia da ação). TS puro, testado. Nenhuma regra nova: números e nomes vêm de `content/jobs.json`, do mapa e dos
// dados dos lugares; o que se perde ao trocar de emprego vem de `jobLostBy` (rules/jobs.ts).
import { jobById, jobLostBy, shiftHours } from "../rules";
import type { Job, JobState, Offer } from "../rules";
import { venueById } from "./venues";
import type { LabelResolver } from "./describe";
import { placeLabel } from "./describe";

/** Linha da vaga: “Atendente · Lanchonete · $36 por turno” (o lugar vem dos dados dos lugares; o tempo não aparece). */
export function jobListing(job: Job, labelOf?: LabelResolver): string {
  return [job.label, placeLabel(job.placeId, labelOf), `$${job.wage * shiftHours} por turno`].join(" · ");
}

/** “na Lanchonete”, “no Mercado”: o artigo vem dos dados do lugar; sem ele, “em”. */
export function inPlace(placeId: string, labelOf?: LabelResolver): string {
  const name = placeLabel(placeId, labelOf);
  const article = venueById[placeId]?.article;
  return article === "a" ? `na ${name}` : article === "o" ? `no ${name}` : `em ${name}`;
}

/** Frase da contratação: “Contratado como Atendente! Trabalhe na Lanchonete.” */
export function hiredText(job: Job, labelOf?: LabelResolver): { readonly lead: string; readonly where: string } {
  return { lead: `Contratado como ${job.label}!`, where: `Trabalhe ${inPlace(job.placeId, labelOf)}.` };
}

export interface JobSwitch {
  readonly from: JobState;
  readonly fromLabel: string;
  /** Aviso para confirmar antes de candidatar-se. */
  readonly warning: string;
}

/**
 * Candidatar-se a esta oferta larga o emprego de hoje? Devolve o aviso para confirmar, ou `null` se nada se perde
 * (primeiro emprego, mesma vaga, ou oferta que não é candidatura).
 */
export function jobSwitch(current: JobState | null, offer: Pick<Offer, "kind" | "job">): JobSwitch | null {
  const lost = jobLostBy(current, offer);
  if (!lost) return null;
  const fromLabel = jobById(lost.jobId)?.label ?? lost.jobId;
  const extra = lost.promoted ? " O aumento da promoção também se perde." : "";
  return {
    from: lost,
    fromLabel,
    warning: `Você vai largar o emprego de ${fromLabel} e perder o progresso para a promoção.${extra} Continuar?`,
  };
}
