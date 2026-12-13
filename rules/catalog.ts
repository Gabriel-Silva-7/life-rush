import { chapterCost } from "./duration";
import { rentOf } from "./rent";
import balance from "../content/balance.json";
import catalog from "../content/catalog.json";
import petsData from "../content/pets.json";
import { jobs, shiftHours, shiftsToPromotion } from "./jobs";
import { newsPriceDelta } from "./news";
import type { NewsId } from "./news";
import type { Attribute, EquipmentId, Housing, HousingTier, PetId, PlayerState, SleepLevel, VehicleId } from "./types";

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
  /** Marcas que as manchetes do jornal usam para escolher ações (`outdoor`, `culture`, `shop`). */
  readonly tags?: readonly string[];
  /** Compra de um pet (balcão do Shopping). Um pet por vez; só até a semana-limite. */
  readonly pet?: PetId;
  /** Cuidado semanal do pet. O preço é a ração do pet de quem cuida (use `offerCost`); o `price` fica em 0. */
  readonly petCare?: boolean;
  /**
   * Pagar o aluguel da moradia: o preço é o aluguel do patamar de quem paga (use `offerPrice` com o jogador); só vale na
   * semana do vencimento e uma vez por vencimento.
   */
  readonly rent?: boolean;
  /** Dinheiro que a ação paga na mão (bico). */
  readonly pay?: number;
  /** Quantas vezes por semana a ação vale (bico). */
  readonly perWeek?: number;
  /** Renegociar a dívida (limites em `balance.bank.renegotiation`). */
  readonly renegotiate?: boolean;
  /** Descanso grátis de quem não tem onde dormir (a praça): conta como ação obrigatória. */
  readonly freeRest?: boolean;
}

const base = catalog.offers as readonly Offer[];

/** Empregos viram ofertas: candidatura na Agência e turno no local de trabalho (estresse do turno em `effects`). */
const jobOffers: readonly Offer[] = jobs.flatMap((job): Offer[] => [
  {
    placeId: "agencia",
    actionId: "apply_job",
    label: `Candidatar-se: ${job.label}`,
    blurb: `Vaga de ${job.label}: $${job.wage * shiftHours} por turno. Candidatar-se é rápido e não custa nada.`,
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
    blurb: `Um turno como ${job.label}: $${job.wage * shiftHours}. Promoção depois de ${shiftsToPromotion} turnos.`,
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

/** Pets viram ofertas: uma compra por pet no balcão do Shopping e o cuidado em cada casa possível (content/pets.json). */
const petOffers: readonly Offer[] = [
  ...petsData.pets.map((pet): Offer => ({
    placeId: petsData.buy.placeId,
    actionId: `buy_pet_${pet.id}`,
    label: pet.label,
    blurb: pet.blurb,
    hours: petsData.buy.hours,
    price: pet.price,
    effects: {},
    fridge: 0,
    meals: 0,
    leisure: 0,
    source: "provisional",
    extension: true,
    pet: pet.id as PetId,
  })),
  ...[...petsData.care.places, ...petsData.care.homelessPlaces].map((placeId): Offer => ({
    placeId,
    actionId: "care_pet",
    label: petsData.care.label,
    blurb: "Ração, água fresca, carinho e um passeio. Mantém o humor do pet lá em cima.",
    hours: petsData.care.hours,
    price: 0,
    effects: {},
    fridge: 0,
    meals: 0,
    leisure: 0,
    source: "provisional",
    extension: true,
    petCare: true,
  })),
];

export const offers: readonly Offer[] = [...base, ...jobOffers, ...petOffers];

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

/** Comida: refeição pronta (`meals`) ou cesta para a geladeira (`fridge` positivo). Única compra livre com a dívida no teto. */
export function isFood(offer: Pick<Offer, "meals" | "fridge">): boolean {
  return offer.meals > 0 || offer.fridge > 0;
}

/**
 * Preço da oferta: a do bilhete é a tarifa única do ônibus (sem segunda tabela); a do aluguel é o aluguel da moradia de
 * quem paga (sem jogador, o da moradia inicial); as outras vêm do catálogo, com o que a manchete da semana (`news`) soma
 * ou tira (o preço nunca fica abaixo de $0). A manchete não mexe no bilhete nem no aluguel.
 */
export function offerPrice(offer: Offer, payer?: { readonly housing: Pick<Housing, "tier"> }, news: NewsId | null = null, week = 1): number {
  if (offer.ticket) return balance.transport.bus.fare;
  if (offer.rent) return rentOf(payer?.housing.tier ?? (balance.start.tier as HousingTier), week);
  const base = isFood(offer) ? chapterCost(offer.price, week) : offer.price;
  return Math.max(0, base + newsPriceDelta(news, offer));
}

/**
 * Preço da oferta para este jogador: o cuidado do pet custa a ração do pet dele; o aluguel, o do patamar dele; o resto é
 * `offerPrice` (com a manchete da semana, `news`).
 */
export function offerCost(actor: Pick<PlayerState, "pet" | "housing">, offer: Offer, news: NewsId | null = null, week = 1): number {
  if (offer.petCare) return petsData.pets.find((pet) => pet.id === actor.pet.id)?.food ?? 0;
  return offerPrice(offer, actor, news, week);
}
