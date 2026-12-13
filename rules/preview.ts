// Prévia de UMA ação para UM jogador (TS puro, sem efeito): horas (caminhada + ação), dinheiro, variação dos atributos
// e requisitos, cada um vindo de uma checagem pequena e isolada. Nenhuma conta própria: o tempo vem de `travelQuote` e
// `offerHours`, o dinheiro de `offerPrice` e `shiftPay` (com a manchete da semana), os efeitos de `effectsFor` aplicados por `applyChange` (com os
// mesmos limites e ganhos reduzidos), e os requisitos seguem a ordem de `offerBlocker`. Assim a prévia diz exatamente o
// que `step` faria. Serve à interface; os bots não dependem dela.
import balance from "../content/balance.json";
import { atDebtCap } from "./bank";
import { findOffer, isFood, offerCost } from "./catalog";
import type { Offer } from "./catalog";
import { applyChange, attributes, placeById } from "./core";
import type { ChangeActor } from "./core";
import { applyOption } from "./events";
import type { EventOption } from "./events";
import type { Actor } from "./engine";
import { isMandatory } from "./engine";
import { afterShift, jobById, shiftPay } from "./jobs";
import { effectsFor, livesAt, offerHours, usableEquipment } from "./living";
import { newsClosed } from "./news";
import type { NewsId } from "./news";
import { petCarePlaces, petShopOpen } from "./pets";
import { rentPayable } from "./rent";
import { fineBlocker, fineDef, insuranceBlocker, prankBlocker, prankById, prankCounter, prankInsurance, prankPrice } from "./sabotage";
import { closedPlaceFor, spendCharge, travelQuote } from "./travel";
import type { TravelQuote, TravelRefusal } from "./travel";
import type { ActionRejection, Attribute, Deltas, FineRejection, GameState, PrankRejection, TravelMode, WeatherId } from "./types";
import type { GameView } from "./view";

/** O que a prévia precisa saber de quem age (o estado completo ou a projeção da interface servem). */
export type PreviewActor = Actor & ChangeActor;

/**
 * Faixa de um valor. Igual nas duas pontas quando o resultado é certo; diferente quando depende de sorteio. Hoje nenhuma
 * ação do catálogo é sorteada, então toda prévia sai com `min === max`; a faixa existe para quando houver uma.
 */
export interface Span {
  readonly min: number;
  readonly max: number;
}

const exact = (value: number): Span => ({ min: value, max: value });

/** Requisitos que a prévia sabe checar, na ordem em que as regras recusam. */
export type RequirementId =
  | "trip"
  | "open"
  | "job"
  | "notEmployed"
  | "education"
  | "notOwned"
  | "passFree"
  | "petShop"
  | "petPlace"
  | "hasPet"
  | "petCared"
  | "resident"
  | "rentDue"
  | "weekly"
  | "renegotiation"
  | "hasDebt"
  | "fridge"
  | "stock"
  | "space"
  | "debt"
  | "money"
  | "hours";

/** Um requisito da ação: cumprido ou não, com os números que a frase precisa (o texto é da interface). */
export interface Requirement {
  readonly id: RequirementId;
  readonly ok: boolean;
  /** Recusa que as regras dariam se este fosse o primeiro requisito em falta. */
  readonly reason: ActionRejection | TravelRefusal;
  /** Quanto é preciso (horas, dinheiro, educação, refeições…); 0 quando não é número. */
  readonly need: number;
  /** Quanto o jogador tem hoje do mesmo número. */
  readonly have: number;
}

/** Variação de um atributo: a real (já com limites e ganhos reduzidos) e a do catálogo. */
export interface AttributeChange {
  readonly attribute: Attribute;
  readonly delta: Span;
  /** Variação nominal da ação (antes dos limites): difere de `delta` perto do máximo ou com o lazer da semana cheio. */
  readonly nominal: number;
}

