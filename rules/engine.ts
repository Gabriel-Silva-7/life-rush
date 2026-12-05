import balance from "../content/balance.json";
import map from "../content/map.json";
import catalog from "../content/catalog.json";
import { findOffer, offerPrice, offers } from "./catalog";
import type { Offer } from "./catalog";
import { applyChange, placeById, places, withPlayer } from "./core";
import { applyOption, eventById, eventsVersion, optionBlocker } from "./events";
import { afterShift, jobById, jobsVersion, shiftPay } from "./jobs";
import { effectsFor, livesAt, offerHours, sleepLevel } from "./living";
import { assignObjectives } from "./objectives";
import { sleepLevels } from "./catalog";
import { passWeeks, spendCharge, travelModes, travelQuote } from "./travel";
import { beginWeek, closeWeek } from "./week";
import type {
  Action,
  ActionRejection,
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
  "placeId" | "hours" | "money" | "fridge" | "education" | "job" | "equipment" | "housing" | "transport" | "restBonus"
>;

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
  const stats = {
    money: balance.start.money,
    health: balance.start.health,
    education: balance.start.education,
    happiness: balance.start.happiness,
    stress: balance.start.stress,
  };
  const players: PlayerState[] = roster.map((entry, index) => ({
    ...stats,
    name: entry.name,
    kind: entry.kind as PlayerState["kind"],
    profile: entry.profile,
    placeId: balance.startPlaceId,
    hours: balance.hoursPerWeek,
    clothes: balance.start.clothes,
    fridge: balance.start.fridge,
    mealsThisWeek: 0,
    leisureThisWeek: 0,
    job: null,
    housing: { tier: balance.start.tier as PlayerState["housing"]["tier"], rentDueIn: balance.rent.everyWeeks },
    equipment: { ...balance.start.equipment },
    transport: { ...balance.start.transport },
    restBonus: null,
    tripLog: { now: noTrips, prev: noTrips },
    hospitalCount: 0,
    burnoutNext: false,
    hospitalNext: false,
    eliminated: false,
    debt: false,
    objective: { id: assigned.ids[index], revealed: false, done: false },
    pendingEvent: null,
    recentEvents: [],
    weekStart: stats,
    repeat: null,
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
    weather: "normal",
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
  const player = state.turn;
  const actor = state.players[player];
  const gate = turnGate(state, action.by);

  switch (action.type) {
    case "ChooseEvent":
      return chooseEvent(state, action.eventId, action.optionIndex, gate);
    case "EndWeek": {
      const reason = gate ?? (actor.pendingEvent ? "event_pending" : null);
      if (reason) return refuse(state, { type: "EndWeekRejected", player, reason });
      return endTurn(state);
    }
    case "Walk": {
      const reason = gate ?? (actor.pendingEvent ? "event_pending" : null);
      if (reason) return refuse(state, walkRefusal(player, action, reason));
      return walk(state, action);
    }
    case "DoAction": {
      const reason = gate ?? (actor.pendingEvent ? "event_pending" : null);
      if (reason) return refuse(state, { type: "ActionRejected", player, placeId: action.placeId, actionId: action.actionId, reason, ...(action.params ? { jobId: action.params.jobId } : {}) });
      return doAction(state, action.placeId, action.actionId, action.params?.jobId);
    }
  }
}

/** Chave da "mesma ação" para a regra de repetição: o `actionId` (descansar em casa e na cobertura é a mesma ação). */
export function repeatKey(action: Extract<Action, { type: "DoAction" }>): string {
  return `${action.actionId}${action.params?.jobId ? `:${action.params.jobId}` : ""}`;
}

function endTurn(state: GameState): StepResult {
  const events: GameEvent[] = [{ type: "TurnEnded", player: state.turn }];
  const next = state.turn + 1;
  if (next < state.players.length) {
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
  const quote = travelQuote(actor, state.weather, from, to, mode, action.pay);
  if (quote.blocker) return reject(quote.blocker);

  const bonus = actor.restBonus;
  const now = actor.tripLog.now;
  const next: PlayerState = {
    ...actor,
    placeId: to.id,
    hours: actor.hours - quote.hours,
    money: actor.money - quote.fare,
    transport: quote.ticketUsed ? { ...actor.transport, ticket: false } : actor.transport,
    restBonus: quote.sleepSaved > 0 && bonus ? spendCharge(bonus) : bonus,
    tripLog: {
      ...actor.tripLog,
      now: { trips: now.trips + 1, bus: now.bus + (mode === "bus" ? 1 : 0), hours: now.hours + quote.hours },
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
        ...(mode !== "foot" ? { mode, modeSaved: quote.modeSaved } : {}),
        ...(quote.fare > 0 ? { fare: quote.fare } : {}),
        ...(quote.ticketUsed ? { ticket: true as const } : {}),
        ...(quote.passUsed ? { pass: true as const } : {}),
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
      const quote = travelQuote(actor, state.weather, from, to, mode);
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
 * geladeira (`no_fridge`) → estoque → espaço → dinheiro → horas (já com o desconto do sono).
 */
export function offerBlocker(actor: Actor, offer: Offer): ActionRejection | null {
  if (actor.placeId !== offer.placeId) return "wrong_place";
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
  if (offer.resident && !livesAt(offer.placeId, housing)) return "not_resident";
  // Comprar comida ou cozinhar mexe no estoque: sem geladeira não há onde guardar.
  if (offer.fridge !== 0 && !equipment.fridge) return "no_fridge";
  if (offer.fridge < 0 && actor.fridge + offer.fridge < balance.limits.fridge.min) return "no_stock";
  if (offer.fridge > 0 && actor.fridge + offer.fridge > balance.limits.fridge.max) return "fridge_full";
  if (actor.money < offerPrice(offer)) return "insufficient_money";
  if (actor.hours < offerHours(actor, offer)) return "insufficient_hours";
  return null;
}

/** `DoAction` legais do jogador ativo agora (sem viagens nem encerrar o turno). */
export function legalDoActions(state: GameState): readonly Action[] {
  if (state.phase === "ended") return [];
  const actor = state.players[state.turn];
  if (actor.pendingEvent) return [];
  return offers
    .filter((offer) => offerBlocker(actor, offer) === null)
    .map((offer): Action =>
      offer.kind === "apply" && offer.job
        ? { type: "DoAction", placeId: offer.placeId, actionId: offer.actionId, params: { jobId: offer.job } }
        : { type: "DoAction", placeId: offer.placeId, actionId: offer.actionId },
    );
}

/** Ações legais do jogador ativo agora: respostas do evento pendente, ou ações do lugar, caminhadas e encerrar o turno. */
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
  const list: Action[] = [...legalDoActions(state)];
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
  const reason = offerBlocker(actor, offer);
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
    money: income - offerPrice(offer),
    effects: effectsFor(actor, offer),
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
    restBonus,
    equipment: offer.unlock ? { ...actor.equipment, [offer.unlock]: true } : actor.equipment,
    // Mudar de moradia troca só o patamar: `rentDueIn` segue o relógio do aluguel (o próximo aluguel já cobra o novo patamar).
    housing: offer.moves ? { ...actor.housing, tier: offer.moves } : actor.housing,
    transport: offer.vehicle
      ? { ...actor.transport, [offer.vehicle]: true }
      : offer.ticket
        ? { ...actor.transport, ticket: true }
        : offer.pass
          ? { ...actor.transport, pass: passWeeks }
          : actor.transport,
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
  };
  return { state: withPlayer(state, player, next), events: [event] };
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

  const applied = applyOption(actor, option);
  return {
    state: withPlayer(state, player, { ...applied.player, pendingEvent: null }),
    events: [{ type: "EventChosen", player, eventId, optionIndex, hours: applied.hours, deltas: applied.deltas }],
  };
}
