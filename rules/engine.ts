import balance from "../content/balance.json";
import map from "../content/map.json";
import catalog from "../content/catalog.json";
import { findOffer, offerCost, offers } from "./catalog";
import type { Offer } from "./catalog";
import { applyBank, atDebtCap, bankBlocker, bankMax, bankOps } from "./bank";
import { applyChange, placeById, places, withPlayer } from "./core";
import { applyOption, drawRisk, eventById, eventsVersion, optionBlocker } from "./events";
import { afterShift, jobById, jobsVersion, shiftPay } from "./jobs";
import { effectsFor, livesAt, nextLeisureUses, offerHours, sleepLevel, usableEquipment } from "./living";
import { newsClosed } from "./news";
import type { NewsId } from "./news";
import { assignObjectives } from "./objectives";
import { adoptPet, careForPet, emptyPet, petAfterFootTrip, petCarePlaces, petShopOpen } from "./pets";
import { assignRoles, roleBlocker, trackAction, trackEvent } from "./roles";
import { buyInsurance, buyPrank, emptyPrank, fineBlocker, insuranceBlocker, legalPrankActions, prankAfterWalk, prankBlocker, resolveFine } from "./sabotage";
import { sleepLevels } from "./catalog";
import { closedPlaceFor, passWeeks, prankAfterTrip, spendCharge, travelModes, travelQuote } from "./travel";
import { forgiveArrears, newHousing, payArrears, rentPayable } from "./rent";
import { nextInOrder, rotationOrder } from "./turnOrder";
import { beginWeek, closeWeek } from "./week";
import { drawPortraits } from "./portraits";
import type {
  Action,
  ActionRejection,
  BankOp,
  PrankId,
  RoleId,
  EventRejection,
  GameEvent,
  GameState,
  PlayerState,
  SleepLevel,
  StepResult,
  TurnRejection,
  WalkRejection,
} from "./types";

/** O que as regras precisam saber de quem age (a vista usa o mesmo tipo com o jogador projetado). */
export type Actor = Pick<
  PlayerState,
  | "placeId" | "hours" | "cash" | "debt" | "fridge" | "education" | "job" | "equipment" | "housing" | "transport" | "restBonus"
  | "renegotiations" | "gigsThisWeek" | "pet" | "prank"
>;

/** Limites da renegociação de dívida. */
const renegotiation = balance.bank.renegotiation;

const noTrips = { trips: 0, bus: 0, hours: 0 };

/** Quem ocupa um lugar da partida: nome, humano ou bot e, nos bots, o perfil (`null` no humano). */
export interface Seat {
  readonly name: string;
  readonly kind: PlayerState["kind"];
  readonly profile: string | null;
}

/**
 * Partida nova. Sem `seats`, a partida solo de sempre (`balance.solo.players`); com `seats` (hot-seat), os mesmos
 * lugares com outros nomes, humanos e perfis. Os lugares NUNCA mudam as regras nem o RNG: o sorteio dos objetivos e
 * a abertura da semana 1 gastam as mesmas amostras de sempre, então a mesma semente dá o mesmo clima, eventos e
 * objetivos em qualquer configuração.
 */
