// Viagem: tarifa, tempo e bônus de sono num só lugar. TS puro e determinístico (sem React, sem window).
// `travelQuote` é a ÚNICA fonte do custo: a interface mostra o que ele devolve e `step` cobra exatamente isso.
import balance from "../content/balance.json";
import { sleepLevels } from "./catalog";
import { baseHours, weatherExtra } from "./core";
import type { RestBonus, Transport, TravelMode, TravelPayment, WalkRejection, WeatherId } from "./types";

export type { RestBonus, Transport, TravelMode, TravelPayment } from "./types";
export { baseHours } from "./core";

export const travelModes: readonly TravelMode[] = ["foot", "bus", "car"];
export const travelPayments: readonly TravelPayment[] = ["ticket", "cash", "pass"];

/** Recusas de viagem que a cotação sabe explicar (as de turno, `game_over` etc., são do motor). */
export type TravelRefusal = Exclude<WalkRejection, "game_over" | "not_your_turn" | "event_pending" | "unknown_destination">;

/** O que a cotação precisa saber de quem viaja (um recorte do jogador; vale também para a projeção da interface). */
export interface TravelActor {
  readonly hours: number;
  readonly money: number;
  readonly transport: Transport;
  readonly restBonus: RestBonus | null;
}

export interface TravelPlace {
  readonly id: string;
  readonly zone: number;
}

export interface TravelQuote {
  readonly mode: TravelMode;
  /** Só no ônibus: como a tarifa seria paga. */
  readonly payment: TravelPayment | null;
  /** 1 h + |diferença de zonas|, a pé, sem bônus nem clima. */
  readonly baseHours: number;
  /** Horas a mais da chuva: só a pé (o ônibus e o carro nunca as sentem). */
  readonly weatherHours: number;
  /** Horas depois do modo (ônibus/carro) e do clima (só a pé), nunca abaixo de 1. */
  readonly modeHours: number;
  /** Horas cobradas: depois do modo e do sono, nunca abaixo de 1. É o que se exibe e o que se cobra. */
  readonly hours: number;
  /** Horas que o modo poupa. */
  readonly modeSaved: number;
  /** Horas que o bônus de sono poupa (gasta 1 carga só se for maior que 0). */
  readonly sleepSaved: number;
  /** Dinheiro cobrado: a tarifa quando se paga na hora; 0 a pé, de carro, com bilhete ou com passe. */
  readonly fare: number;
  /** O passe ativo paga a viagem (tarifa $0; bilhete e dinheiro intactos). */
  readonly passUsed: boolean;
  /** O bilhete pendente é consumido. */
  readonly ticketUsed: boolean;
  /** Animação mais rápida (cama luxuosa), só quando o desconto de sono vale. */
  readonly fast: boolean;
  /** Por que não pode (ou `null`). A ordem de verificação é a da declaração de `WalkRejection`. */
  readonly blocker: TravelRefusal | null;
}

/** Horas que o modo poupa numa viagem de custo-base `base` (0 a pé; nunca baixa de 1 h). */
export function modeSaving(mode: TravelMode, base: number): number {
  if (mode === "foot" || (mode === "bus" && base < busMinBase)) return 0;
  const hours = mode === "bus" ? balance.transport.bus.savingHours : balance.transport.car.savingHours;
  return Math.max(0, Math.min(hours, base - 1));
}

/** Duração do passe de ônibus, em semanas (contadas nas viradas). */
export const passWeeks = balance.transport.passWeeks;

/** Tarifa do ônibus por viagem (a mesma ao confirmar e no bilhete). */
export const busFare = balance.transport.bus.fare;
/** Custo-base mínimo (a pé) de um trecho servido pelo ônibus: só os trechos longos. */
export const busMinBase = balance.transport.bus.minBaseHours;

/**
 * Horas que o bônus de sono poupa numa coisa que já custa `hours` (0 se não aplica). Só poupa se ainda sobra mais
 * de 1 h: o custo nunca cai abaixo de 1 h e uma ação ou viagem de 1 h não recebe nem gasta carga.
 */
export function sleepSavingFor(bonus: RestBonus | null, hours: number): number {
  if (!bonus || bonus.charges <= 0 || hours <= 1) return 0;
  const saving = sleepLevels[bonus.level].saving;
  return saving ? Math.min(saving.hours, hours - 1) : 0;
}

