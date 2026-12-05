import balance from "../content/balance.json";
import catalog from "../content/catalog.json";
import { jobs, shiftHours } from "./jobs";
import type { Attribute, EquipmentId, HousingTier, SleepLevel, VehicleId } from "./types";

export type { Attribute, Equipment, EquipmentId, SleepLevel, VehicleId } from "./types";
export type OfferSource = "spec" | "gdd" | "provisional";
/** `action` = linha do catálogo; `apply` = candidatura na Agência; `work` = turno de trabalho. */
export type OfferKind = "action" | "apply" | "work";

export const equipmentIds: readonly EquipmentId[] = ["fridge", "bed", "luxuryBed"];

export interface SleepSaving {
  /** Quantas ações ou caminhadas de custo > 1 h recebem o desconto depois de dormir. */
  readonly charges: number;
  /** Horas a menos por ação (o custo nunca cai abaixo de 1 h). */
  readonly hours: number;
  /** A animação de caminhada fica mais rápida quando o desconto é aplicado. */
  readonly fastWalk: boolean;
}

export interface SleepLevelData {
  readonly label: string;
  readonly effects: Readonly<Partial<Record<Attribute, number>>>;
  readonly saving?: SleepSaving;
}

export const sleepLevels = catalog.sleep.levels as Readonly<Record<SleepLevel, SleepLevelData>>;

/** Uma ação disponível num lugar (linha de content/catalog.json ou emprego derivado de content/jobs.json). */
export interface Offer {
  readonly placeId: string;
  readonly actionId: string;
  /** Texto de interface; as regras o ignoram. */
  readonly label: string;
  readonly blurb: string;
  readonly hours: number;
  readonly price: number;
  readonly effects: Readonly<Partial<Record<Attribute, number>>>;
  /** Positivo enche a geladeira (compra), negativo consome estoque (cozinhar). */
  readonly fridge: number;
  /** Refeições registradas em mealsThisWeek. */
  readonly meals: number;
  /** Soma em leisureThisWeek. */
  readonly leisure: number;
  readonly source: OfferSource;
  /** actionId fora da lista do contrato (extensão provisória). */
  readonly extension?: boolean;
  readonly kind?: OfferKind;
  /** Emprego: alvo da candidatura (`apply_job{jobId}`) ou exigido pelo turno (`work_shift`). */
  readonly job?: string;
  /** Compra única de um bem do jogador. Repetir é recusado (`already_owned`). */
  readonly unlock?: EquipmentId;
  /** Mudança de moradia (não é compra de bem). Já morar lá é `already_owned`. */
  readonly moves?: HousingTier;
  /** Compra única de um veículo (Revenda). Já ter é `already_owned`. */
  readonly vehicle?: VehicleId;
  /**
   * Bilhete de ônibus para a próxima viagem (Terminal). No máximo um pendente (`already_owned`). O preço é sempre a
   * tarifa de `balance.transport.bus.fare` (use `offerPrice`); o `price` do JSON é ignorado.
   */
  readonly ticket?: boolean;
  /**
   * Passe de ônibus (Terminal): `balance.transport.passWeeks` semanas, contadas nas viradas, tarifa $0 no ônibus.
   * Com passe ativo comprar é `pass_active`, exceto na última semana (renovar reinicia sem somar).
   */
  readonly pass?: boolean;
  /** Só quem mora neste lugar usa a ação (`not_resident`). */
  readonly resident?: boolean;
  /** A interface só lista a ação quando o jogador tem o bem (as regras recusam do mesmo jeito). */
  readonly shownWith?: EquipmentId;
  /** Descanso: efeitos e bônus de tempo vêm do nível do sono. */
  readonly sleeps?: boolean;
}

const base = catalog.offers as readonly Offer[];

/** Empregos viram ofertas: candidatura na Agência e turno no local de trabalho (estresse do turno em `effects`). */
const jobOffers: readonly Offer[] = jobs.flatMap((job): Offer[] => [
  {
    placeId: "agencia",
    actionId: "apply_job",
    label: `Candidatar-se: ${job.label}`,
    blurb: `Vaga de ${job.label}: $${job.wage}/h em turnos de ${shiftHours} h. Exige Educação ${job.minEducation}.`,
    hours: 1,
    price: 0,
    effects: {},
    fridge: 0,
    meals: 0,
    leisure: 0,
    source: "provisional",
    kind: "apply",
    job: job.id,
  },
  {
    placeId: job.placeId,
    actionId: "work_shift",
    label: `Turno de ${job.label}`,
    blurb: `Um turno de ${shiftHours} h como ${job.label}, a $${job.wage}/h. Promoção depois de 6 turnos.`,
    hours: shiftHours,
    price: 0,
    effects: { stress: job.shiftStress },
    fridge: 0,
    meals: 0,
    leisure: 0,
    source: "provisional",
    kind: "work",
    job: job.id,
  },
]);

export const offers: readonly Offer[] = [...base, ...jobOffers];

export function offersAt(placeId: string): readonly Offer[] {
  return offers.filter((offer) => offer.placeId === placeId);
}

/** `jobId` (de `params`) só desempata `apply_job`, que existe uma vez por emprego. */
export function findOffer(placeId: string, actionId: string, jobId?: string): Offer | undefined {
  return offers.find(
    (offer) =>
      offer.placeId === placeId &&
      offer.actionId === actionId &&
      (offer.kind !== "apply" || offer.job === jobId),
  );
}

/** Preço da oferta: a do bilhete é a tarifa única do ônibus (sem segunda tabela); as outras vêm do catálogo. */
export function offerPrice(offer: Offer): number {
  return offer.ticket ? balance.transport.bus.fare : offer.price;
}