export function newGame(seed: number, seats: readonly Seat[] = balance.solo.players as readonly Seat[]): GameState {
  const roster = seats;
  const assigned = assignObjectives(seed >>> 0, roster.length);
  // Os papéis vêm de um fluxo próprio da semente: não gastam amostra do RNG principal.
  const roles = assignRoles(seed >>> 0, roster.map((entry) => ({ kind: entry.kind, profile: entry.profile })));
  const stats = {
    health: balance.start.health,
    education: balance.start.education,
    happiness: balance.start.happiness,
    stress: balance.start.stress,
  };
  // Retratos: fluxo próprio da semente, não gasta amostra do RNG principal.
  const portraitOf = drawPortraits(seed >>> 0, roster.length);
  const players: PlayerState[] = roster.map((entry, index) => ({
    ...stats,
    cash: balance.start.cash,
    bank: balance.start.bank,
    debt: balance.start.debt,
    bankVisitPaid: false,
    name: entry.name,
    portraitId: portraitOf[index],
    kind: entry.kind as PlayerState["kind"],
    profile: entry.profile,
    placeId: balance.startPlaceId,
    hours: balance.hoursPerWeek,
    clothes: balance.start.clothes,
    fridge: balance.start.fridge,
    mealsThisWeek: 0,
    leisureThisWeek: 0,
    leisureUses: {},
    job: null,
    housing: newHousing(balance.start.tier as PlayerState["housing"]["tier"]),
    equipment: { ...balance.start.equipment },
    transport: { ...balance.start.transport },
    restBonus: null,
    tripLog: { now: noTrips, prev: noTrips },
    hospitalCount: 0,
    renegotiations: 0,
    interestFreeWeeks: 0,
    gigsThisWeek: 0,
    rentOnTime: 0,
    burnoutNext: false,
    hospitalNext: false,
    eliminated: false,
    objective: { id: assigned.ids[index], revealed: false, done: false },
    pendingEvent: null,
    recentEvents: [],
    weekStart: { ...stats, money: balance.start.cash + balance.start.bank - balance.start.debt },
    repeat: null,
    role: roles[index],
    pet: emptyPet(),
    prank: emptyPrank(),
  }));
  const initial: GameState = {
    contentVersion: {
      balance: balance.version,
      map: map.version,
      catalog: catalog.version,
      events: eventsVersion,
      jobs: jobsVersion,
    },
    rngState: assigned.rngState,
    week: 1,
    phase: "playing",
    turn: 0,
    order: rotationOrder(1, players.length),
    weather: "normal",
    news: null,
    players,
    lastSummary: null,
    result: null,
  };
  return beginWeek(initial, 1).state;
}

/** Recusa idempotente: o mesmo objeto de estado, só com o evento de recusa. */
const refuse = (state: GameState, event: GameEvent): StepResult => ({ state, events: [event] });

function turnGate(state: GameState, by: number | undefined): TurnRejection | null {
  if (state.phase === "ended") return "game_over";
  if (by !== undefined && by !== state.turn) return "not_your_turn";
  return null;
}

/**
 * Uma única regra de ação para humano e bots: age sempre o jogador do turno (`state.turn`). `by` opcional recusa
 * ações de quem não é o ativo. Toda recusa devolve o mesmo objeto `state`.
 */
export function step(state: GameState, action: Action): StepResult {
  return autoEndWeek(state, action, stepRaw(state, action));
}

/** Jogadas que gastam (ou podem gastar) horas: depois delas a semana pode encerrar sozinha. */
const SPENDS_TIME: ReadonlySet<Action["type"]> = new Set(["DoAction", "Walk", "Bank", "Prank", "BuyInsurance", "ResolveFine", "ChooseEvent"]);

/**
 * Acima disto sempre sobra alguma ação que cabe (o passeio na praça é grátis, de 1 h, e a ida a pé até ela, com chuva e
 * pegadinha, nunca passa de 6 h): a conta completa de `weekHasRoom` só roda nas últimas horas da semana.
 */
const ROOM_SURE_HOURS = 8;

/**
 * Ainda cabe alguma ação nesta semana: uma oferta do catálogo que as regras aceitariam (dinheiro, emprego, moradia…)
 * e cuja ida a pé mais a ação cabem nas horas que restam. Sem horas, nada cabe.
 */
export function weekHasRoom(actor: Actor & { readonly hours: number; readonly tripLog?: PlayerState["tripLog"]; readonly pet?: PlayerState["pet"] }, weather: GameState["weather"], news: NewsId | null, week: number): boolean {
  if (actor.hours <= 0) return false;
  if (actor.hours >= ROOM_SURE_HOURS) return true;
  const from = placeById(actor.placeId);
  if (!from) return false;
  return offers.some((offer) => {
    const to = placeById(offer.placeId);
    if (!to) return false;
    if (offerBlocker({ ...actor, placeId: offer.placeId, hours: 99 }, offer, week, news) !== null) return false;
    let walk = 0;
    if (from.id !== to.id) {
      const quote = travelQuote(actor, weather, from, to, "foot", undefined, news);
      if (quote.blocker !== null && quote.blocker !== "insufficient_hours") return false;
      walk = quote.hours;
    }
    return walk + offerHours(actor, offer) <= actor.hours;
  });
}

