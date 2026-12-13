import { defaultWeeks, weekInChapter } from "./duration";
import balance from "../content/balance.json";
import online from "../content/online.json";
import scoring from "../content/scoring.json";
import { bankBlocker, bankHours, bankMax, bankPlaceId, bankVisitHours } from "./bank";
import { findOffer, isFood, offerCost, offerPrice, offers } from "./catalog";
import type { Offer } from "./catalog";
import { placeById, walkCost } from "./core";
import { rentOf, rentPayable } from "./rent";
import { legalActions, legalDoActions, legalWalks, offerBlocker, repeatKey, step, stepRaw } from "./engine";
import { eventById, previewOption } from "./events";
import { jobById, shiftHours, wageOf } from "./jobs";
import { offerHours } from "./living";
import { objectiveTarget } from "./objectives";
import { botPetChoice, botWantsCare, botWantsPet, petBots, petBuy, petCarePlaces } from "./pets";
import { botRoleChoice, isPreferredRole, jobsDone, roleById, rolePoints } from "./roles";
import { botPaysFine, botPrankPlan, botWantsInsurance, insuranceBlocker, prankBlocker, prankCounter, prankInsurance } from "./sabotage";
import { drawBelow } from "./rng";
import { busFare, passWeeks } from "./travel";
import type { Action, Deltas, GameEvent, GameState, PlayerState, StepResult } from "./types";

type Weights = Readonly<Record<"money" | "health" | "education" | "happiness" | "stress", number>>;

/** Pesos base de uma estratégia (×10), no mesmo formato dos perfis do conteúdo. */
export type BotWeights = Weights;

const config = balance.bots;
const bankConfig = balance.bank.bots;
const profiles = config.profiles as unknown as Readonly<Record<string, Weights>>;

/** Variações de comportamento do bot (para comparar estratégias; o jogo usa sempre o padrão). */
export interface BotOptions {
  /** Falso: o bot nunca deposita (segue pagando dívida e pegando empréstimo para comida). Padrão: verdadeiro. */
  readonly deposit?: boolean;
  /** Falso: o bot nunca compra pet (o par de controle do harness). Padrão: verdadeiro. */
  readonly pets?: boolean;
  /**
   * Chave das tabelas dos bots (pets, pegadinhas e empréstimo) no lugar do perfil (estratégias do harness sem perfil do
   * conteúdo).
   */
  readonly petProfile?: string | null;
  /** Falso: o bot nunca compra pegadinha nem seguro (a linha de base sem sabotagem). Padrão: verdadeiro. */
  readonly pranks?: boolean;
}

export interface BotChoice {
  readonly action: Action;
  /** PRNG depois da decisão (o ε gasta uma amostra só quando há ≥ 2 candidatos positivos). */
  readonly rngState: number;
}

interface Candidate {
  /** Primeiro passo: caminhar até o lugar ou fazer a ação aqui. */
  readonly first: Action;
  /** O que se faz no fim (a ação do catálogo). */
  readonly key: string;
  readonly deltas: Deltas;
  /** Horas de caminhada + horas da ação. */
  readonly hours: number;
  readonly score: number;
  readonly order: number;
}

/** Pesos do perfil (×10), com os ajustes de objetivo e estresse de fim de jogo. */
export function weightsFor(player: PlayerState, week: number, profileOverride?: string, weeks = defaultWeeks): Weights {
  const profile = profileOverride ?? player.profile;
  const base = profile ? profiles[profile] : undefined;
  if (!base) throw new Error(`Perfil de bot desconhecido: ${String(profile)}`);
  return adjustWeights(base, player, week, profile, weeks);
}

/**
 * Peso extra do papel (×10): só quando o papel não é o preferido do perfil (perfis fora da tabela não têm preferido).
 * 0 sem papel ou com o papel preferido.
 */
export function roleBoost(player: Pick<PlayerState, "role">, profile: string | null): number {
  const def = roleById(player.role.id);
  if (!def || isPreferredRole(profile, def.id)) return 0;
  return def.bot.boost;
}

/**
 * Aplica a pesos base quaisquer os mesmos ajustes de objetivo e de estresse de fim de jogo dos perfis e, nos papéis que
 * pontuam por atributo (semanas tranquilas, dinheiro no banco), o peso extra do papel nesses atributos.
 */
export function adjustWeights(base: Weights, player: PlayerState, week: number, profile: string | null = null, weeks = defaultWeeks): Weights {
  const weights = { ...base };
  const boost = roleBoost(player, profile);
  for (const key of roleById(player.role.id)?.bot.weights ?? []) weights[key] += boost;
  if (weekInChapter(week) >= config.objectiveBoostFromWeek) {
    const target = objectiveTarget(player.objective.id);
    weights[target] += config.objectiveBoost;
  }
  if (weeksLeft(week, weeks) <= config.endgameStress.weeks && player.stress > scoring.categories.stress.threshold) {
    weights.stress *= config.endgameStress.multiplier;
  }
  // Com dívida, o dinheiro pesa pelo menos `bots.debt.moneyWeight` até quitar.
  if (player.debt > 0) weights.money = Math.max(weights.money, config.debt.moneyWeight);
  return weights;
}