/** Bônus restante depois de usar uma carga (`null` quando acaba). */
export function spendCharge(bonus: RestBonus): RestBonus | null {
  return bonus.charges > 1 ? { ...bonus, charges: bonus.charges - 1 } : null;
}

/**
 * Orçamento completo de uma viagem de UM jogador: modo → clima (só a pé) → sono → pagamento → horas. Não muda nada.
 * Tempo: base (`1 h + |Δ zonas|`) → desconto do ônibus/carro → na chuva, +1 h SÓ a pé → bônus de sono (uma vez, só se
 * ainda restar mais de 1 h) → piso de 1 h. O clima nunca toca o ônibus, o carro, a tarifa nem o passe.
 * Ordem de recusa: `unknown_mode` → `unknown_payment` → `same_place` → `no_car` → `no_service` (o ônibus só serve
 * trechos de `minBaseHours` ou mais e só vale se poupa pelo menos 1 h) → `no_pass` (pediu `pay: "pass"` sem passe) →
 * `no_ticket` → `insufficient_money` (só quando há desembolso positivo: saldo negativo não barra viagem grátis, pré-paga
 * ou com passe) → `insufficient_hours`. A pé só pode ser recusada por `same_place` ou `insufficient_hours`.
 * Com passe ativo o ônibus sai pelo passe (tarifa $0; bilhete pendente e dinheiro intactos, o tempo e o sono seguem a
 * mesma regra). Sem passe e sem `pay`, usa o bilhete pendente se houver; senão, paga na hora. Um `mode` ou `pay` fora da
 * lista (dado de fora do contrato de tipos) é recusado, nunca vira viagem grátis.
 */
export function travelQuote(
  actor: TravelActor,
  weather: WeatherId,
  from: TravelPlace,
  to: TravelPlace,
  mode: TravelMode = "foot",
  pay?: TravelPayment,
): TravelQuote {
  const base = baseHours(from, to);
  const validMode = travelModes.includes(mode);
  const validPay = pay === undefined || travelPayments.includes(pay);
  if (!validMode || !validPay) {
    // Conta neutra (a pé, sem cobrança, sem consumir nada) só para devolver uma cotação coerente com a recusa.
    return {
      mode: validMode ? mode : "foot",
      payment: null,
      baseHours: base,
      weatherHours: 0,
      modeHours: base,
      hours: base,
      modeSaved: 0,
      sleepSaved: 0,
      fare: 0,
      passUsed: false,
      ticketUsed: false,
      fast: false,
      blocker: validMode ? "unknown_payment" : "unknown_mode",
    };
  }
  const modeSaved = modeSaving(mode, base);
  // A chuva só alonga a caminhada a pé; ônibus e carro seguem como estão.
  const weatherHours = mode === "foot" ? weatherExtra(weather) : 0;
  const modeHours = base - modeSaved + weatherHours;
  // O sono entra por cima, uma única vez, sobre o tempo já encurtado pelo modo (e alongado pela chuva, a pé).
  const sleepSaved = sleepSavingFor(actor.restBonus, modeHours);
  const hours = modeHours - sleepSaved;
  const { transport, money, restBonus } = actor;
  // Passe ativo paga qualquer viagem de ônibus (bilhete e dinheiro ficam intactos); sem passe vale a regra do bilhete.
  const payment: TravelPayment | null =
    mode === "bus" ? (transport.pass > 0 ? "pass" : (pay ?? (transport.ticket ? "ticket" : "cash"))) : null;
  const fare = payment === "cash" ? busFare : 0;
  const passUsed = payment === "pass";
  const ticketUsed = payment === "ticket";

  let blocker: TravelRefusal | null = null;
  if (from.id === to.id) blocker = "same_place";
  else if (mode === "car" && !transport.car) blocker = "no_car";
  else if (mode === "bus" && (base < busMinBase || modeSaved < 1)) blocker = "no_service";
  else if (mode === "bus" && pay === "pass" && transport.pass <= 0) blocker = "no_pass";
  else if (ticketUsed && !transport.ticket) blocker = "no_ticket";
  else if (fare > 0 && money < fare) blocker = "insufficient_money";
  else if (actor.hours < hours) blocker = "insufficient_hours";

  const fast = sleepSaved > 0 && restBonus !== null && Boolean(sleepLevels[restBonus.level].saving?.fastWalk);
  return { mode, payment, baseHours: base, weatherHours, modeHours, hours, modeSaved, sleepSaved, fare, passUsed, ticketUsed, fast, blocker };
}