/**
 * Semana cheia: depois de uma jogada aceita que gasta horas, se o jogador ficou com 0 h ou nenhuma ação cabe nas horas
 * que restam, a semana dele encerra sozinha (`TurnEnded` com `auto`). Vale para humanos, bots e o harness.
 */
function autoEndWeek(before: GameState, action: Action, result: StepResult): StepResult {
  if (!SPENDS_TIME.has(action.type) || result.state === before) return result;
  const state = result.state;
  if (state.phase !== "playing" || state.turn !== before.turn || state.week !== before.week) return result;
  const actor = state.players[state.turn];
  if (actor.pendingEvent || actor.prank.fineDue) return result;
  if (weekHasRoom(actor, state.weather, state.news, state.week)) return result;
  const ended = endTurn(state, true);
  return { state: ended.state, events: [...result.events, ...ended.events] };
}

/** A mesma jogada de `step`, sem o encerramento automático da semana (para avaliar candidatos sem passar a vez). */
export function stepRaw(state: GameState, action: Action): StepResult {
  const player = state.turn;
  const actor = state.players[player];
  const gate = turnGate(state, action.by);
  // Evento pessoal ou Multa-surpresa sem resposta: o turno espera a decisão.
  const waiting = actor.pendingEvent !== null || actor.prank.fineDue;

  switch (action.type) {
    case "ChooseEvent":
      return chooseEvent(state, action.eventId, action.optionIndex, gate);
    case "CloseRentNotice": {
      // Fecha uma carta por vez: primeiro a do despejo, depois a do aluguel.
      const { evictionCard, rentNotice } = actor.housing;
      const reason = gate ?? (evictionCard || rentNotice ? null : "no_notice");
      if (reason) return refuse(state, { type: "RentNoticeRejected", player, reason });
      const housing = evictionCard ? { ...actor.housing, evictionCard: false } : { ...actor.housing, rentNotice: false };
      return {
        state: withPlayer(state, player, { ...actor, housing }),
        events: [{ type: "RentNoticeClosed", player }],
      };
    }
    case "EndWeek": {
      const reason = gate ?? (waiting ? "event_pending" : null);
      if (reason) return refuse(state, { type: "EndWeekRejected", player, reason });
      return endTurn(state);
    }
    case "ChooseRole": {
      const reason = gate ?? roleBlocker(actor.role, action.roleId);
      if (reason) return refuse(state, { type: "RoleRejected", player, roleId: action.roleId, reason });
      const roleId = action.roleId as RoleId;
      return { state: withPlayer(state, player, { ...actor, role: { ...actor.role, id: roleId } }), events: [{ type: "RoleChosen", player, roleId }] };
    }
    case "Walk": {
      const reason = gate ?? (waiting ? "event_pending" : null);
      if (reason) return refuse(state, walkRefusal(player, action, reason));
      return walk(state, action);
    }
    case "Bank": {
      const reason = gate ?? (waiting ? "event_pending" : null);
      if (reason) return refuse(state, { type: "BankRejected", player, op: action.op, amount: action.amount, reason });
      return bank(state, action.op, action.amount);
    }
    case "DoAction": {
      const reason = gate ?? (waiting ? "event_pending" : null);
      if (reason) return refuse(state, { type: "ActionRejected", player, placeId: action.placeId, actionId: action.actionId, reason, ...(action.params ? { jobId: action.params.jobId } : {}) });
      return doAction(state, action.placeId, action.actionId, action.params?.jobId);
    }
    case "Prank": {
      const reason = gate ?? (waiting ? "event_pending" : null) ?? prankBlocker(state, player, action.target, action.effect, action.placeId);
      if (reason) {
        return refuse(state, { type: "PrankRejected", player, target: action.target, effect: action.effect, reason, ...(action.placeId ? { placeId: action.placeId } : {}) });
      }
      return buyPrank(state, player, action.target, action.effect as PrankId, action.placeId);
    }
    case "BuyInsurance": {
      const reason = gate ?? (waiting ? "event_pending" : null) ?? insuranceBlocker(state, player);
      if (reason) return refuse(state, { type: "InsuranceRejected", player, reason });
      return buyInsurance(state, player);
    }
    case "ResolveFine": {
      const reason = gate ?? (actor.pendingEvent ? "event_pending" : null) ?? fineBlocker(actor);
      if (reason) return refuse(state, { type: "FineRejected", player, reason });
      const done = resolveFine(actor, action.pay === true);
      return { state: withPlayer(state, player, done.player), events: [{ type: "FineResolved", player, paid: done.paid, hours: done.hours }] };
    }
    case "DismissPranks": {
      // Só apaga as cartas já mostradas; nunca recusa nem gasta nada (dispensar duas vezes não muda nada).
      if (gate || actor.prank.notices.length === 0) return { state, events: [] };
      return { state: withPlayer(state, player, { ...actor, prank: { ...actor.prank, notices: [] } }), events: [{ type: "PranksDismissed", player }] };
    }
  }
}

