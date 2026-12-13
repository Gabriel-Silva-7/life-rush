import { chapterCost } from "./duration";
import balance from "../content/balance.json";
import { clampDebt } from "./core";
import type { Housing, HousingTier, PlayerState, RentOutcome } from "./types";

// Aluguel (TS puro): valor por moradia, semana do vencimento, pagamento em casa e cobrança da virada (banco, depois mão;
// o que faltar vira dívida com multa, sem passar do teto), aviso de despejo, despejo e volta para casa ao quitar. Todos
// os números vêm de `content/balance.json › rent`.

const config = balance.rent;
const eviction = config.eviction;

/** Semanas de graça entre o aviso de despejo e o despejo. */
export const evictionGraceWeeks = eviction.graceWeeks;
/** Saúde que o sem-teto perde a cada virada. */
export const homelessHealthLoss = eviction.homelessHealth;

/** Semanas entre um aluguel e o próximo. */
export const rentEveryWeeks = config.everyWeeks;

/** Aluguel de uma moradia. */
export function rentOf(tier: HousingTier, week = 1): number {
  return chapterCost(config.byTier[tier], week);
}

/** Nome da moradia (texto de interface). */
export function housingLabel(tier: HousingTier): string {
  return config.labels[tier];
}

/** O aluguel vence no fim desta semana (sem-teto não tem aluguel). */
export function rentDueThisWeek(housing: Pick<Housing, "rentDueIn"> & Partial<Pick<Housing, "homeless">>): boolean {
  return housing.rentDueIn <= 1 && !housing.homeless;
}

/** Ainda dá para pagar o aluguel em casa: é a semana do vencimento e ele não foi pago. */
export function rentPayable(housing: Pick<Housing, "rentDueIn" | "rentPaid"> & Partial<Pick<Housing, "homeless">>): boolean {
  return rentDueThisWeek(housing) && !housing.rentPaid;
}

/** Multa do atraso: uma fração do aluguel, arredondada para cima, entre o piso e o teto. */
export function rentFine(rent: number): number {
  const { fineBps, fineMin, fineMax } = config.late;
  if (rent <= 0) return 0;
  return Math.min(fineMax, Math.max(fineMin, Math.ceil((rent * fineBps) / 10_000)));
}

/** Moradia nova (começo da partida): o primeiro aluguel vence no fim da semana `everyWeeks`. */
export function newHousing(tier: HousingTier): Housing {
  return {
    tier, rentDueIn: rentEveryWeeks, rentPaid: false, rentLast: null, rentNotice: false,
    rentArrears: 0, evictionNotice: 0, evicted: false, homeless: false, evictionCard: false,
  };
}

/** Abertura da semana: a carta do aluguel abre na semana do vencimento e some nas outras. */
export function openRentNotice(housing: Housing): Housing {
  const notice = rentDueThisWeek(housing);
  return notice === housing.rentNotice ? housing : { ...housing, rentNotice: notice };
}

/** Selo do aluguel: o último vencimento (pago ou atrasado), ou o desta semana (pago em casa, ou ainda por pagar). */
export type RentStatus = RentOutcome | "due" | null;

export function rentStatus(housing: Pick<Housing, "rentDueIn" | "rentPaid" | "rentLast"> & Partial<Pick<Housing, "homeless">>): RentStatus {
  if (rentDueThisWeek(housing)) return housing.rentPaid ? "paid" : "due";
  return housing.rentLast;
}

/** O que a virada fez com o aluguel. */
export interface RentSettlement {
  /** Saiu do banco e da mão. */
  readonly paid: number;
  readonly late: boolean;
  readonly fine: number;
  /** Quanto a dívida cresceu (falta mais multa, já sem o que passaria do teto). */
  readonly toDebt: number;
}

const noRent: RentSettlement = { paid: 0, late: false, fine: 0, toDebt: 0 };

/**
 * Passo do aluguel na virada. Fora da semana do vencimento só conta uma semana a menos. No vencimento: se já foi pago em
 * casa, nada é cobrado; senão sai do banco, depois da mão, sem multa; o que os dois não cobrirem vira dívida, somado à
 * multa, sem passar do teto. O relógio volta a `everyWeeks` e o resultado fica em `rentLast`. Vencimento sem multa (pago em
 * casa ou cobrado do banco e da mão) soma 1 em `rentOnTime`.
 */