export interface ActionPreview {
  readonly placeId: string;
  readonly actionId: string;
  readonly jobId?: string;
  /** Lugar de onde se parte (o atual, salvo pedido). */
  readonly from: string;
  /** Cotação da viagem até o lugar da ação (`null` quando já se está nele). */
  readonly trip: TravelQuote | null;
  /** Horas da viagem (0 quando já se está no lugar). */
  readonly walkHours: number;
  /** Horas da ação, já com o desconto do sono que sobra depois da viagem. */
  readonly actionHours: number;
  /** Horas que o sono poupa na ação. */
  readonly sleepSaved: number;
  readonly totalHours: number;
  /** Preço da ação (sai da mão). */
  readonly price: number;
  /** Tarifa da viagem, quando paga na hora. */
  readonly fare: number;
  /** Renda da ação (turno de trabalho ou bico). */
  readonly income: number;
  /** Variação do dinheiro em mão: renda − preço − tarifa. */
  readonly money: Span;
  /** Só os atributos que mudam (ou mudariam pelo catálogo), na ordem de `attributes`. */
  readonly attributes: readonly AttributeChange[];
  /** Variação do estoque da geladeira (já com o limite). */
  readonly fridge: number;
  /** Refeições que contam na semana. */
  readonly meals: number;
  /** Conta como lazer da semana. */
  readonly leisure: boolean;
  /** O turno desta ação dá a promoção. */
  readonly promotes: boolean;
  /** Pagamento de um turno deste emprego antes e depois da promoção que este turno dá (`null` sem promoção). */
  readonly promotion: { readonly before: number; readonly after: number } | null;
  /** Todos os requisitos que valem para esta ação, na ordem de recusa. */
  readonly requirements: readonly Requirement[];
  /** O primeiro requisito em falta (o que as regras diriam), ou `null` quando a ação vale. */
  readonly blocker: Requirement | null;
  /** Algum número da prévia é uma faixa (resultado sorteado). */
  readonly random: boolean;
}

export interface PreviewOptions {
  /** Lugar de onde se parte; padrão: onde o jogador está. */
  readonly from?: string;
  /** Como se vai até lá; padrão: a pé. */
  readonly mode?: TravelMode;
  /** Semana da partida: sem ela, a prévia não confere o fim da venda de pets (como `offerBlocker` sem semana). */
  readonly week?: number;
  /** Manchete do jornal da semana (preço, efeitos, lugar fechado e horas a pé); sem ela, nenhuma. */
  readonly news?: NewsId | null;
}

/** Contexto de cada checagem: o jogador como estará ao chegar ao lugar, a oferta e o custo já somado. */
export interface CheckContext {
  /** O jogador antes de sair (horas e dinheiro de hoje). */
  readonly actor: PreviewActor;
  /** O jogador ao chegar (viagem já paga): é o que as regras olham na hora da ação. */
  readonly arrived: PreviewActor;
  readonly offer: Offer;
  readonly trip: TravelQuote | null;
  readonly totalHours: number;
  readonly price: number;
  /** Semana da partida, quando a prévia a conhece. */
  readonly week?: number;
  /** Manchete do jornal da semana, quando a prévia a conhece. */
  readonly news?: NewsId | null;
}

export type RequirementCheck = (context: CheckContext) => Requirement | null;

const req = (id: RequirementId, ok: boolean, reason: Requirement["reason"], need = 0, have = 0): Requirement => ({ id, ok, reason, need, have });

/** A viagem até o lugar só falha por algo que não seja tempo ou dinheiro (esses entram nos requisitos de horas e dinheiro). */
export const tripCheck: RequirementCheck = ({ trip }) =>
  trip?.blocker && trip.blocker !== "insufficient_hours" && trip.blocker !== "insufficient_money" ? req("trip", false, trip.blocker) : null;

/** Lugar fechado pela pegadinha: nada se faz ali, menos o obrigatório (comer, dormir, aluguel, descanso da praça). */
export const openCheck: RequirementCheck = ({ arrived, offer, news }) =>
  (closedPlaceFor(arrived) === offer.placeId || newsClosed(news ?? null, offer.placeId)) && !isMandatory(offer) ? req("open", false, "place_closed") : null;

/** Turno: só quem tem este emprego. */
export const jobCheck: RequirementCheck = ({ arrived, offer }) =>
  offer.kind === "work" ? req("job", arrived.job?.jobId === offer.job, "no_job") : null;

/** Candidatura: aparece só quando a vaga já é do jogador. */
export const notEmployedCheck: RequirementCheck = ({ arrived, offer }) =>
  offer.kind === "apply" && arrived.job?.jobId === offer.job ? req("notEmployed", false, "already_employed") : null;