/** Chave da "mesma ação" para a regra de repetição: o `actionId` (descansar em casa e na cobertura é a mesma ação). */
export function repeatKey(action: Extract<Action, { type: "DoAction" }>): string {
  return `${action.actionId}${action.params?.jobId ? `:${action.params.jobId}` : ""}`;
}

function endTurn(state: GameState, auto = false): StepResult {
  const events: GameEvent[] = [{ type: "TurnEnded", player: state.turn, ...(auto ? { auto: true as const } : {}) }];
  const next = nextInOrder(state.order, state.turn);
  if (next !== null) {
    events.push({ type: "TurnStarted", player: next });
    return { state: { ...state, turn: next }, events };
  }
  const closed = closeWeek(state);
  return { state: closed.state, events: [...events, ...closed.events] };
}

/** Recusa de viagem: leva o modo e o pagamento pedidos só quando não eram o padrão (a pé, sem `pay`). */
function walkRefusal(player: number, action: Extract<Action, { type: "Walk" }>, reason: WalkRejection): GameEvent {
  return {
    type: "WalkRejected",
    player,
    to: action.to,
    reason,
    ...(action.mode !== undefined && action.mode !== "foot" ? { mode: action.mode } : {}),
    ...(action.pay !== undefined ? { pay: action.pay } : {}),
  };
}

function walk(state: GameState, action: Extract<Action, { type: "Walk" }>): StepResult {
  const player = state.turn;
  const actor = state.players[player];
  const reject = (reason: WalkRejection) => refuse(state, walkRefusal(player, action, reason));
  const to = placeById(action.to);
  if (!to) return reject("unknown_destination");
  if (actor.placeId === to.id) return reject("same_place");
  const from = placeById(actor.placeId);
  if (!from) throw new Error(`Lugar atual desconhecido: ${actor.placeId}`);

  // Uma única conta (modo → clima a pé → sono → pagamento → horas): recusa sem mudar nada, ou cobra exatamente isto.
  const mode = action.mode ?? "foot";
  const quote = travelQuote(actor, state.weather, from, to, mode, action.pay, state.news);
  if (quote.blocker) return reject(quote.blocker);

  const bonus = actor.restBonus;
  const now = actor.tripLog.now;
  const next: PlayerState = {
    ...actor,
    placeId: to.id,
    // Sair do lugar encerra a visita ao banco: a próxima operação lá volta a custar as horas da visita.
    bankVisitPaid: false,
    hours: actor.hours - quote.hours,
    cash: actor.cash - quote.fare,
    transport: quote.ticketUsed ? { ...actor.transport, ticket: false } : actor.transport,
    pet: quote.firstFoot ? petAfterFootTrip(actor.pet) : actor.pet,
    prank: quote.sameBuilding
      ? actor.prank
      : prankAfterWalk(actor.prank, to.id, quote.prankHours, actor.prank.active ? prankAfterTrip(actor.prank.active, quote.prankHours) : null),
    restBonus: quote.sleepSaved > 0 && bonus ? spendCharge(bonus) : bonus,
    // Subir ou descer no mesmo prédio não é uma viagem: não entra na conta de viagens que os bots usam.
    tripLog: quote.sameBuilding
      ? actor.tripLog
      : {
          ...actor.tripLog,
          now: { trips: now.trips + 1, bus: now.bus + (mode === "bus" ? 1 : 0), hours: now.hours + quote.hours, ...(quote.weatherHours > 0 || now.rain ? { rain: (now.rain ?? 0) + quote.weatherHours } : {}) },
        },
  };
  return {
    state: withPlayer(state, player, next),
    events: [
      {
        type: "Walked",
        player,
        from: from.id,
        to: to.id,
        hours: quote.hours,
        ...(quote.sleepSaved > 0 ? { saved: quote.sleepSaved } : {}),
        ...(quote.fast ? { fast: true } : {}),
        ...(quote.sameBuilding ? { sameBuilding: true as const } : {}),
        ...(mode !== "foot" ? { mode, modeSaved: quote.modeSaved } : {}),
        ...(quote.fare > 0 ? { fare: quote.fare } : {}),
        ...(quote.ticketUsed ? { ticket: true as const } : {}),
        ...(quote.passUsed ? { pass: true as const } : {}),
        ...(quote.petSaved > 0 ? { petSaved: quote.petSaved } : {}),
        ...(quote.prankHours > 0 ? { prankHours: quote.prankHours } : {}),
      },
    ],
  };
}