/**
 * Valor de uma mudança: `Σ w·Δ`, com Δ de dinheiro em $ e Δ dos atributos em pontos × `moneyPerPoint` (conversão
 * `bots.moneyPerPoint`). Estresse conta pela REDUÇÃO. Tudo inteiro.
 */
export function valueOf(w: Weights, d: Deltas): number {
  const points = w.health * d.health + w.education * d.education + w.happiness * d.happiness - w.stress * d.stress;
  return w.money * d.money + config.moneyPerPoint * points;
}

/**
 * Heurística só dos bots: candidatar-se vale o que o primeiro turno do emprego vale (menos o do emprego atual, se houver).
 * Sem isso `apply_job` teria valor 0 e ninguém trabalharia. Perfis que não gostam do turno (estresse pesa mais que o
 * dinheiro) não se candidatam.
 */
function applyValue(w: Weights, actor: PlayerState, jobId: string): number {
  const job = jobById(jobId);
  if (!job) return 0;
  const shift = (wage: number, stress: number): Deltas => ({ money: wage * shiftHours, health: 0, education: 0, happiness: 0, stress, fridge: 0, meals: 0 });
  const next = valueOf(w, shift(job.wage, job.shiftStress));
  const current = actor.job ? jobById(actor.job.jobId) : undefined;
  return actor.job && current ? next - valueOf(w, shift(wageOf(actor.job), current.shiftStress)) : next;
}

/** score = Σ w·Δ·100 / horas (divisão inteira para baixo). */
export function scoreOfChange(w: Weights, d: Deltas, hours: number): number {
  return Math.floor((valueOf(w, d) * 100) / hours);
}

/** Semanas que ainda restam (contando a atual). */
const weeksLeft = (week: number, weeks: number) => Math.max(1, weeks - week + 1);

/**
 * Heurística só dos bots (provisória): valor líquido em $ de uma compra de longo prazo (`price` = o preço cobrado agora), sem atalho nas regras (a compra
 * continua sendo a `DoAction` legal; só o valor é estimado). `null` = não é uma compra que o bot avalie (então vale o
 * efeito imediato, que para compras é só o dinheiro gasto, logo negativo: o bot não compra).
 * - passe: viagens de ônibus por semana (a maior entre a semana atual e a anterior) × semanas de validade × tarifa − preço
 *   (empata em 2 viagens por semana, como o doc do transporte; sem histórico de ônibus nunca compra);
 * - carro: horas que o carro teria poupado por semana (horas gastas em viagens − 1 h por viagem, maior entre as duas
 *   semanas) × semanas que restam × valor da hora − preço;
 * - geladeira e cama simples: ganho semanal fixo × semanas que restam − preço;
 * - bilhete avulso, cama luxuosa e mudança: o bot não compra (o bilhete que não vai usar é desperdício; a luxuosa e a
 *   mudança dependem da cobertura, que os bots não buscam).
 */
function investmentValue(actor: PlayerState, offer: Offer, week: number, price: number, weeks: number): number | null {
  const invest = config.investment;
  const left = weeksLeft(week, weeks);
  if (offer.pass) {
    const { now, prev } = actor.tripLog;
    const expected = Math.max(now.bus, prev.bus);
    return expected * Math.min(passWeeks, left) * busFare - price;
  }
  if (offer.vehicle) {
    const { now, prev } = actor.tripLog;
    const saved = Math.max(0, now.hours - now.trips, prev.hours - prev.trips);
    return saved * left * invest.hourWorth - price;
  }
  if (offer.unlock === "fridge") return invest.fridgeWeekly * left - price;
  if (offer.unlock === "bed") return invest.bedWeekly * left - price;
  return null;
}

interface Step {
  readonly deltas: Deltas;
  readonly hours: number;
  /** Valor da compra em $ no lugar das variações (só compras avaliadas). */
  readonly invest: number | null;
  /** Variação do progresso do papel, em pontos do papel (ver `roleProgressPoints`). */
  readonly role: number;
}

/**
 * Heurística só dos bots: o progresso do papel em pontos do papel. É a pontuação do papel, exceto nos empregos, em que
 * cada turno que ainda falta para completar um emprego já vale a sua fração (senão o primeiro turno valeria 0).
 */
export function roleProgressPoints(player: PlayerState): number {
  const def = roleById(player.role.id);
  if (!def) return 0;
  if (def.kind !== "jobs") return rolePoints(player);
  const need = def.minShifts ?? 1;
  const done = jobsDone(player.role.progress, need);
  const partial = Object.values(player.role.progress.shifts).filter((count) => count < need).reduce((sum, count) => sum + Math.floor((count * def.points) / need), 0);
  return Math.min(def.max, done * def.points + partial);
}

/**
 * Heurística só dos bots: candidatar-se a um emprego novo, no papel dos empregos, vale um turno de progresso quando o
 * emprego atual já está completo (ou não há emprego) e o novo ainda não está.
 */
function applyRoleValue(player: PlayerState, jobId: string): number {
  const def = roleById(player.role.id);
  if (def?.kind !== "jobs") return 0;
  const need = def.minShifts ?? 1;
  const shifts = player.role.progress.shifts;
  if (jobsDone(player.role.progress, need) * def.points >= def.max) return 0;
  const currentDone = player.job === null || (shifts[player.job.jobId] ?? 0) >= need;
  return currentDone && (shifts[jobId] ?? 0) < need ? Math.floor(def.points / need) : 0;
}