export function settleRent<P extends PlayerState>(player: P, week = 1): { readonly player: P; readonly rent: RentSettlement } {
  const housing = player.housing;
  if (housing.rentDueIn > 1) {
    return { player: { ...player, housing: { ...housing, rentDueIn: housing.rentDueIn - 1 } }, rent: noRent };
  }
  // Sem-teto não tem aluguel: o relógio volta e o último vencimento continua como estava.
  if (housing.homeless) return { player: { ...player, housing: { ...housing, rentDueIn: rentEveryWeeks, rentPaid: false, rentNotice: false } }, rent: noRent };
  const next = (rentLast: RentOutcome): Housing => ({ ...housing, rentDueIn: rentEveryWeeks, rentPaid: false, rentLast, rentNotice: false });
  if (housing.rentPaid) return { player: { ...player, housing: next("paid"), rentOnTime: player.rentOnTime + 1 }, rent: noRent };

  const owed = rentOf(housing.tier, week);
  const fromBank = Math.min(player.bank, owed);
  const fromCash = Math.min(player.cash, owed - fromBank);
  const missing = owed - fromBank - fromCash;
  const fine = missing > 0 ? rentFine(owed) : 0;
  const debt = clampDebt(player.debt + missing + fine);
  const late = missing > 0;
  const toDebt = debt - player.debt;
  let after = next(late ? "late" : "paid");
  if (late) {
    // O atraso entra no aluguel em aberto e abre o aviso de despejo (quem já foi despejado continua despejado até quitar).
    const notice = !after.evicted && after.evictionNotice === 0;
    after = {
      ...after,
      rentArrears: Math.min(debt, after.rentArrears + toDebt),
      ...(notice ? { evictionNotice: evictionGraceWeeks, evictionCard: true } : {}),
    };
  }
  return {
    player: { ...player, bank: player.bank - fromBank, cash: player.cash - fromCash, debt, housing: after, rentOnTime: player.rentOnTime + (late ? 0 : 1) },
    rent: { paid: fromBank + fromCash, late, fine, toDebt },
  };
}

/** Moradia de volta ao normal: sem aluguel em aberto, sem aviso, sem despejo (o sem-teto volta para o Quarto). */
function settled(housing: Housing): Housing {
  return { ...housing, rentArrears: 0, evictionNotice: 0, evicted: false, homeless: false, evictionCard: false };
}

/**
 * Pagamento de dívida: abate primeiro o aluguel em aberto. Quitado, o aviso de despejo cai e, se já houve despejo, o
 * sem-teto volta para o Quarto e os itens de casa voltam a valer. O aluguel em aberto nunca passa da dívida.
 */
export function payArrears<P extends PlayerState>(player: P, amount: number): P {
  const housing = player.housing;
  if (housing.rentArrears <= 0) return player;
  const left = Math.max(0, Math.min(housing.rentArrears - Math.max(0, amount), player.debt));
  return { ...player, housing: left > 0 ? { ...housing, rentArrears: left } : settled(housing) };
}

/** Renegociação: o aluguel em aberto vira dívida comum (o aviso cai e um despejo feito é desfeito). */
export function forgiveArrears(housing: Housing): Housing {
  return housing.rentArrears > 0 || housing.evictionNotice > 0 || housing.evicted ? settled(housing) : housing;
}

/** O que a virada fez com o aviso de despejo. */
export interface EvictionStep {
  readonly evicted: boolean;
  readonly homelessNow: boolean;
}

/**
 * Passo do despejo na virada (antes da cobrança do aluguel). Com aviso: conta uma semana de graça; no fim da graça, com
 * aluguel em aberto, despeja: Kitnet ou Cobertura descem para o Quarto, o Quarto vira sem-teto. Dinheiro e atributos não
 * mudam. Sem aluguel em aberto o aviso simplesmente cai.
 */
export function stepEviction<P extends PlayerState>(player: P): { readonly player: P; readonly eviction: EvictionStep } {
  const housing = player.housing;
  const none: EvictionStep = { evicted: false, homelessNow: false };
  if (housing.evictionNotice <= 0) return { player, eviction: none };
  const left = housing.evictionNotice - 1;
  if (housing.rentArrears <= 0) return { player: { ...player, housing: settled(housing) }, eviction: none };
  if (left > 0) return { player: { ...player, housing: { ...housing, evictionNotice: left } }, eviction: none };
  const homelessNow = housing.tier === "couch" && !housing.homeless;
  return {
    player: { ...player, housing: { ...housing, tier: "couch", evictionNotice: 0, evicted: true, homeless: housing.homeless || homelessNow, evictionCard: true, rentNotice: false } },
    eviction: { evicted: true, homelessNow },
  };
}