/** Viagens legais agora: cada destino com cada modo que a regra aceita (a pé sempre que as horas dão). */
export function legalWalks(state: GameState): readonly Action[] {
  if (state.phase === "ended") return [];
  const actor = state.players[state.turn];
  const from = placeById(actor.placeId);
  if (!from) return [];
  const walks: Action[] = [];
  for (const to of places) {
    for (const mode of travelModes) {
      const quote = travelQuote(actor, state.weather, from, to, mode, undefined, state.news);
      if (quote.blocker === null) {
        walks.push(mode === "foot" ? { type: "Walk", to: to.id } : { type: "Walk", to: to.id, mode, ...(quote.payment ? { pay: quote.payment } : {}) });
      }
    }
  }
  return walks;
}

/**
 * Por que a oferta não pode ser feita agora (ou `null` se pode). Ordem fixa de verificação, igual na interface:
 * lugar → vaga/candidatura → compra ou mudança já feita (`already_owned`, `pass_active`) → moradia (`not_resident`) →
 * aluguel (`rent_not_due`, `rent_paid`) → limite da semana (`weekly_limit`) → renegociação (`already_renegotiated`,
 * `no_debt`) → geladeira (`no_fridge`, com os itens bloqueados no despejo) → estoque → espaço → dívida no teto
 * (`debt_limit`) → dinheiro em mão → horas (já com o desconto do sono). Lugar fechado (`place_closed`), pela pegadinha
 * ou pela manchete da semana (`news`), vem logo depois do lugar e nunca fecha o obrigatório. Pets: compra com pet
 * (`already_owned`) → depois da semana-limite (`pet_closed`, só com `week`); cuidado fora de casa (`not_resident`) → sem
 * pet (`no_pet`) → já cuidado na semana (`pet_cared`). O preço já leva a manchete da semana.
 */