function stepOf(state: GameState, action: Extract<Action, { type: "DoAction" }>): Step | null {
  const result = stepRaw(state, action);
  const done = result.events[0];
  if (done?.type !== "ActionDone") return null;
  const offer = findOffer(action.placeId, action.actionId, action.params?.jobId);
  const actor = state.players[state.turn];
  const invest = offer ? investmentValue(actor, offer, state.week, offerCost(actor, offer, state.news, state.week), state.weeks ?? defaultWeeks) : null;
  const role = roleProgressPoints(result.state.players[state.turn]) - roleProgressPoints(actor);
  return { deltas: done.deltas, hours: done.hours, invest, role };
}

/**
 * Candidatos: ações legais aqui e, para cada lugar alcançável (cada modo de viagem que a regra aceita), a melhor ação de
 * lá (caminhar + fazer). O tempo e a tarifa da viagem vêm da mesma cotação das regras (`step` devolve `Walked`): o custo
 * real, em horas e em dinheiro, entra no score. Para o mesmo destino e a mesma ação fica só a melhor variante de viagem.
 */
/** Valor do progresso do papel: peso extra × pontos do papel × `moneyPerPoint` (a mesma conversão dos atributos). */
const roleWorth = (boost: number, points: number) => boost * config.moneyPerPoint * points;

function candidates(state: GameState, weights: Weights, boost: number): readonly Candidate[] {
  const best = new Map<string, Candidate>();
  let order = 0;
  const scoreAction = (action: Extract<Action, { type: "DoAction" }>, player: PlayerState, taken: Step, hours: number, fare: number) => {
    if (action.params) return Math.floor(((applyValue(weights, player, action.params.jobId) + roleWorth(boost, applyRoleValue(player, action.params.jobId))) * 100) / hours);
    // Compra avaliada: o valor estimado entra no lugar do dinheiro gasto; a tarifa da viagem sempre conta.
    const deltas = { ...taken.deltas, money: (taken.invest ?? taken.deltas.money) - fare };
    return Math.floor(((valueOf(weights, deltas) + roleWorth(boost, taken.role)) * 100) / Math.max(1, hours));
  };
  const add = (first: Action, at: GameState, walkHours: number, fare: number, action: Extract<Action, { type: "DoAction" }>) => {
    const player = at.players[at.turn];
    const key = repeatKey(action);
    // Sem 4ª repetição seguida da mesma ação.
    if (player.repeat?.key === key && player.repeat.count >= config.maxRepeat) return;
    const taken = stepOf(at, action);
    if (!taken) return;
    const hours = walkHours + taken.hours;
    const score = scoreAction(action, player, taken, hours, fare);
    const deltas = { ...taken.deltas, money: taken.deltas.money - fare };
    const candidate: Candidate = { first, key, deltas, hours, score, order: order++ };
    const slot = `${at.players[at.turn].placeId}|${key}`;
    const current = best.get(slot);
    if (!current || byScore(candidate, current) < 0) best.set(slot, candidate);
  };
  for (const action of legalActions(state)) {
    if (action.type === "DoAction") {
      add(action, state, 0, 0, action);
    } else if (action.type === "Walk") {
      const moved = stepRaw(state, action);
      const walked = moved.events[0];
      if (walked?.type !== "Walked") continue;
      for (const next of legalDoActions(moved.state)) {
        if (next.type === "DoAction") add(action, moved.state, walked.hours, walked.fare ?? 0, next);
      }
    }
  }
  return [...best.values()].sort((a, b) => a.order - b.order);
}

const byScore = (a: Candidate, b: Candidate) => b.score - a.score || a.hours - b.hours || a.order - b.order;

/**
 * Ordem sob regra dura: candidatos de score positivo pelo score; os de score negativo (comer custa dinheiro) pelo
 * menor tempo e, depois, pelo maior score — dividir um valor negativo por mais horas o "melhoraria" sem sentido.
 */
const byUrgency = (a: Candidate, b: Candidate) => {
  const positiveA = a.score > 0;
  if (positiveA !== b.score > 0) return positiveA ? -1 : 1;
  return positiveA ? byScore(a, b) : a.hours - b.hours || b.score - a.score || a.order - b.order;
};

/**
 * Resposta ao evento pendente: valor esperado mais progresso de papel, descontado o salário das horas gastas (sem ε).
 * Numa opção com sorteio, cada desfecho contribui conforme a sua chance.
 */
function chooseEventOption(state: GameState, weights: Weights, boost: number): Action {
  const legal = legalActions(state);
  const actor = state.players[state.turn];
  const wage = actor.job ? wageOf(actor.job) : jobById("atendente")!.wage;
  let best: { action: Action; value: number } | null = null;
  for (const action of legal) {
    if (action.type !== "ChooseEvent") continue;
    const option = eventById(action.eventId)?.options[action.optionIndex];
    const result = stepRaw(state, action);
    if (!option || result.events[0]?.type !== "EventChosen") continue;
    const preview = previewOption(actor, option);
    const expected = preview.outcomes.reduce((sum, outcome) => sum + outcome.chance * valueOf(weights, outcome.deltas), 0) / 100;
    const role = roleProgressPoints(result.state.players[state.turn]) - roleProgressPoints(actor);
    const value = expected + roleWorth(boost, role) - preview.hours * weights.money * wage;
    if (!best || value > best.value) best = { action, value };
  }
  return best?.action ?? { type: "EndWeek" };
}