/** Candidatura: a educação mínima da vaga (`need` 0 = vaga sem exigência, sempre cumprida). */
export const educationCheck: RequirementCheck = ({ arrived, offer }) => {
  if (offer.kind !== "apply") return null;
  const min = jobById(offer.job ?? "")?.minEducation ?? 0;
  return req("education", arrived.education >= min, "education_required", min, arrived.education);
};

/** Compra única ou mudança já feita: aparece só quando já é do jogador. */
export const notOwnedCheck: RequirementCheck = ({ arrived, offer }) => {
  const { equipment, transport } = arrived;
  const owned =
    (offer.pet !== undefined && arrived.pet.id !== null) ||
    (offer.unlock !== undefined && equipment[offer.unlock]) ||
    (offer.vehicle !== undefined && transport[offer.vehicle]) ||
    (Boolean(offer.ticket) && transport.ticket);
  return owned ? req("notOwned", false, "already_owned") : null;
};

/** Passe: com 2 semanas ou mais de validade não se compra outro (na última semana renovar vale). */
export const passCheck: RequirementCheck = ({ arrived, offer }) =>
  offer.pass && arrived.transport.pass >= 2 ? req("passFree", false, "pass_active", 1, arrived.transport.pass) : null;

/** Pet: a venda fecha depois da semana-limite (`need` = última semana, `have` = semana de agora). */
export const petShopCheck: RequirementCheck = ({ offer, week }) =>
  offer.pet !== undefined && week !== undefined ? req("petShop", petShopOpen(week), "pet_closed", 0, week) : null;

/** Cuidar do pet: em casa (ou na praça, para o sem-teto). */
export const petPlaceCheck: RequirementCheck = ({ arrived, offer }) =>
  offer.petCare ? req("petPlace", petCarePlaces(arrived).includes(offer.placeId), "not_resident") : null;

/** Cuidar do pet: ter um pet. */
export const hasPetCheck: RequirementCheck = ({ arrived, offer }) => (offer.petCare ? req("hasPet", arrived.pet.id !== null, "no_pet") : null);

/** Cuidar do pet: uma vez por semana. */
export const petCaredCheck: RequirementCheck = ({ arrived, offer }) => (offer.petCare && arrived.pet.id !== null ? req("petCared", !arrived.pet.cared, "pet_cared") : null);

/** Mudança: já morar lá. Vem depois do passe, como nas regras. */
export const movedCheck: RequirementCheck = ({ arrived, offer }) =>
  offer.moves && arrived.housing.tier === offer.moves ? req("notOwned", false, "already_owned") : null;

/** Ação de morador (descansar, cozinhar). */
export const residentCheck: RequirementCheck = ({ arrived, offer }) =>
  offer.resident ? req("resident", livesAt(offer.placeId, arrived.housing), "not_resident") : null;

/** Pagar aluguel: só na semana do vencimento e só uma vez (`have` = semanas até vencer). */
export const rentDueCheck: RequirementCheck = ({ arrived, offer }) => {
  if (!offer.rent) return null;
  const { housing } = arrived;
  return req("rentDue", rentPayable(housing), housing.rentPaid ? "rent_paid" : "rent_not_due", 1, housing.rentDueIn);
};

/** Ação com limite por semana (bico): `need` = limite, `have` = vezes já feitas. */
export const weeklyCheck: RequirementCheck = ({ arrived, offer }) =>
  offer.perWeek !== undefined ? req("weekly", arrived.gigsThisWeek < offer.perWeek, "weekly_limit", offer.perWeek, arrived.gigsThisWeek) : null;

/** Renegociar: uma vez por partida (`need` = limite, `have` = vezes já feitas). */
export const renegotiationCheck: RequirementCheck = ({ arrived, offer }) => {
  if (!offer.renegotiate) return null;
  const limit = balance.bank.renegotiation.perGame;
  return req("renegotiation", arrived.renegotiations < limit, "already_renegotiated", limit, arrived.renegotiations);
};

/** Renegociar: precisa ter dívida (`have` = dívida de hoje). */
export const hasDebtCheck: RequirementCheck = ({ arrived, offer }) =>
  offer.renegotiate ? req("hasDebt", arrived.debt > 0, "no_debt", 1, arrived.debt) : null;

