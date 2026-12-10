// Viagem: tarifa, tempo e bônus de sono num só lugar. TS puro e determinístico (sem React, sem window).
// `travelQuote` é a ÚNICA fonte do custo: a interface mostra o que ele devolve e `step` cobra exatamente isso.
import balance from "../content/balance.json";
import petsData from "../content/pets.json";
import sabotageData from "../content/sabotage.json";
import jobsData from "../content/jobs.json";
import { sleepLevels } from "./catalog";
import { baseHours, sameBuilding, weatherExtraFor } from "./core";
import { newsWalkHours, walkExtraWith } from "./news";
import type { NewsId } from "./news";
import type { JobState, PetState, PrankActive, PrankState, RestBonus, Transport, TravelMode, TravelPayment, WalkRejection, WeatherId } from "./types";

export type { RestBonus, Transport, TravelMode, TravelPayment } from "./types";
export { baseHours } from "./core";

const jobPlaces: Readonly<Record<string, string>> = Object.fromEntries(jobsData.jobs.map((job) => [job.id, job.placeId]));

export const travelModes: readonly TravelMode[] = ["foot", "bus", "car"];
export const travelPayments: readonly TravelPayment[] = ["ticket", "cash", "pass"];

/** Recusas de viagem que a cotação sabe explicar (as de turno, `game_over` etc., são do motor). */
export type TravelRefusal = Exclude<WalkRejection, "game_over" | "not_your_turn" | "event_pending" | "unknown_destination">;

/** O que a cotação precisa saber de quem viaja (um recorte do jogador; vale também para a projeção da interface). */
export interface TravelActor {
  readonly hours: number;
  /** Dinheiro em mão (a tarifa sai daqui). */
  readonly cash: number;
  /** Dívida: no teto, a tarifa paga na hora não é aceita (só comida e pagar dívida). */
  readonly debt: number;
  readonly transport: Transport;
  readonly restBonus: RestBonus | null;
  /** Pet (só o perk da 1ª viagem a pé da semana lê isto). Sem o campo, nenhum perk. */
  readonly pet?: Pick<PetState, "id" | "mood" | "footWalked">;
  /** Pegadinha da semana (horas a mais nas viagens e lugar fechado). Sem o campo, nenhuma. */
  readonly prank?: Pick<PrankState, "active">;
  /** Emprego atual: o local de trabalho nunca fica fechado para o próprio jogador. */
  readonly job?: Pick<JobState, "jobId"> | null;
  /** Viagens da semana (só as horas de chuva já pagas, para o teto semanal). Sem o campo, nada pago. */
  readonly tripLog?: { readonly now: { readonly rain?: number } };
}

export interface TravelPlace {
  readonly id: string;
  readonly zone: number;
  /** Prédio do lugar (opcional): dois lugares do mesmo prédio não têm deslocamento entre si. */
  readonly building?: string;
}