/**
 * Menor preço de uma comida paga (refeição pronta ou cesta) nesta semana (com a manchete): o que o bot precisa ter em
 * mão para não passar fome.
 */
function foodCost(news: string | null, week: number): number {
  return Math.min(...offers.filter((offer) => isFood(offer) && offerPrice(offer) > 0).map((offer) => offerPrice(offer, undefined, news, week)));
}

/** Alguma comida paga cabe nas horas que restam (caminhada a pé até ela, mais a ação), sem olhar o dinheiro. */
function foodInReach(state: GameState): boolean {
  const actor = state.players[state.turn];
  const here = placeById(actor.placeId);
  if (!here) return false;
  return offers.some((offer) => {
    if (!isFood(offer) || offerPrice(offer) <= 0) return false;
    const there = placeById(offer.placeId);
    if (!there) return false;
    const walk = there.id === here.id ? 0 : walkCost(here, there, state.weather);
    return walk + offerHours(actor, offer) <= actor.hours;
  });
}

/** Menor parcela que o bot leva ao banco para abater a dívida com os juros congelados (a dívida menor vai inteira). */
const recoveryChunk = config.debt.recoveryChunk;

/** Distância em zonas entre o lugar do jogador e o banco. */
function zonesToBank(placeId: string): number {
  const here = placeById(placeId);
  const bank = placeById(bankPlaceId);
  return here && bank ? Math.abs(here.zone - bank.zone) : Infinity;
}

/** A viagem mais curta (depois a mais barata) que as regras aceitam até `to`, com horas e tarifa; `null` se não há. */
function cheapestWalk(state: GameState, to: string): { readonly walk: Action; readonly hours: number; readonly fare: number } | null {
  const trips = legalWalks(state).filter((walk): walk is Extract<Action, { type: "Walk" }> => walk.type === "Walk" && walk.to === to);
  return (
    trips
      .map((walk) => ({ walk, result: stepRaw(state, walk) }))
      .flatMap(({ walk, result }) => (result.events[0]?.type === "Walked" ? [{ walk, hours: result.events[0].hours, fare: result.events[0].fare ?? 0 }] : []))
      .sort((a, b) => a.hours - b.hours || a.fare - b.fare)[0] ?? null
  );
}

/** Folga de horas que o bot guarda ao deixar o cuidado do pet para o fim da semana. */
const PET_CARE_SLACK = 2;

/**
 * Passo do pet que o bot quer dar agora (ou `null`), sempre uma ação aceita pelas regras. Regra fixa, fora do score:
 *  - compra: o pet do perfil (`content/pets.json` › bots), na janela de semanas, com o mínimo em mão e sem dívida. No
 *    Shopping compra; fora dele vai até lá se as horas derem para a viagem e a compra.
 *  - cuidado: uma vez por semana, com o mínimo em mão. Em casa cuida na hora; fora de casa só volta para cuidar quando as
 *    horas estão acabando (ou quando ia encerrar a semana: `closing`), se der para a viagem e o cuidado.
 */
export function petMove(state: GameState, key: string | null, closing = false, options: BotOptions = {}): Action | null {
  const actor = state.players[state.turn];
  if (state.phase !== "playing" || actor.pendingEvent) return null;
  const go = (placeId: string, offerId: string, onlyIfLate: boolean): Action | null => {
    const offer = findOffer(placeId, offerId);
    if (!offer) return null;
    if (actor.placeId === placeId) {
      return offerBlocker(actor, offer, state.week, state.news) === null ? { type: "DoAction", placeId, actionId: offerId } : null;
    }
    const trip = cheapestWalk(state, placeId);
    if (!trip) return null;
    const need = trip.hours + offerHours(actor, offer);
    if (need > actor.hours) return null;
    if (onlyIfLate && !closing && actor.hours > need + PET_CARE_SLACK) return null;
    return trip.walk;
  };
  const wanted = options.pets === false ? null : botPetChoice(key);
  const buy = wanted ? findOffer(petBuy.placeId, `buy_pet_${wanted}`) : undefined;
  if (buy && botWantsPet(actor, state.week)) {
    // Sem o preço em mão, saca a diferença no banco antes, com a folga do cuidado (a tarifa do caminho até o Shopping
    // não pode deixar a mão abaixo do preço). A viagem, a visita e a compra têm de caber nas horas.
    const short = offerCost(actor, buy, state.news) - actor.cash;
    if (short > 0) {
      const bank = placeById(bankPlaceId);
      const shop = placeById(petBuy.placeId);
      // Horas do banco até a compra: a pé (o teto do que a viagem pode custar) mais a compra.
      const after = bank && shop ? walkCost(bank, shop, state.weather) + offerHours(actor, buy) : Infinity;
      const enough = bankMax(actor, "withdraw") >= short;
      if (enough && actor.placeId === bankPlaceId) {
        const amount = Math.min(bankMax(actor, "withdraw"), short + petBots.careMinCash);
        if (bankBlocker(actor, "withdraw", amount) === null && bankHours(actor) + after <= actor.hours) return { type: "Bank", op: "withdraw", amount };
      } else if (enough) {
        const trip = cheapestWalk(state, bankPlaceId);
        if (trip && trip.hours + bankVisitHours + after <= actor.hours) return trip.walk;
      }
    } else {
      const move = go(petBuy.placeId, buy.actionId, false);
      if (move) return move;
    }
  }
  if (botWantsCare(actor)) {
    for (const placeId of petCarePlaces(actor)) {
      const move = go(placeId, "care_pet", true);
      if (move) return move;
    }
  }
  return null;
}