/** Comprar comida ou cozinhar precisa de geladeira (bloqueada depois de um despejo). */
export const fridgeCheck: RequirementCheck = ({ arrived, offer }) =>
  offer.fridge !== 0 ? req("fridge", usableEquipment(arrived).fridge, "no_fridge") : null;

/** Cozinhar gasta refeições do estoque. */
export const stockCheck: RequirementCheck = ({ arrived, offer }) =>
  offer.fridge < 0 ? req("stock", arrived.fridge + offer.fridge >= balance.limits.fridge.min, "no_stock", -offer.fridge, arrived.fridge) : null;

/** Cesta: cabe na geladeira (`need` = espaço que a cesta ocupa, `have` = espaço livre). */
export const spaceCheck: RequirementCheck = ({ arrived, offer }) => {
  if (offer.fridge <= 0) return null;
  const free = balance.limits.fridge.max - arrived.fridge;
  return req("space", offer.fridge <= free, "fridge_full", offer.fridge, free);
};

/** Com a dívida no teto só se compra comida (pagar aluguel não é compra): aparece só quando bloqueia. */
export const debtCheck: RequirementCheck = ({ arrived, offer, price }) =>
  price > 0 && atDebtCap(arrived) && !isFood(offer) && !offer.rent ? req("debt", false, "debt_limit") : null;

/** Dinheiro em mão: o preço mais a tarifa da viagem paga na hora. */
export const moneyCheck: RequirementCheck = ({ actor, trip, price }) => {
  const need = price + (trip?.fare ?? 0);
  return need > 0 ? req("money", actor.cash >= need, "insufficient_money", need, actor.cash) : null;
};

/** Horas da semana: a viagem mais a ação. Ação de 0 h no próprio lugar não tem a linha. */
export const timeCheck: RequirementCheck = ({ actor, totalHours }) =>
  totalHours > 0 ? req("hours", actor.hours >= totalHours, "insufficient_hours", totalHours, actor.hours) : null;

/** Checagens na ordem de recusa das regras (`offerBlocker`), com a viagem antes de tudo. */
export const requirementChecks: readonly RequirementCheck[] = [
  tripCheck,
  openCheck,
  jobCheck,
  notEmployedCheck,
  educationCheck,
  notOwnedCheck,
  passCheck,
  movedCheck,
  petShopCheck,
  petPlaceCheck,
  hasPetCheck,
  petCaredCheck,
  residentCheck,
  rentDueCheck,
  weeklyCheck,
  renegotiationCheck,
  hasDebtCheck,
  fridgeCheck,
  stockCheck,
  spaceCheck,
  debtCheck,
  moneyCheck,
  timeCheck,
];

/**
 * Prévia da oferta para `actor`, partindo de `options.from` (padrão: onde ele está) e indo `options.mode` (padrão: a pé).
 * Não muda nada. A conta é a de uma viagem seguida da ação: a viagem pode gastar uma carga do sono, e a ação usa o que sobra.
 */