export function offerBlocker(actor: Actor, offer: Offer, week?: number, news: NewsId | null = null): ActionRejection | null {
  if (actor.placeId !== offer.placeId) return "wrong_place";
  // Lugar fechado pela pegadinha ou pela manchete: nada se faz ali, menos o obrigatório (o trabalho do próprio jogador
  // nunca fecha pela pegadinha).
  if ((closedPlaceFor(actor) === offer.placeId || newsClosed(news, offer.placeId)) && !isMandatory(offer)) return "place_closed";
  if (offer.kind === "work" && actor.job?.jobId !== offer.job) return "no_job";
  if (offer.kind === "apply") {
    if (actor.job?.jobId === offer.job) return "already_employed";
    if (actor.education < (jobById(offer.job ?? "")?.minEducation ?? 0)) return "education_required";
  }
  const { equipment, housing, transport } = actor;
  if (offer.unlock && equipment[offer.unlock]) return "already_owned";
  if (offer.vehicle && transport[offer.vehicle]) return "already_owned";
  if (offer.ticket && transport.ticket) return "already_owned";
  // Passe: um por vez, sem empilhar. Na última semana de validade renovar é permitido e reinicia a duração.
  if (offer.pass && transport.pass >= 2) return "pass_active";
  if (offer.moves && housing.tier === offer.moves) return "already_owned";
  if (offer.pet) {
    if (actor.pet.id !== null) return "already_owned";
    if (week !== undefined && !petShopOpen(week)) return "pet_closed";
  }
  if (offer.petCare) {
    if (!petCarePlaces(actor).includes(offer.placeId)) return "not_resident";
    if (actor.pet.id === null) return "no_pet";
    if (actor.pet.cared) return "pet_cared";
  }
  const price = offerCost(actor, offer, news);
  if (offer.resident && !livesAt(offer.placeId, housing)) return "not_resident";
  if (offer.rent && !rentPayable(housing)) return housing.rentPaid ? "rent_paid" : "rent_not_due";
  if (offer.perWeek !== undefined && actor.gigsThisWeek >= offer.perWeek) return "weekly_limit";
  if (offer.renegotiate) {
    if (actor.renegotiations >= renegotiation.perGame) return "already_renegotiated";
    if (actor.debt <= 0) return "no_debt";
  }
  // Comprar comida ou cozinhar mexe no estoque: sem geladeira (ou com ela bloqueada no despejo) não há onde guardar.
  if (offer.fridge !== 0 && !usableEquipment(actor).fridge) return "no_fridge";
  if (offer.fridge < 0 && actor.fridge + offer.fridge < balance.limits.fridge.min) return "no_stock";
  if (offer.fridge > 0 && actor.fridge + offer.fridge > balance.limits.fridge.max) return "fridge_full";
  // Compras saem da mão. Com a dívida no teto só se compra comida (e se pagam dívida e aluguel, que não são compras).
  if (price > 0 && atDebtCap(actor) && !isFood(offer) && !offer.rent) return "debt_limit";
  if (actor.cash < price) return "insufficient_money";
  if (actor.hours < offerHours(actor, offer)) return "insufficient_hours";
  return null;
}

/**
 * Ação que nenhuma pegadinha bloqueia: comer, dormir, pagar o aluguel e o descanso grátis da praça (`freeRest`).
 */
export function isMandatory(offer: Pick<Offer, "meals" | "fridge" | "sleeps" | "rent" | "freeRest">): boolean {
  return isFood(offer) || Boolean(offer.sleeps) || Boolean(offer.rent) || Boolean(offer.freeRest);
}

/** Comida: refeição pronta (`meals`) ou cesta para a geladeira (`fridge` positivo). Única compra livre com a dívida no teto. */
export function isFood(offer: Pick<Offer, "meals" | "fridge">): boolean {
  return offer.meals > 0 || offer.fridge > 0;
}

/** `DoAction` legais do jogador ativo agora (sem viagens nem encerrar o turno). */
export function legalDoActions(state: GameState): readonly Action[] {
  if (state.phase === "ended") return [];
  const actor = state.players[state.turn];
  if (actor.pendingEvent || actor.prank.fineDue) return [];
  return offers
    .filter((offer) => offerBlocker(actor, offer, state.week, state.news) === null)
    .map((offer): Action =>
      offer.kind === "apply" && offer.job
        ? { type: "DoAction", placeId: offer.placeId, actionId: offer.actionId, params: { jobId: offer.job } }
        : { type: "DoAction", placeId: offer.placeId, actionId: offer.actionId },
    );
}

/**
 * Operações de banco legais agora: uma `Bank` por operação possível, com o maior valor que ela aceita. As regras aceitam
 * qualquer valor inteiro de 1 até esse máximo; a lista só diz quais operações cabem.
 */
export function legalBankActions(state: GameState): readonly Action[] {
  if (state.phase === "ended") return [];
  const actor = state.players[state.turn];
  if (actor.pendingEvent || actor.prank.fineDue) return [];
  return bankOps.flatMap((op): Action[] => {
    const amount = bankMax(actor, op);
    return amount > 0 && bankBlocker(actor, op, amount) === null ? [{ type: "Bank", op, amount }] : [];
  });
}