/**
 * Passo da Banca do Zoeiro que o bot quer dar agora (ou `null`), sempre uma ação aceita pelas regras. Regra fixa, fora
 * do score: a pegadinha da semana (`botPrankPlan`) e o seguro (`botWantsInsurance`). Na Banca compra; fora dela vai até
 * lá só se as horas derem para a viagem e as compras e se a tarifa não deixar a mão abaixo do preço.
 */
export function prankMove(state: GameState, key: string | null, options: BotOptions = {}): Action | null {
  const turn = state.turn;
  const actor = state.players[turn];
  if (options.pranks === false || state.phase !== "playing" || actor.pendingEvent || actor.prank.fineDue) return null;
  const plan = botPrankPlan(state, turn, key);
  const insurance = botWantsInsurance(state, turn);
  if (!plan && !insurance) return null;
  const counter = prankCounter.placeId;
  if (actor.placeId === counter) {
    if (plan && prankBlocker(state, turn, plan.target, plan.effect, plan.placeId) === null) {
      return { type: "Prank", effect: plan.effect, target: plan.target, ...(plan.placeId ? { placeId: plan.placeId } : {}) };
    }
    if (insurance && insuranceBlocker(state, turn) === null) return { type: "BuyInsurance" };
    return null;
  }
  const trip = cheapestWalk(state, counter);
  if (!trip) return null;
  const hours = trip.hours + (plan ? prankCounter.hours : 0) + (insurance ? prankInsurance.hours : 0);
  const money = (plan?.price ?? 0) + (insurance ? prankInsurance.price : 0);
  if (hours > actor.hours || actor.cash - trip.fare < money) return null;
  return trip.walk;
}

/**
 * Operação de banco que o bot quer fazer agora (ou `null`), sempre uma ação aceita pelas regras:
 *  - paga dívida quando tem mais de `repayAbove` em mão, levando tudo menos `repayKeepCash` (ou `reserve`, o que vai
 *    gastar na próxima ação, se for mais; na semana do aluguel, também o que falta para o aluguel além do banco);
 *  - deposita quando tem mais de `depositAbove` em mão e não deve nada, deixando `keepCash` (ou `reserve`);
 *  - pega empréstimo para comida: quando faltam refeições na semana e a mão não cobre a comida mais barata delas
 *    (antes saca o que tiver no banco). As estratégias de `rentOnlyBorrow` não pegam para comida, só para o aluguel que
 *    vence na semana quando mão e banco não cobrem (antes sacam o banco).
 * Fora do banco, caminha até ele quando a operação vale e está a até `nearZones` zonas (a falta de comida ou de aluguel e
 * o pagamento que quita a dívida inteira valem de qualquer distância, se as horas derem).
 */