export function actionPreview(actor: PreviewActor, weather: WeatherId, offer: Offer, options: PreviewOptions = {}): ActionPreview {
  const fromId = options.from ?? actor.placeId;
  const news = options.news ?? null;
  const from = placeById(fromId);
  const to = placeById(offer.placeId);
  const trip = from && to && from.id !== to.id ? travelQuote(actor, weather, from, to, options.mode ?? "foot", undefined, news) : null;

  // O jogador ao chegar: horas e tarifa da viagem já pagas, carga de sono gasta se a viagem a usou.
  const bonus = actor.restBonus;
  const arrived: PreviewActor = trip
    ? {
        ...actor,
        placeId: offer.placeId,
        hours: actor.hours - trip.hours,
        cash: actor.cash - trip.fare,
        restBonus: trip.sleepSaved > 0 && bonus ? spendCharge(bonus) : bonus,
      }
    : { ...actor, placeId: offer.placeId };

  const walkHours = trip?.hours ?? 0;
  const actionHours = offerHours(arrived, offer);
  const totalHours = walkHours + actionHours;
  const price = offerCost(arrived, offer, news, options.week);
  const fare = trip?.fare ?? 0;
  const job = offer.kind === "work" && arrived.job?.jobId === offer.job ? arrived.job : null;
  const income = (job ? shiftPay(job, offer.hours) : 0) + (offer.pay ?? 0);
  const shift = job ? afterShift(job) : null;

  // Os mesmos efeitos, limites e ganhos reduzidos que a ação aplicaria (sem tocar no jogador de verdade).
  const effects = effectsFor(arrived, offer, news);
  const applied = applyChange(arrived, {
    hours: actionHours,
    money: income - price,
    effects,
    fridge: offer.fridge,
    meals: offer.meals,
    leisure: offer.leisure,
  });
  const changes: AttributeChange[] = attributes
    .filter((attribute) => effects[attribute] !== 0 || applied.deltas[attribute] !== 0)
    .map((attribute) => ({ attribute, delta: exact(applied.deltas[attribute]), nominal: effects[attribute] }));

  const context: CheckContext = { actor, arrived, offer, trip, totalHours, price, news, ...(options.week !== undefined ? { week: options.week } : {}) };
  const requirements: Requirement[] = [];
  for (const check of requirementChecks) {
    const item = check(context);
    if (item) requirements.push(item);
  }
  // Sem dinheiro para pagar, a ação não acontece: a prévia mostra o preço cheio, não o que caberia na mão.
  const money = exact((arrived.cash >= price ? applied.deltas.money : income - price) - fare);
  return {
    placeId: offer.placeId,
    actionId: offer.actionId,
    ...(offer.kind === "apply" && offer.job ? { jobId: offer.job } : {}),
    from: fromId,
    trip,
    walkHours,
    actionHours,
    sleepSaved: offer.hours - actionHours,
    totalHours,
    price,
    fare,
    income,
    money,
    attributes: changes,
    fridge: applied.deltas.fridge,
    meals: offer.meals,
    leisure: offer.leisure > 0,
    promotes: shift?.promotedNow ?? false,
    promotion: job && shift?.promotedNow ? { before: shiftPay(job, offer.hours), after: shiftPay(shift.job, offer.hours) } : null,
    requirements,
    blocker: requirements.find((item) => !item.ok) ?? null,
    random: money.min !== money.max || changes.some((change) => change.delta.min !== change.delta.max),
  };
}

/** Prévia para o jogador da vez (`state.turn`), com o clima, a semana e a manchete. `null` quando a ação não existe. */
export function turnPreview(
  state: GameState,
  placeId: string,
  actionId: string,
  jobId?: string,
  options: PreviewOptions = {},
): ActionPreview | null {
  const offer = findOffer(placeId, actionId, jobId);
  return offer ? actionPreview(state.players[state.turn], state.weather, offer, { week: state.week, news: state.news, ...options }) : null;
}

/**
 * Prévia de uma decisão fora do catálogo (Banca do Zoeiro, seguro, multa): horas, dinheiro e Estresse de quem decide e o
 * motivo da recusa, com as mesmas funções que a regra usa. Não muda nada.
 */
export interface DecisionPreview {
  readonly hours: number;
  /** Sai da mão (o que a regra cobra em dinheiro na mão). */
  readonly cash: number;
  /** Sai do banco (só a multa paga). */
  readonly bank: number;
  /** Vira dívida (só a multa paga, quando mão e banco não cobrem). */
  readonly debt: number;
  /** Variação do Estresse de quem decide. */
  readonly stress: number;
  readonly blocker: PrankRejection | FineRejection | null;
}

/** Mandar a pegadinha `effect` para `target` (Fechar lugar com `placeId`). */
export function prankPreview(state: GameState, attacker: number, target: number, effect: string, placeId?: string): DecisionPreview {
  const def = prankById(effect);
  const price = def && state.players[target] ? prankPrice(state.players, attacker, target, def.id, state.weeks) : 0;
  return { hours: prankCounter.hours, cash: price, bank: 0, debt: 0, stress: prankCounter.buyerStress, blocker: prankBlocker(state, attacker, target, effect, placeId) };
}

/** Comprar o seguro de pegadinha. */
export function insurancePreview(state: GameState, player: number): DecisionPreview {
  return { hours: prankInsurance.hours, cash: prankInsurance.price, bank: 0, debt: 0, stress: 0, blocker: insuranceBlocker(state, player) };
}

/** O que uma opção de evento faz com quem escolhe: horas gastas e as variações reais (com limites e ganhos reduzidos). */
export interface OptionPreview {
  readonly hours: number;
  readonly deltas: Deltas;
}