/**
 * Ações legais do jogador ativo agora: respostas do evento pendente, a decisão da Multa-surpresa, ou ações do lugar,
 * banco, compras da Banca do Zoeiro (só nela), caminhadas e encerrar o turno.
 */
export function legalActions(state: GameState): readonly Action[] {
  if (state.phase === "ended") return [];
  const actor = state.players[state.turn];
  if (actor.pendingEvent) {
    const event = eventById(actor.pendingEvent);
    if (!event) return [];
    return event.options.flatMap((option, optionIndex): Action[] =>
      optionBlocker(actor, option) === null ? [{ type: "ChooseEvent", eventId: event.id, optionIndex }] : [],
    );
  }
  if (actor.prank.fineDue) return [{ type: "ResolveFine", pay: true }, { type: "ResolveFine", pay: false }];
  const list: Action[] = [...legalDoActions(state), ...legalBankActions(state), ...legalPrankActions(state)];
  list.push(...legalWalks(state));
  list.push({ type: "EndWeek" });
  return list;
}

function doAction(state: GameState, placeId: string, actionId: string, jobId: string | undefined): StepResult {
  const player = state.turn;
  const actor = state.players[player];
  const reject = (reason: ActionRejection) => refuse(state, { type: "ActionRejected", player, placeId, actionId, reason, ...(jobId ? { jobId } : {}) });
  const offer = findOffer(placeId, actionId, jobId);
  if (!offer) return reject("unknown_action");
  const reason = offerBlocker(actor, offer, state.week, state.news);
  if (reason) return reject(reason);

  let income = 0;
  let job = actor.job;
  let promoted: boolean | undefined;
  if (offer.kind === "work" && job) {
    // Renda = salário × horas-base: o desconto do sono encurta o turno, mas não o pagamento.
    income = shiftPay(job, offer.hours);
    const result = afterShift(job);
    job = result.job;
    promoted = result.promotedNow || undefined;
  } else if (offer.kind === "apply" && offer.job) {
    job = { jobId: offer.job, xp: 0, promoted: false };
  }

  // Bônus de tempo: descansar o renova (sem acumular) e nunca o usa; outra ação só gasta carga se o desconto vale.
  const hours = offerHours(actor, offer);
  const saved = offer.hours - hours;
  let restBonus = actor.restBonus;
  let sleep: { level: SleepLevel; charges: number } | undefined;
  if (offer.sleeps) {
    const level = sleepLevel(actor);
    const saving = sleepLevels[level].saving;
    restBonus = saving && level !== "mattress" ? { level, charges: saving.charges } : null;
    sleep = { level, charges: restBonus?.charges ?? 0 };
  } else if (saved > 0 && restBonus) {
    restBonus = spendCharge(restBonus);
  }

  const applied = applyChange(actor, {
    hours,
    money: income + (offer.pay ?? 0) - offerCost(actor, offer, state.news),
    effects: effectsFor(actor, offer, state.news),
    fridge: offer.fridge,
    meals: offer.meals,
    leisure: offer.leisure,
  });
  const key = repeatKey({ type: "DoAction", placeId, actionId, ...(offer.kind === "apply" && offer.job ? { params: { jobId: offer.job } } : {}) });
  const repeat = actor.repeat?.key === key ? { key, count: actor.repeat.count + 1 } : { key, count: 1 };
  const next: PlayerState = {
    ...applied.player,
    job,
    repeat,
    leisureUses: nextLeisureUses(actor, offer),
    role: trackAction(actor.role, actionId, offer.kind === "work" && offer.job ? offer.job : null),
    restBonus,
    equipment: offer.unlock ? { ...actor.equipment, [offer.unlock]: true } : actor.equipment,
    // Mudar de moradia troca só o patamar: `rentDueIn` segue o relógio do aluguel (o próximo aluguel já cobra o novo patamar).
    housing: offer.moves
      ? { ...actor.housing, tier: offer.moves }
      : offer.rent
        ? { ...actor.housing, rentPaid: true }
        : offer.renegotiate
          ? forgiveArrears(actor.housing)
          : actor.housing,
    gigsThisWeek: offer.perWeek !== undefined ? actor.gigsThisWeek + 1 : actor.gigsThisWeek,
    renegotiations: offer.renegotiate ? actor.renegotiations + 1 : actor.renegotiations,
    interestFreeWeeks: offer.renegotiate ? renegotiation.freezeWeeks : actor.interestFreeWeeks,
    transport: offer.vehicle
      ? { ...actor.transport, [offer.vehicle]: true }
      : offer.ticket
        ? { ...actor.transport, ticket: true }
        : offer.pass
          ? { ...actor.transport, pass: passWeeks }
          : actor.transport,
    pet: offer.pet ? adoptPet(actor.pet, offer.pet, state.week) : offer.petCare ? careForPet(actor.pet) : actor.pet,
  };
  const event: GameEvent = {
    type: "ActionDone",
    player,
    placeId,
    actionId,
    hours,
    deltas: applied.deltas,
    ...(offer.job ? { jobId: offer.job } : {}),
    ...(promoted ? { promoted } : {}),
    ...(saved > 0 ? { saved } : {}),
    ...(offer.unlock ? { unlocked: offer.unlock } : {}),
    ...(offer.moves ? { moved: offer.moves } : {}),
    ...(offer.vehicle ? { vehicle: offer.vehicle } : {}),
    ...(offer.ticket ? { ticket: true as const } : {}),
    ...(offer.pass ? { pass: passWeeks } : {}),
    ...(sleep ? { sleep } : {}),
    ...(offer.pet ? { pet: offer.pet } : {}),
    ...(offer.petCare ? { petCared: true as const } : {}),
  };
  return { state: withPlayer(state, player, next), events: [event] };
}