export function bankMove(state: GameState, reserve = 0, options: BotOptions = {}): Action | null {
  const actor = state.players[state.turn];
  if (state.phase !== "playing" || actor.pendingEvent) return null;
  const missing = Math.max(0, balance.weekEnd.mealsRequired - actor.mealsThisWeek);
  const rentOnly = borrowsOnlyForRent(options.petProfile ?? actor.profile);
  const rentDue = rentPayable(actor.housing) ? rentOf(actor.housing.tier, state.week) : 0;
  const rentShort = rentOnly ? rentDue - actor.cash - actor.bank : 0;
  // Sem nenhuma comida ao alcance nas horas que restam, o empréstimo não serve para nada (e, devolvido pela regra de
  // pagar a dívida, viraria um laço de operações grátis na mesma visita ao banco).
  const shortfall = missing > 0 && foodInReach(state) ? foodCost(state.news, state.week) * missing - actor.cash : 0;
  const cover = (short: number, borrow: boolean): { readonly op: "withdraw" | "borrow"; readonly amount: number } | null =>
    short > 0 && bankMax(actor, "withdraw") > 0
      ? { op: "withdraw", amount: Math.min(short, bankMax(actor, "withdraw")) }
      : short > 0 && borrow && bankMax(actor, "borrow") > 0
        ? { op: "borrow", amount: Math.min(short, bankMax(actor, "borrow")) }
        : null;
  // Falta de aluguel (só `rentOnlyBorrow`): o banco já paga o aluguel na virada, então só o empréstimo resolve.
  const needOp = rentShort > 0 ? (bankMax(actor, "borrow") > 0 ? { op: "borrow" as const, amount: Math.min(rentShort, bankMax(actor, "borrow")) } : null) : cover(shortfall, !rentOnly);
  // O que o bot já vai gastar na próxima ação (`reserve`) fica na mão: não adianta depositar o que vai comprar agora.
  const spare = actor.cash - Math.max(bankConfig.keepCash, reserve);
  // Para pagar a dívida, fica na mão só `repayKeepCash` (ou `reserve`) e, na semana do aluguel, o que o banco não cobre.
  const repayable = actor.cash - Math.max(bankConfig.repayKeepCash, reserve, rentDue - actor.bank);
  // Quitar tudo: a mão cobre a dívida inteira e ainda sobra a comida que falta na semana (e, na semana do aluguel, o que
  // o banco não cobre dele).
  const free = actor.cash - foodCost(state.news, state.week) * missing - Math.max(0, reserve) - Math.max(0, rentDue - actor.bank);
  const clearAll = actor.debt > 0 && free >= actor.debt;
  // Juros congelados pela renegociação: a sobra da mão (além da comida que falta) abate a dívida, em parcelas de ao menos
  // `recoveryChunk`, enquanto o congelamento dura.
  const recovering = actor.debt > 0 && actor.interestFreeWeeks > 0 && free >= Math.min(actor.debt, recoveryChunk);
  const wanted: { readonly op: "deposit" | "repay" | "withdraw" | "borrow"; readonly amount: number } | null =
    rentShort > 0
      ? needOp
      : clearAll
      ? { op: "repay", amount: actor.debt }
      : recovering
      ? { op: "repay", amount: Math.min(actor.debt, free) }
      : actor.debt > 0 && actor.cash > bankConfig.repayAbove && repayable > 0
      ? { op: "repay", amount: Math.min(actor.debt, repayable) }
      : actor.debt === 0 && actor.cash > bankConfig.depositAbove && spare > 0 && options.deposit !== false
        ? { op: "deposit", amount: spare }
        : needOp;
  if (!wanted || wanted.amount <= 0) return null;
  // Quitar a dívida inteira de uma vez também vale a viagem de qualquer distância (juros param de correr).
  const clears = wanted.op === "repay" && (wanted.amount >= actor.debt || recovering);
  const near = wanted === needOp || clears || zonesToBank(actor.placeId) <= bankConfig.nearZones;
  if (actor.placeId === bankPlaceId) {
    const action: Action = { type: "Bank", op: wanted.op, amount: wanted.amount };
    return bankBlocker(actor, wanted.op, wanted.amount) === null ? action : null;
  }
  if (!near) return null;
  return walkToBank(state, bankVisitHours);
}

/** A estratégia (ou perfil) só pega empréstimo para o aluguel (`balance.bank.bots.rentOnlyBorrow`). */
export function borrowsOnlyForRent(key: string | null): boolean {
  return key !== null && (bankConfig.rentOnlyBorrow as readonly string[]).includes(key);
}

/** A viagem mais curta até o banco que as regras aceitam, se depois dela ainda sobrarem `then` horas (ou `null`). */
function walkToBank(state: GameState, then: number): Action | null {
  const actor = state.players[state.turn];
  const cheapest = cheapestWalk(state, bankPlaceId);
  // Chegando ao banco a visita é nova: a operação paga as horas da visita.
  if (!cheapest || cheapest.hours + then > actor.hours) return null;
  return cheapest.walk;
}

/** O aluguel em aberto ameaça (ou já tirou) a moradia: há aviso de despejo ou despejo feito. */
function arrearsAtRisk(actor: GameState["players"][number]): boolean {
  const housing = actor.housing;
  return housing.rentArrears > 0 && (housing.evictionNotice > 0 || housing.evicted);
}

/**
 * Aluguel em aberto com aviso de despejo (ou despejo feito): se mão e banco cobrem, vai ao banco e quita (saca o que
 * faltar na mão e paga a dívida até cobrir o aluguel em aberto); se não cobrem e ainda há aviso, renegocia a dívida
 * (uma vez por partida). Vale de qualquer distância, se as horas derem. `null` quando não há o que fazer.
 */
export function arrearsMove(state: GameState): Action | null {
  const actor = state.players[state.turn];
  if (state.phase !== "playing" || actor.pendingEvent || !arrearsAtRisk(actor)) return null;
  const owed = Math.min(actor.housing.rentArrears, actor.debt);
  const atBank = actor.placeId === bankPlaceId;
  if (actor.cash + actor.bank >= owed) {
    if (!atBank) return walkToBank(state, bankVisitHours);
    const action: Action = actor.cash >= owed ? { type: "Bank", op: "repay", amount: owed } : { type: "Bank", op: "withdraw", amount: Math.min(actor.bank, owed - actor.cash) };
    return bankBlocker(actor, action.op, action.amount) === null ? action : null;
  }
  const renegotiate = offers.find((offer) => offer.renegotiate);
  if (!renegotiate || actor.housing.evictionNotice <= 0) return null;
  if (!atBank) return offerBlocker({ ...actor, placeId: bankPlaceId }, renegotiate, state.week, state.news) === null ? walkToBank(state, renegotiate.hours) : null;
  return offerBlocker(actor, renegotiate, state.week, state.news) === null ? { type: "DoAction", placeId: renegotiate.placeId, actionId: renegotiate.actionId } : null;
}