export interface TravelQuote {
  readonly mode: TravelMode;
  /** Só no ônibus: como a tarifa seria paga. */
  readonly payment: TravelPayment | null;
  /** 1 h + |diferença de zonas|, a pé, sem bônus nem clima; 0 h no mesmo prédio. */
  readonly baseHours: number;
  /** Os dois lugares são do mesmo prédio: 0 h, sem clima, sem tarifa, sem ônibus nem carro (só subir ou descer). */
  readonly sameBuilding: boolean;
  /** Horas a mais da chuva: só a pé (o ônibus e o carro nunca as sentem). */
  readonly weatherHours: number;
  /** Horas a mais da manchete do jornal: só a pé, já com o teto de chuva e manchete juntas. */
  readonly newsHours: number;
  /** Horas depois do modo (ônibus/carro) e do clima (só a pé), nunca abaixo de 1 (0 no mesmo prédio). */
  readonly modeHours: number;
  /** Horas cobradas: depois do modo e do sono, nunca abaixo de 1 (0 no mesmo prédio). É o que se exibe e o que se cobra. */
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
  /** Horas que o perk do pet poupa (1ª viagem a pé da semana). */
  readonly petSaved: number;
  /** É a 1ª viagem a pé da semana (entre prédios diferentes): o perk do pet fica gasto depois dela. */
  readonly firstFoot: boolean;
  /** Horas a mais pela pegadinha da semana (Chiclete no tênis ou Lentidão), já somadas em `hours`. */
  readonly prankHours: number;
  /** Por que não pode (ou `null`). A ordem de verificação é a descrita em `travelQuote`. */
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

/**
 * Horas que o perk de viagem do pet tira da 1ª viagem a pé da semana (0 se não há pet com esse perk, se o humor está
 * abaixo do mínimo ou se o jogador já viajou a pé na semana).
 */
export function petFootPerk(pet: Pick<PetState, "id" | "mood" | "footWalked"> | undefined): number {
  if (!pet || pet.id === null || pet.footWalked || pet.mood < petsData.perk.minMood) return 0;
  const perk = petsData.pets.find((def) => def.id === pet.id)?.perk;
  return perk?.kind === "firstFootTrip" ? (perk.hours ?? 0) : 0;
}

interface TripPrank {
  readonly id: string;
  readonly kind: string;
  readonly hours?: number;
  readonly trips?: number;
  readonly maxHours?: number;
  readonly modes?: readonly string[];
}
const tripPranks = sabotageData.pranks as readonly TripPrank[];

/**
 * Horas a mais que as pegadinhas ativas cobram numa viagem do modo dado (entre prédios diferentes). `tripTax` vale nas
 * primeiras viagens da semana (`tripsLeft`); `slowTrips` vale nos modos dela até o teto da semana (`hoursLeft`). Com
 * mais de um efeito ativo, vale o maior (nunca se somam).
 */
export function prankTripExtra(actives: readonly (PrankActive | null | undefined)[], mode: TravelMode): number {
  let extra = 0;
  for (const active of actives) {
    if (!active) continue;
    const def = tripPranks.find((item) => item.id === active.effect);
    if (!def || !(def.modes ?? []).includes(mode)) continue;
    const hours = def.hours ?? 0;
    if (def.kind === "tripTax" && active.tripsLeft > 0) extra = Math.max(extra, hours);
    if (def.kind === "slowTrips" && active.hoursLeft > 0) extra = Math.max(extra, Math.min(hours, active.hoursLeft));
  }
  return extra;
}

/** Depois de uma viagem que pagou `extra` horas pela pegadinha: gasta uma viagem (`tripTax`) ou as horas (`slowTrips`). */
export function prankAfterTrip(active: PrankActive, extra: number): PrankActive {
  const def = tripPranks.find((item) => item.id === active.effect);
  if (!def || extra <= 0) return active;
  if (def.kind === "tripTax") return { ...active, tripsLeft: Math.max(0, active.tripsLeft - 1) };
  if (def.kind === "slowTrips") return { ...active, hoursLeft: Math.max(0, active.hoursLeft - extra) };
  return active;
}

/**
 * Lugar fechado para o jogador nesta semana (Fechar lugar), ou `null`. O local de trabalho atual dele nunca fica
 * fechado (mesmo que ele tenha sido contratado ali depois da compra): trabalhar no próprio emprego nunca é impedido.
 */
export function closedPlaceFor(actor: Pick<TravelActor, "prank" | "job">): string | null {
  const active = actor.prank?.active;
  if (!active || active.placeId === null) return null;
  const def = tripPranks.find((item) => item.id === active.effect);
  if (def?.kind !== "closePlace") return null;
  const work = actor.job ? (jobPlaces as Readonly<Record<string, string>>)[actor.job.jobId] : undefined;
  return work === active.placeId ? null : active.placeId;
}

/** Bônus restante depois de usar uma carga (`null` quando acaba). */
export function spendCharge(bonus: RestBonus): RestBonus | null {
  return bonus.charges > 1 ? { ...bonus, charges: bonus.charges - 1 } : null;
}

/**
 * Orçamento completo de uma viagem de UM jogador: modo → clima (só a pé) → sono → pagamento → horas. Não muda nada.
 * Tempo: base (`1 h + |Δ zonas|`) → desconto do ônibus/carro → na chuva, +1 h SÓ a pé (a manchete `news` pode somar
 * horas a pé; com a chuva, o extra das duas fica em `walkExtraCap`) → bônus de sono (uma vez, só se
 * ainda restar mais de 1 h) → piso de 1 h. O clima nunca toca o ônibus, o carro, a tarifa nem o passe.
 * Dois lugares do mesmo prédio (campo `building` em `content/map.json`) não têm deslocamento: 0 h, sem clima, sem tarifa,
 * sem passe, bilhete nem carga de sono; só a pé (ônibus e carro não servem: `no_service`).
 * Ordem de recusa: `unknown_mode` → `unknown_payment` → `same_place` → `place_closed` (destino fechado para o jogador
 * nesta semana) → `no_car` → `no_service` (o ônibus só serve
 * trechos de `minBaseHours` ou mais e só vale se poupa pelo menos 1 h) → `no_pass` (pediu `pay: "pass"` sem passe) →
 * `no_ticket` → `debt_limit` (tarifa na hora com a dívida no teto) → `insufficient_money` (só quando há desembolso
 * positivo: a viagem grátis, pré-paga ou com passe nunca falta dinheiro) → `insufficient_hours`. A pé só pode ser recusada por `same_place`, `place_closed` ou `insufficient_hours`. A pegadinha da semana soma horas por cima de tudo (`prankHours`).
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
  news: NewsId | null = null,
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
      newsHours: 0,
      modeHours: base,
      hours: base,
      modeSaved: 0,
      sleepSaved: 0,
      fare: 0,
      passUsed: false,
      ticketUsed: false,
      fast: false,
      petSaved: 0,
      firstFoot: false,
      prankHours: 0,
      sameBuilding: sameBuilding(from, to),
      blocker: validMode ? "unknown_payment" : "unknown_mode",
    };
  }
  if (sameBuilding(from, to)) {
    // Mesmo prédio: nada de rua, clima, tarifa ou sono. Só a pé (subir ou descer) e sem custo de tempo.
    return {
      mode,
      payment: null,
      baseHours: 0,
      sameBuilding: true,
      weatherHours: 0,
      newsHours: 0,
      modeHours: 0,
      hours: 0,
      modeSaved: 0,
      sleepSaved: 0,
      fare: 0,
      passUsed: false,
      ticketUsed: false,
      fast: false,
      petSaved: 0,
      firstFoot: false,
      prankHours: 0,
      blocker: from.id === to.id ? "same_place" : closedPlaceFor(actor) === to.id ? "place_closed" : mode === "foot" ? null : "no_service",
    };
  }
  const modeSaved = modeSaving(mode, base);
  // A chuva e a manchete só alongam a caminhada a pé; ônibus e carro seguem como estão. Juntas, o extra tem teto.
  const weatherHours = mode === "foot" ? weatherExtraFor(weather, actor.tripLog?.now.rain ?? 0) : 0;
  const newsHours = mode === "foot" ? walkExtraWith(weatherHours, newsWalkHours(news)) - weatherHours : 0;
  const modeHours = base - modeSaved + weatherHours + newsHours;
  // O sono entra por cima, uma única vez, sobre o tempo já encurtado pelo modo (e alongado pela chuva, a pé).
  const sleepSaved = sleepSavingFor(actor.restBonus, modeHours);
  // Perk do pet: só na 1ª viagem a pé da semana, por cima de tudo, sem baixar de 1 h.
  const firstFoot = mode === "foot" && actor.pet !== undefined && !actor.pet.footWalked;
  const petSaved = mode === "foot" ? Math.max(0, Math.min(petFootPerk(actor.pet), modeHours - sleepSaved - 1)) : 0;
  // Pegadinha da semana: por cima de tudo (depois do sono e do pet), sem piso a respeitar.
  const prankHours = prankTripExtra([actor.prank?.active], mode);
  const hours = modeHours - sleepSaved - petSaved + prankHours;
  const { transport, cash, restBonus } = actor;
  // Passe ativo paga qualquer viagem de ônibus (bilhete e dinheiro ficam intactos); sem passe vale a regra do bilhete.
  const payment: TravelPayment | null =
    mode === "bus" ? (transport.pass > 0 ? "pass" : (pay ?? (transport.ticket ? "ticket" : "cash"))) : null;
  const fare = payment === "cash" ? busFare : 0;
  const passUsed = payment === "pass";
  const ticketUsed = payment === "ticket";

  let blocker: TravelRefusal | null = null;
  if (from.id === to.id) blocker = "same_place";
  else if (closedPlaceFor(actor) === to.id) blocker = "place_closed";
  else if (mode === "car" && !transport.car) blocker = "no_car";
  else if (mode === "bus" && (base < busMinBase || modeSaved < 1)) blocker = "no_service";
  else if (mode === "bus" && pay === "pass" && transport.pass <= 0) blocker = "no_pass";
  else if (ticketUsed && !transport.ticket) blocker = "no_ticket";
  else if (fare > 0 && actor.debt >= balance.bank.debtCap) blocker = "debt_limit";
  else if (fare > 0 && cash < fare) blocker = "insufficient_money";
  else if (actor.hours < hours) blocker = "insufficient_hours";

  const fast = sleepSaved > 0 && restBonus !== null && Boolean(sleepLevels[restBonus.level].saving?.fastWalk);
  return { mode, payment, baseHours: base, sameBuilding: false, weatherHours, newsHours, modeHours, hours, modeSaved, sleepSaved, fare, passUsed, ticketUsed, fast, petSaved, firstFoot, prankHours, blocker };
}