/** Prévia de uma opção de evento: a mesma `applyOption` da regra, sem mudar nada. */
export function optionPreview(player: PreviewActor, option: EventOption): OptionPreview {
  const applied = applyOption(player, option);
  return { hours: applied.hours, deltas: applied.deltas };
}

// ---------- as mesmas prévias a partir da projeção (online: o cliente só tem a `GameView`) ----------

/**
 * Prévia da oferta para o jogador projetado, com o clima, a semana e a manchete da projeção. É a mesma conta de
 * `turnPreview` quando o projetado é o da vez. `null` quando a ação não existe.
 */
export function viewPreview(view: Pick<GameView, "player" | "weather" | "week" | "news">, placeId: string, actionId: string, jobId?: string, options: PreviewOptions = {}): ActionPreview | null {
  const offer = findOffer(placeId, actionId, jobId);
  return offer ? actionPreview(view.player, view.weather, offer, { week: view.week, news: view.news as NewsId | null, ...options }) : null;
}

/** Recusas da Banca que vêm antes da checagem do lugar a fechar (na ordem de `prankBlocker`). */
const afterPlace: readonly (PrankRejection | null)[] = ["debt_limit", "insufficient_money", "insufficient_hours", null];

/**
 * `prankPreview` lida da Banca da projeção (`view.prankShop`, com preço final e recusa por alvo e efeito). Sai igual à
 * prévia do estado para todo alvo da Banca. `null` fora da vez do projetado (sem Banca).
 */
export function viewPrankPreview(view: Pick<GameView, "player" | "prankShop">, target: number, effect: string, placeId?: string): DecisionPreview | null {
  const shop = view.prankShop;
  if (!shop) return null;
  const base = { hours: prankCounter.hours, bank: 0, debt: 0, stress: prankCounter.buyerStress };
  const def = prankById(effect);
  const wrongPlace = view.player.placeId !== prankCounter.placeId;
  const row = shop.targets.find((entry) => entry.target === target);
  const offer = row?.effects.find((entry) => entry.id === effect);
  // O preço sai mesmo com recusa (como em `prankPreview`); o próprio lugar não está na Banca e fica com 0.
  const cash = offer?.price ?? 0;
  if (wrongPlace || !def || !offer) return { ...base, cash, blocker: wrongPlace ? "wrong_place" : !def ? "unknown_prank" : "bad_target" };
  // A Banca confere Fechar lugar com o 1º lugar que pode ser fechado; aqui vale o lugar pedido.
  let blocker = offer.blocker;
  if (def.kind === "closePlace" && (afterPlace.includes(blocker) || blocker === "need_place" || blocker === "place_protected")) {
    const place = !placeId || !placeById(placeId) ? "need_place" : row!.places.includes(placeId) ? null : "place_protected";
    blocker = place ?? (afterPlace.includes(blocker) ? blocker : null);
  }
  return { ...base, cash, blocker };
}

/** `insurancePreview` lido da Banca da projeção. `null` fora da vez do projetado (sem Banca). */
export function viewInsurancePreview(view: Pick<GameView, "prankShop">): DecisionPreview | null {
  const shop = view.prankShop;
  return shop ? { hours: prankInsurance.hours, cash: shop.insurance.price, bank: 0, debt: 0, stress: 0, blocker: shop.insurance.blocker } : null;
}

/** Decidir a Multa-surpresa: pagar (mão, depois banco, o resto vira dívida até o teto) ou contestar (horas). */
export function finePreview(player: PreviewActor & Pick<GameState["players"][number], "prank" | "bank">, pay: boolean): DecisionPreview {
  const def = fineDef(player);
  const blocker = fineBlocker(player);
  if (!def) return { hours: 0, cash: 0, bank: 0, debt: 0, stress: 0, blocker };
  if (!pay) return { hours: Math.min(player.hours, def.contestHours ?? 0), cash: 0, bank: 0, debt: 0, stress: 0, blocker };
  const owed = def.amount ?? 0;
  const cash = Math.min(player.cash, owed);
  const bank = Math.min(player.bank, owed - cash);
  const room = Math.max(0, balance.bank.debtCap - player.debt);
  return { hours: 0, cash, bank, debt: Math.min(room, owed - cash - bank), stress: 0, blocker };
}