/**
 * Decisão de um bot (contrato: `botChoose`), sempre entre as `legalActions` (caminhar e fazer, avaliados pelas
 * próprias regras). Ordem:
 *  1. evento pendente → a opção de maior valor esperado, incluindo o custo das horas e o progresso de papel;
 *  2. regras duras, na ordem: saúde < 35 (só ações que dão saúde), refeições (faltam refeições e restam poucas horas
 *     ou resta pouco dinheiro: só comer ou abastecer), aluguel (vence nesta semana e o dinheiro não cobre: só ações que dão dinheiro). Cada uma só
 *     vale se houver candidato; escolhe o melhor score, sem ε;
 *  2a. aluguel em aberto com aviso de despejo (ou despejo feito): quita no banco se mão e banco cobrem; senão renegocia
 *     (uma vez por partida); sem nenhum dos dois, só ações que dão dinheiro;
 *  2b. aluguel em casa: na semana do vencimento, estando em casa, paga se a mão cobre o aluguel e ainda sobra a reserva da
 *     comida que falta; senão deixa para a cobrança da virada (banco, depois mão);
 *  3. score `Σ w·Δ·100 / horas` entre os candidatos positivos: o maior e, com ε = 1200 bps, o 2º;
 *  4. sem candidato positivo, encerra o turno.
 * Nunca estoura horas (candidatos vêm da regra) e nunca repete a mesma ação mais de 3 vezes seguidas.
 */
export function botChoose(state: GameState, profileOverride?: string, options: BotOptions = {}): BotChoice {
  const player = state.players[state.turn];
  const profile = profileOverride ?? player.profile;
  return decide(state, weightsFor(player, state.week, profileOverride, state.weeks), { ...options, petProfile: options.petProfile ?? profile }, pointsBoost(player, profile));
}

/** Peso extra sobre os pontos do papel (os papéis que pontuam por atributo já o levam nos pesos). */
function pointsBoost(player: PlayerState, profile: string | null): number {
  return roleById(player.role.id)?.bot.weights ? 0 : roleBoost(player, profile);
}

/** A mesma decisão de `botChoose`, com pesos base explícitos no lugar de um perfil do conteúdo. */
export function botChooseWeighted(state: GameState, base: Weights, options: BotOptions = {}): BotChoice {
  const player = state.players[state.turn];
  return decide(state, adjustWeights(base, player, state.week, null, state.weeks), options, pointsBoost(player, null));
}

function decide(state: GameState, weights: Weights, options: BotOptions, boost: number): BotChoice {
  const actor = state.players[state.turn];
  if (actor.pendingEvent) {
    if (!eventById(actor.pendingEvent)) return { action: { type: "EndWeek" }, rngState: state.rngState };
    return { action: chooseEventOption(state, weights, boost), rngState: state.rngState };
  }

  // Multa-surpresa da semana: paga se mão + banco cobrem, senão contesta.
  if (actor.prank.fineDue) return { action: { type: "ResolveFine", pay: botPaysFine(actor) }, rngState: state.rngState };

  const petKey = options.petProfile ?? null;
  // Antes de encerrar a semana, o bot ainda volta para casa e cuida do pet se der.
  const endWeek = (): BotChoice => ({ action: petMove(state, petKey, true, options) ?? { type: "EndWeek" }, rngState: state.rngState });
  const pool = [...candidates(state, weights, boost)].sort(byScore);
  // Juntando para o pet, o bot não deposita (o que sacou para a compra fica na mão).
  const saving = options.pets !== false && botPetChoice(petKey) !== null && botWantsPet(actor, state.week);
  const banking = bankMove(state, Math.max(0, -(pool[0]?.deltas.money ?? 0)), saving ? { ...options, deposit: false } : options);
  if (pool.length === 0 && !banking) return endWeek();

  const need = balance.weekEnd.mealsRequired - actor.mealsThisWeek;
  const reserve = config.mealReserve.hoursBase + config.mealReserve.hoursPerMissingMeal * Math.max(0, need);
  const moneyReserve = config.mealReserve.moneyPerMissingMeal * Math.max(0, need);
  const rent = rentOf(actor.housing.tier, state.week);
  const hard: readonly (readonly Candidate[])[] = [
    actor.health < config.healthUrgency ? pool.filter((c) => c.deltas.health > 0) : [],
    need > 0 && (actor.hours <= reserve || actor.cash <= moneyReserve) ? pool.filter((c) => c.deltas.meals > 0 || c.deltas.fridge > 0) : [],
    // O aluguel sai do banco e depois da mão: só falta dinheiro quando os dois juntos não cobrem.
    rentPayable(actor.housing) && rent > actor.cash + actor.bank ? pool.filter((c) => c.deltas.money > 0) : [],
  ];
  const urgent = hard.find((restricted) => restricted.length > 0);
  if (urgent) return { action: [...urgent].sort(byUrgency)[0].first, rngState: state.rngState };
  const arrears = arrearsMove(state);
  if (arrears) return { action: arrears, rngState: state.rngState };
  // Aluguel em aberto sem como quitar nem renegociar: só ações que dão dinheiro até cobrir.
  if (arrearsAtRisk(actor)) {
    const earning = pool.filter((c) => c.deltas.money > 0);
    if (earning.length > 0) return { action: [...earning].sort(byUrgency)[0].first, rngState: state.rngState };
  }
  const payRent = rentPayable(actor.housing) && actor.cash - rent >= moneyReserve ? rentHere(state) : null;
  if (payRent) return { action: payRent, rngState: state.rngState };
  const study = studyMove(pool, actor, state.week);
  if (study) return { action: study.first, rngState: state.rngState };
  const pet = petMove(state, petKey, false, options);
  if (pet) return { action: pet, rngState: state.rngState };
  const prank = prankMove(state, petKey, options);
  if (prank) return { action: prank, rngState: state.rngState };
  if (banking) return { action: banking, rngState: state.rngState };
  if (pool.length === 0) return endWeek();

  const positive = pool.filter((c) => c.score > 0);
  if (positive.length === 0) return endWeek();
  if (positive.length === 1) return { action: positive[0].first, rngState: state.rngState };
  const roll = drawBelow(state.rngState, 10_000);
  const pick = roll.value < config.epsilonBps ? positive[1] : positive[0];
  return { action: pick.first, rngState: roll.rngState };
}