/** Operação no banco: uma regra só, para humano e bots. Recusa sem mudar nada; aceita, cobra as horas e move o dinheiro. */
function bank(state: GameState, op: BankOp, amount: number): StepResult {
  const player = state.turn;
  const actor = state.players[player];
  const reason = bankBlocker(actor, op, amount);
  if (reason) return refuse(state, { type: "BankRejected", player, op, amount, reason });
  const paid = applyBank(actor, op, amount);
  // Pagar dívida abate primeiro o aluguel em aberto (quitado, o aviso cai e o despejado volta para casa).
  const next = op === "repay" ? payArrears(paid, amount) : paid;
  return {
    state: withPlayer(state, player, next),
    events: [{ type: "BankDone", player, op, amount, hours: actor.hours - next.hours, cash: next.cash, bank: next.bank, debt: next.debt }],
  };
}

function chooseEvent(state: GameState, eventId: string, optionIndex: number, gate: TurnRejection | null): StepResult {
  const player = state.turn;
  const actor = state.players[player];
  const reject = (reason: EventRejection) => refuse(state, { type: "EventRejected", player, eventId, optionIndex, reason });
  if (gate === "game_over" || gate === "not_your_turn") return reject(gate);
  const event = actor.pendingEvent === eventId ? eventById(eventId) : undefined;
  if (!event) return reject("no_event");
  const option = Number.isInteger(optionIndex) ? event.options[optionIndex] : undefined;
  if (!option) return reject("unknown_option");
  const blocked = optionBlocker(actor, option);
  if (blocked) return reject(blocked);

  // Opção com sorteio: uma amostra do PRNG do jogo decide o desfecho (a mesma semente dá o mesmo resultado).
  const draw = option.risk ? drawRisk(state.rngState, option.risk) : null;
  const applied = applyOption(actor, option, draw?.lucky ?? true);
  const next = withPlayer(state, player, { ...applied.player, pendingEvent: null, role: trackEvent(actor.role, option.social === true) });
  return {
    state: draw ? { ...next, rngState: draw.rngState } : next,
    events: [{ type: "EventChosen", player, eventId, optionIndex, hours: applied.hours, deltas: applied.deltas, ...(draw ? { lucky: draw.lucky } : {}) }],
  };
}
