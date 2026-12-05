import balance from "../content/balance.json";
import { findOffer } from "./catalog";
import type { Offer } from "./catalog";
import { legalActions, legalDoActions, repeatKey, step } from "./engine";
import { eventById } from "./events";
import { jobById, shiftHours, wageOf } from "./jobs";
import { objectiveTarget } from "./objectives";
import { drawBelow } from "./rng";
import { busFare, passWeeks } from "./travel";
import type { Action, Deltas, GameEvent, GameState, PlayerState, StepResult } from "./types";

type Weights = Readonly<Record<"money" | "health" | "education" | "happiness" | "stress", number>>;

const config = balance.bots;
const profiles = config.profiles as unknown as Readonly<Record<string, Weights>>;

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
export function weightsFor(player: PlayerState, week: number, profileOverride?: string): Weights {
  const profile = profileOverride ?? player.profile;
  const base = profile ? profiles[profile] : undefined;
  if (!base) throw new Error(`Perfil de bot desconhecido: ${String(profile)}`);
  const weights = { ...base };
  if (week >= config.objectiveBoostFromWeek) {
    const target = objectiveTarget(player.objective.id);
    weights[target] += config.objectiveBoost;
  }
  if (weeksLeft(week) <= config.endgameStress.weeks && player.stress > balance.score.stress.threshold) {
    weights.stress *= config.endgameStress.multiplier;
  }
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
const weeksLeft = (week: number) => Math.max(1, balance.weeks - week + 1);

/**
 * Heurística só dos bots (provisória): valor líquido em $ de uma compra de longo prazo, sem atalho nas regras (a compra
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
function investmentValue(actor: PlayerState, offer: Offer, week: number): number | null {
  const invest = config.investment;
  const left = weeksLeft(week);
  const price = offer.price;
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
}

function stepOf(state: GameState, action: Extract<Action, { type: "DoAction" }>): Step | null {
  const result = step(state, action);
  const done = result.events[0];
  if (done?.type !== "ActionDone") return null;
  const offer = findOffer(action.placeId, action.actionId, action.params?.jobId);
  const actor = state.players[state.turn];
  const invest = offer ? investmentValue(actor, offer, state.week) : null;
  return { deltas: done.deltas, hours: done.hours, invest };
}

/**
 * Candidatos: ações legais aqui e, para cada lugar alcançável (cada modo de viagem que a regra aceita), a melhor ação de
 * lá (caminhar + fazer). O tempo e a tarifa da viagem vêm da mesma cotação das regras (`step` devolve `Walked`): o custo
 * real, em horas e em dinheiro, entra no score. Para o mesmo destino e a mesma ação fica só a melhor variante de viagem.
 */
function candidates(state: GameState, weights: Weights): readonly Candidate[] {
  const best = new Map<string, Candidate>();
  let order = 0;
  const scoreAction = (action: Extract<Action, { type: "DoAction" }>, player: PlayerState, taken: Step, hours: number, fare: number) => {
    if (action.params) return Math.floor((applyValue(weights, player, action.params.jobId) * 100) / hours);
    // Compra avaliada: o valor estimado entra no lugar do dinheiro gasto; a tarifa da viagem sempre conta.
    const deltas = { ...taken.deltas, money: (taken.invest ?? taken.deltas.money) - fare };
    return scoreOfChange(weights, deltas, Math.max(1, hours));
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
      const moved = step(state, action);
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

/** Resposta ao evento pendente: a opção legal de maior valor por hora (sem ε). */
function chooseEventOption(state: GameState, weights: Weights): Action {
  const legal = legalActions(state);
  let best: { action: Action; value: number } | null = null;
  for (const action of legal) {
    const choice = step(state, action).events[0];
    if (choice?.type !== "EventChosen") continue;
    const value = scoreOfChange(weights, choice.deltas, Math.max(1, choice.hours));
    if (!best || value > best.value) best = { action, value };
  }
  return best?.action ?? { type: "EndWeek" };
}

/**
 * Decisão de um bot (contrato: `botChoose`), sempre entre as `legalActions` (caminhar e fazer, avaliados pelas
 * próprias regras). Ordem:
 *  1. evento pendente → a opção de maior valor por hora;
 *  2. regras duras, na ordem: saúde < 35 (só ações que dão saúde), refeições (faltam refeições e restam poucas horas
 *     ou resta pouco dinheiro: só comer ou abastecer), aluguel (vence nesta semana e o dinheiro não cobre: só ações que dão dinheiro). Cada uma só
 *     vale se houver candidato; escolhe o melhor score, sem ε;
 *  3. score `Σ w·Δ·100 / horas` entre os candidatos positivos: o maior e, com ε = 1200 bps, o 2º;
 *  4. sem candidato positivo, encerra o turno.
 * Nunca estoura horas (candidatos vêm da regra) e nunca repete a mesma ação mais de 3 vezes seguidas.
 */
export function botChoose(state: GameState, profileOverride?: string): BotChoice {
  const actor = state.players[state.turn];
  const weights = weightsFor(actor, state.week, profileOverride);
  if (actor.pendingEvent) {
    if (!eventById(actor.pendingEvent)) return { action: { type: "EndWeek" }, rngState: state.rngState };
    return { action: chooseEventOption(state, weights), rngState: state.rngState };
  }

  const pool = [...candidates(state, weights)].sort(byScore);
  if (pool.length === 0) return { action: { type: "EndWeek" }, rngState: state.rngState };

  const need = balance.weekEnd.mealsRequired - actor.mealsThisWeek;
  const reserve = config.mealReserve.hoursBase + config.mealReserve.hoursPerMissingMeal * Math.max(0, need);
  const moneyReserve = config.mealReserve.moneyPerMissingMeal * Math.max(0, need);
  const rent = balance.rent.byTier[actor.housing.tier];
  const hard: readonly (readonly Candidate[])[] = [
    actor.health < config.healthUrgency ? pool.filter((c) => c.deltas.health > 0) : [],
    need > 0 && (actor.hours <= reserve || actor.money <= moneyReserve) ? pool.filter((c) => c.deltas.meals > 0 || c.deltas.fridge > 0) : [],
    actor.housing.rentDueIn === 1 && rent > actor.money ? pool.filter((c) => c.deltas.money > 0) : [],
  ];
  const urgent = hard.find((restricted) => restricted.length > 0);
  if (urgent) return { action: [...urgent].sort(byUrgency)[0].first, rngState: state.rngState };

  const positive = pool.filter((c) => c.score > 0);
  if (positive.length === 0) return { action: { type: "EndWeek" }, rngState: state.rngState };
  if (positive.length === 1) return { action: positive[0].first, rngState: state.rngState };
  const roll = drawBelow(state.rngState, 10_000);
  const pick = roll.value < config.epsilonBps ? positive[1] : positive[0];
  return { action: pick.first, rngState: roll.rngState };
}

/** Uma decisão de bot aplicada pelas mesmas regras (`step`). O estado novo já traz o PRNG depois do ε. */
export function stepBot(state: GameState, profileOverride?: string): StepResult {
  const choice = botChoose(state, profileOverride);
  return step({ ...state, rngState: choice.rngState }, { ...choice.action, by: state.turn });
}

/** Joga todos os turnos de bot seguidos (para quando é a vez do humano ou a partida acaba). */
export function runBots(state: GameState): StepResult {
  let current = state;
  const events: GameEvent[] = [];
  for (let guard = 0; guard < 5000; guard++) {
    if (current.phase !== "playing" || current.players[current.turn].kind !== "bot") break;
    const result = stepBot(current);
    current = result.state;
    events.push(...result.events);
  }
  return { state: current, events };
}

/**
 * Partida inteira automática (simulação): os bots do roteiro jogam como sempre e o jogador 0 joga com o perfil
 * dado (não o humano real). Devolve o estado final.
 */
export function autoplay(state: GameState, humanProfile: string): GameState {
  let current = state;
  for (let guard = 0; guard < 20_000 && current.phase === "playing"; guard++) {
    const isProxy = current.turn === 0;
    const result = stepBot(current, isProxy ? humanProfile : undefined);
    current = result.state;
  }
  if (current.phase === "playing") throw new Error("A partida automática não terminou.");
  return current;
}