/**
 * Estudos que o papel de estudos pede até a semana dada (`bot.minPerWeek` por semana jogada, até `bot.forceUpTo` ou,
 * sem ele, até o teto do papel); 0 sem esse papel.
 */
export function studiesWanted(player: Pick<PlayerState, "role">, week: number): number {
  const def = roleById(player.role.id);
  if (def?.kind !== "study" || !def.bot.minPerWeek) return 0;
  return Math.min(def.bot.forceUpTo ?? Math.ceil(def.max / def.points), def.bot.minPerWeek * week);
}

/**
 * Regra fixa do papel de estudos, para qualquer perfil: abaixo do mínimo de estudos (`studiesWanted`), o melhor
 * candidato que termina no estudo (aqui ou depois de caminhar), se houver.
 */
function studyMove(pool: readonly Candidate[], actor: PlayerState, week: number): Candidate | null {
  const def = roleById(actor.role.id);
  if (def?.kind !== "study" || !def.actionId || actor.role.progress.studies >= studiesWanted(actor, week)) return null;
  return pool.find((candidate) => candidate.key === def.actionId) ?? null;
}

/** Pagar o aluguel aqui mesmo, se a regra aceita agora (o bot não viaja só para isso: a virada cobra sozinha). */
function rentHere(state: GameState): Action | null {
  return legalDoActions(state).find((action) => action.type === "DoAction" && findOffer(action.placeId, action.actionId)?.rent === true) ?? null;
}

/** Uma decisão de bot aplicada pelas mesmas regras (`step`). O estado novo já traz o PRNG depois do ε. */
export function stepBot(state: GameState, profileOverride?: string): StepResult {
  const choice = botChoose(state, profileOverride);
  return step({ ...state, rngState: choice.rngState }, { ...choice.action, by: state.turn });
}

/** Perfil de bot que joga por um lugar humano no automático (`content/online.json`). */
export const autoProfile: string = online.autoProfile;

/**
 * Uma decisão por um lugar humano no automático: antes de tudo escolhe o papel oferecido (como um bot faria na
 * abertura, pela preferência do perfil), depois decide como `stepBot` com o perfil dado.
 */
function stepAuto(state: GameState, profile: string): StepResult {
  const { role } = state.players[state.turn];
  if (role.id === null && role.offer.length > 0) {
    const choice = botRoleChoice(profile, role.offer, state.rngState);
    return step({ ...state, rngState: choice.rngState }, { type: "ChooseRole", roleId: choice.role, by: state.turn });
  }
  return stepBot(state, profile);
}

/**
 * Joga todos os turnos de bot seguidos (para quando é a vez de um humano ou a partida acaba). `auto` marca lugares
 * humanos no automático (online: quem caiu ou deixou o tempo acabar): na vez deles, um bot joga com `profile` (padrão:
 * `autoProfile`). Sem `auto`, só os bots jogam, exatamente como antes.
 */
export function runBots(state: GameState, auto: readonly number[] = [], profile: string = autoProfile): StepResult {
  let current = state;
  const events: GameEvent[] = [];
  for (let guard = 0; guard < 5000; guard++) {
    if (current.phase !== "playing") break;
    const bot = current.players[current.turn].kind === "bot";
    if (!bot && !auto.includes(current.turn)) break;
    const result = bot ? stepBot(current) : stepAuto(current, profile);
    current = result.state;
    events.push(...result.events);
  }
  return { state: current, events };
}

/**
 * Partida inteira automática (simulação): os bots do roteiro jogam como sempre e o jogador 0 joga com o perfil
 * dado (não o humano real), escolhendo antes o papel oferecido como no automático. Devolve o estado final.
 */
export function autoplay(state: GameState, humanProfile: string): GameState {
  let current = state;
  for (let guard = 0; guard < 20_000 && current.phase === "playing"; guard++) {
    const isProxy = current.turn === 0;
    const result = isProxy ? stepAuto(current, humanProfile) : stepBot(current);
    current = result.state;
  }
  if (current.phase === "playing") throw new Error("A partida automática não terminou.");
  return current;
}
