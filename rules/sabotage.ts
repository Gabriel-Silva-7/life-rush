import balance from "../content/balance.json";
import sabotageData from "../content/sabotage.json";
import { atDebtCap } from "./bank";
import { clampAttribute, clampDebt, places, withPlayer } from "./core";
import { jobById } from "./jobs";
import { drawBelow, nextRandom } from "./rng";
import { pranksCostModifier } from "./roles";
import { rankPlayers } from "./score";
import { closedPlaceFor } from "./travel";
import type {
  Action,
  FineRejection,
  GameEvent,
  GameState,
  PlayerState,
  PrankActive,
  PrankHit,
  PrankId,
  PrankLoss,
  PrankNotice,
  PrankRejection,
  PrankState,
  StepResult,
} from "./types";

// Sabotagem entre jogadores (Banca do Zoeiro): puro e portável. Só lê o estado da partida, content/sabotage.json, o
// total de semanas (content/balance.json), o papel (variação do custo) e o placar (`rankPlayers`, a função única de
// pontuação). Compra, limites, preço final, efeitos da semana seguinte, seguro, multa e as escolhas dos bots.

export type PrankKind = "stress" | "tripTax" | "slowTrips" | "fine" | "pickpocket" | "closePlace";

export interface PrankDef {
  readonly id: PrankId;
  readonly label: string;
  readonly emoji: string;
  readonly price: number;
  readonly kind: PrankKind;
  readonly stress?: number;
  readonly trips?: number;
  readonly hours?: number;
  readonly maxHours?: number;
  readonly modes?: readonly string[];
  readonly amount?: number;
  readonly contestHours?: number;
  readonly percent?: number;
  readonly max?: number;
  readonly minCash?: number;
  readonly blurb: string;
  readonly effectText: string;
}

export const prankDefs: readonly PrankDef[] = sabotageData.pranks as readonly PrankDef[];
export const prankIds: readonly PrankId[] = prankDefs.map((def) => def.id);
export const sabotageVersion = sabotageData.version;
/** Balcão da Banca: lugar, nome, horas da compra e Estresse de quem compra. */
export const prankCounter = sabotageData.counter;
export const prankInsurance = sabotageData.insurance;
export const prankLimits = sabotageData.limits;
export const prankText = sabotageData.text;
/** Lugares que nunca fecham (ids do mapa). */
export const protectedPlaces: readonly string[] = sabotageData.protectedPlaces.ids;
/** Regras das compras dos bots (content/sabotage.json › bots). */
export const prankBots = sabotageData.bots;

export function prankById(id: string | null | undefined): PrankDef | undefined {
  return prankDefs.find((def) => def.id === id);
}

const noLoss: PrankLoss = { money: 0, hours: 0, stress: 0 };

export const emptyPrank = (): PrankState => ({
  sent: [],
  received: [],
  active: null,
  fineDue: false,
  insured: false,
  notices: [],
  lost: noLoss,
  spent: 0,
  visits: { now: {}, prev: {} },
});

const addLoss = (a: PrankLoss, b: Partial<PrankLoss>): PrankLoss => ({
  money: a.money + (b.money ?? 0),
  hours: a.hours + (b.hours ?? 0),
  stress: a.stress + (b.stress ?? 0),
});

/**
 * Pontos que uma perda equivale na conta do harness: $ ÷ 20 + horas × 1 + Estresse ÷ 2. Com a semana de 30 h, a hora
 * vale o dobro (antes, horas ÷ 2).
 */
export function lossPoints(loss: PrankLoss): number {
  return loss.money / 20 + loss.hours + loss.stress / 2;
}

// ---------- semanas ----------

/**
 * O que a semana deixa vender: nas últimas `shopClosedLastWeeks` semanas da partida, nada (nem o seguro); nas últimas
 * `closeBlockedLastWeeks`, nada de Fechar lugar. É a única regra de sabotagem que olha para a semana, inclusive a da
 * última semana: como a pegadinha comprada só vale na semana seguinte, nenhum lugar fica fechado na última semana.
 */
export function prankWeekBlocker(effect: PrankId | "insurance", week: number, weeks: number = balance.weeks): "shop_closed" | "close_late" | null {
  if (week > weeks - sabotageData.weeks.shopClosedLastWeeks) return "shop_closed";
  if (effect !== "insurance" && prankById(effect)?.kind === "closePlace" && week > weeks - sabotageData.weeks.closeBlockedLastWeeks) return "close_late";
  return null;
}

/** Primeira semana em que um efeito deixa de ser vendido (para os textos da Banca). */
export function lastSaleWeek(effect: PrankId | "insurance", weeks: number = balance.weeks): number {
  const closing = effect !== "insurance" && prankById(effect)?.kind === "closePlace" ? sabotageData.weeks.closeBlockedLastWeeks : sabotageData.weeks.shopClosedLastWeeks;
  return weeks - closing;
}

// ---------- placar ----------

/** Posição de cada jogador no placar agora (0 = 1º), pela função única de ranking. */
export function standings(players: readonly PlayerState[], weeks?: number): readonly number[] {
  const ranking = rankPlayers(players, weeks).ranking;
  const position = players.map(() => 0);
  ranking.forEach((row, index) => (position[row.player] = index));
  return position;
}

/** O líder isolado (1º com `leader.lead` pontos ou mais sobre o 2º), ou `null`. */
export function isolatedLeader(players: readonly PlayerState[], weeks?: number): number | null {
  const ranking = rankPlayers(players, weeks).ranking;
  if (ranking.length < 2) return null;
  return ranking[0].score - ranking[1].score >= prankLimits.leader.lead ? ranking[0].player : null;
}

/** Semanas seguidas, até a anterior, em que o jogador foi alvo sendo o líder isolado. */
export function leaderStreak(target: Pick<PlayerState, "prank">, week: number): number {
  let streak = 0;
  for (let w = week - 1; w >= 1; w--) {
    if (!target.prank.received.some((hit) => hit.week === w && hit.leader)) break;
    streak++;
  }
  return streak;
}

// ---------- preço e lugares ----------

/** Preço final de uma pegadinha: base + escalada, em dobro contra quem está atrás, mais o papel; nunca abaixo de 0. */
export function prankPrice(players: readonly PlayerState[], attacker: number, target: number, effect: PrankId, weeks?: number): number {
  const def = prankById(effect);
  if (!def) return 0;
  const sender = players[attacker];
  const base = def.price + prankLimits.escalation * sender.prank.sent.length;
  const position = standings(players, weeks);
  const behind = target !== attacker && position[target] > position[attacker];
  return Math.max(0, base * (behind ? prankLimits.behindMultiplier : 1) + pranksCostModifier(sender));
}

/** O alvo está atrás do atacante no placar (o preço dobra). */
export function isBehind(players: readonly PlayerState[], attacker: number, target: number, weeks?: number): boolean {
  const position = standings(players, weeks);
  return position[target] > position[attacker];
}

/** Local de trabalho atual do jogador (ou `null`). */
export function workplaceOf(player: Pick<PlayerState, "job">): string | null {
  return player.job ? jobById(player.job.jobId)?.placeId ?? null : null;
}

/** Por que um lugar não pode ser fechado para este alvo (ou `null` se pode). */
export function placeBlocker(target: Pick<PlayerState, "job">, placeId: string | undefined): "need_place" | "place_protected" | null {
  if (!placeId || !places.some((place) => place.id === placeId)) return "need_place";
  if (protectedPlaces.includes(placeId) || workplaceOf(target) === placeId) return "place_protected";
  return null;
}

/** Lugares que podem ser fechados para este alvo, na ordem do mapa. */
export function closablePlaces(target: Pick<PlayerState, "job">): readonly string[] {
  return places.map((place) => place.id).filter((id) => placeBlocker(target, id) === null);
}

/** Lugar fechado para o jogador nesta semana (o mesmo da cotação de viagem). */
export function closedPlace(player: Pick<PlayerState, "prank" | "job">): string | null {
  return closedPlaceFor(player);
}

// ---------- limites e recusa ----------

/**
 * Por que a Banca recusa esta compra agora (ou `null`). Não olha o turno nem o evento pendente (isso é do motor).
 * Ordem: lugar → pegadinha → alvo → semana → limites → restrições do efeito → dívida → dinheiro → horas.
 */
export function prankBlocker(state: GameState, attacker: number, target: number, effect: string, placeId?: string): PrankRejection | null {
  const sender = state.players[attacker];
  if (sender.placeId !== prankCounter.placeId) return "wrong_place";
  const def = prankById(effect);
  if (!def) return "unknown_prank";
  const victim = state.players[target];
  if (!victim || target === attacker || !Number.isInteger(target)) return "bad_target";
  const week = prankWeekBlocker(def.id, state.week, state.weeks);
  if (week) return week;
  if (sender.prank.sent.filter((hit) => hit.week === state.week).length >= prankLimits.sentPerWeek) return "already_sent";
  if (victim.prank.received.filter((hit) => hit.week === state.week).length >= prankLimits.receivedPerWeek) return "target_hit";
  if (prankLimits.noRepeatTarget && sender.prank.sent.some((hit) => hit.week === state.week - 1 && hit.to === target)) return "same_target";
  if (isolatedLeader(state.players, state.weeks) === target && leaderStreak(victim, state.week) >= prankLimits.leader.maxStreak) return "leader_immune";
  if (def.kind === "pickpocket" && victim.cash < (def.minCash ?? 0)) return "target_broke";
  if (def.kind === "closePlace") {
    const place = placeBlocker(victim, placeId);
    if (place) return place;
  }
  const price = prankPrice(state.players, attacker, target, def.id, state.weeks);
  if (price > 0 && atDebtCap(sender)) return "debt_limit";
  if (sender.cash < price) return "insufficient_money";
  if (sender.hours < prankCounter.hours) return "insufficient_hours";
  return null;
}

/** Por que o seguro não pode ser comprado agora (ou `null`). */
export function insuranceBlocker(state: GameState, player: number): PrankRejection | null {
  const buyer = state.players[player];
  if (buyer.placeId !== prankCounter.placeId) return "wrong_place";
  if (prankWeekBlocker("insurance", state.week, state.weeks)) return "shop_closed";
  if (buyer.prank.insured) return "insured";
  if (prankInsurance.price > 0 && atDebtCap(buyer)) return "debt_limit";
  if (buyer.cash < prankInsurance.price) return "insufficient_money";
  if (buyer.hours < prankInsurance.hours) return "insufficient_hours";
  return null;
}

// ---------- compra ----------

/**
 * Compra validada (quem chama já conferiu `prankBlocker`): cobra preço, horas e Estresse de quem compra e registra a
 * pegadinha nos dois históricos. Com seguro, o alvo perde o seguro e a pegadinha fica barrada (sem efeito).
 */
export function buyPrank(state: GameState, attacker: number, target: number, effect: PrankId, placeId?: string): StepResult {
  const def = prankById(effect) as PrankDef;
  const price = prankPrice(state.players, attacker, target, effect, state.weeks);
  const sender = state.players[attacker];
  const victim = state.players[target];
  const blocked = victim.prank.insured;
  const hit: PrankHit = {
    week: state.week,
    from: attacker,
    to: target,
    effect,
    placeId: def.kind === "closePlace" ? (placeId ?? null) : null,
    price,
    blocked,
    leader: isolatedLeader(state.players, state.weeks) === target,
  };
  const paid: PlayerState = {
    ...sender,
    cash: sender.cash - price,
    hours: sender.hours - prankCounter.hours,
    stress: clampAttribute(sender.stress + prankCounter.buyerStress),
    prank: { ...sender.prank, sent: [...sender.prank.sent, hit], spent: sender.prank.spent + price },
  };
  const hitVictim: PlayerState = {
    ...victim,
    prank: { ...victim.prank, received: [...victim.prank.received, hit], insured: blocked ? false : victim.prank.insured },
  };
  const next = withPlayer(withPlayer(state, attacker, paid), target, hitVictim);
  const event: GameEvent = {
    type: "PrankSent",
    player: attacker,
    target,
    effect,
    price,
    hours: prankCounter.hours,
    blocked,
    ...(hit.placeId ? { placeId: hit.placeId } : {}),
  };
  return { state: next, events: [event] };
}

/** Compra validada do seguro (quem chama já conferiu `insuranceBlocker`). */
export function buyInsurance(state: GameState, player: number): StepResult {
  const buyer = state.players[player];
  const next: PlayerState = {
    ...buyer,
    cash: buyer.cash - prankInsurance.price,
    hours: buyer.hours - prankInsurance.hours,
    prank: { ...buyer.prank, insured: true },
  };
  return { state: withPlayer(state, player, next), events: [{ type: "InsuranceBought", player, price: prankInsurance.price, hours: prankInsurance.hours }] };
}

// ---------- efeitos ----------

/**
 * Abertura da semana de um jogador: o efeito da semana anterior some, as visitas viram as da semana passada e a
 * pegadinha comprada contra ele na semana anterior entra em vigor (ou vira só a carta do seguro, se foi barrada).
 * Trote soma Estresse; Mão leve tira da mão; Multa trava o turno até a decisão; Chiclete, Lentidão e Fechar lugar
 * ficam ativos durante a semana. Cada efeito vira uma carta com o que tirou.
 */
export function openPrankWeek(player: PlayerState, week: number): PlayerState {
  const base: PlayerState = {
    ...player,
    prank: { ...player.prank, active: null, fineDue: false, notices: [], visits: { now: {}, prev: player.prank.visits.now } },
  };
  const hits = player.prank.received.filter((hit) => hit.week === week - 1);
  let current = base;
  const notices: PrankNotice[] = [];
  for (const hit of hits) {
    if (hit.blocked) {
      notices.push({ hit, lost: noLoss });
      continue;
    }
    const applied = applyHit(current, hit);
    current = applied.player;
    notices.push({ hit, lost: applied.lost });
  }
  return { ...current, prank: { ...current.prank, notices } };
}

function applyHit(player: PlayerState, hit: PrankHit): { readonly player: PlayerState; readonly lost: PrankLoss } {
  const def = prankById(hit.effect);
  if (!def) return { player, lost: noLoss };
  const active: PrankActive = { effect: def.id, from: hit.from, placeId: hit.placeId, tripsLeft: def.trips ?? 0, hoursLeft: def.maxHours ?? 0 };
  switch (def.kind) {
    case "stress": {
      const stress = clampAttribute(player.stress + (def.stress ?? 0));
      const lost = { ...noLoss, stress: stress - player.stress };
      return { player: { ...player, stress, prank: { ...player.prank, lost: addLoss(player.prank.lost, lost) } }, lost };
    }
    case "pickpocket": {
      const amount = Math.min(def.max ?? 0, Math.floor((player.cash * (def.percent ?? 0)) / 100));
      const lost = { ...noLoss, money: amount };
      return { player: { ...player, cash: player.cash - amount, prank: { ...player.prank, lost: addLoss(player.prank.lost, lost) } }, lost };
    }
    case "fine":
      return { player: { ...player, prank: { ...player.prank, fineDue: true, active } }, lost: noLoss };
    default:
      return { player: { ...player, prank: { ...player.prank, active } }, lost: noLoss };
  }
}

/** A Multa-surpresa da semana do jogador (a definição), quando ele ainda precisa decidir. */
export function fineDef(player: Pick<PlayerState, "prank">): PrankDef | undefined {
  if (!player.prank.fineDue) return undefined;
  return prankDefs.find((def) => def.kind === "fine");
}

/** Por que a decisão da multa não vale agora (ou `null`); o turno e o evento pendente são conferidos pelo motor. */
export function fineBlocker(player: Pick<PlayerState, "prank">): FineRejection | null {
  return fineDef(player) ? null : "no_fine";
}

/**
 * Decide a multa: pagar sai da mão, depois do banco, e o que faltar vira dívida (até o teto); contestar tira as horas
 * (até as que restam). A decisão também dispensa as cartas (a carta da multa é a própria decisão). Quem chama já
 * conferiu `fineBlocker`.
 */
export function resolveFine(player: PlayerState, pay: boolean): { readonly player: PlayerState; readonly paid: number; readonly hours: number } {
  const def = fineDef(player) as PrankDef;
  const done = { ...player.prank, fineDue: false, notices: [] };
  if (pay) {
    const owed = def.amount ?? 0;
    const fromCash = Math.min(player.cash, owed);
    const fromBank = Math.min(player.bank, owed - fromCash);
    const debt = clampDebt(player.debt + (owed - fromCash - fromBank));
    const paid = fromCash + fromBank + (debt - player.debt);
    return {
      player: { ...player, cash: player.cash - fromCash, bank: player.bank - fromBank, debt, prank: { ...done, lost: addLoss(done.lost, { money: paid }) } },
      paid,
      hours: 0,
    };
  }
  const hours = Math.min(player.hours, def.contestHours ?? 0);
  return { player: { ...player, hours: player.hours - hours, prank: { ...done, lost: addLoss(done.lost, { hours }) } }, paid: 0, hours };
}

/** Conta a chegada a um lugar (só para os bots escolherem o lugar a fechar) e as horas a mais da viagem. */
export function prankAfterWalk(prank: PrankState, to: string, extra: number, active: PrankActive | null): PrankState {
  return {
    ...prank,
    active,
    lost: extra > 0 ? addLoss(prank.lost, { hours: extra }) : prank.lost,
    visits: { ...prank.visits, now: { ...prank.visits.now, [to]: (prank.visits.now[to] ?? 0) + 1 } },
  };
}

/**
 * Compras da Banca que valem agora para o jogador do turno (só na Banca): cada pegadinha aceita por alvo (Fechar lugar,
 * uma por lugar que pode fechar) e o seguro.
 */
export function legalPrankActions(state: GameState): readonly Action[] {
  const turn = state.turn;
  const actor = state.players[turn];
  if (state.phase !== "playing" || actor.placeId !== prankCounter.placeId || actor.pendingEvent || actor.prank.fineDue) return [];
  const list: Action[] = [];
  state.players.forEach((player, target) => {
    if (target === turn) return;
    for (const def of prankDefs) {
      const spots = def.kind === "closePlace" ? closablePlaces(player) : [undefined];
      for (const placeId of spots) {
        if (prankBlocker(state, turn, target, def.id, placeId) === null) list.push({ type: "Prank", effect: def.id, target, ...(placeId ? { placeId } : {}) });
      }
    }
  });
  if (insuranceBlocker(state, turn) === null) list.push({ type: "BuyInsurance" });
  return list;
}

// ---------- Banca (o que a interface mostra) ----------

export interface PrankShopEffect {
  readonly id: PrankId;
  readonly price: number;
  readonly blocker: PrankRejection | null;
}

export interface PrankShopTarget {
  readonly target: number;
  readonly name: string;
  /** O alvo está atrás de quem compra (o preço dobra). */
  readonly behind: boolean;
  readonly leader: boolean;
  readonly effects: readonly PrankShopEffect[];
  /** Lugares que podem ser fechados para este alvo. */
  readonly places: readonly string[];
}

export interface PrankShop {
  readonly targets: readonly PrankShopTarget[];
  readonly insurance: { readonly price: number; readonly blocker: PrankRejection | null; readonly insured: boolean };
  /** Pegadinhas que o jogador já mandou na partida (a escalada do preço). */
  readonly sentCount: number;
  /** Variação do papel no preço. */
  readonly roleModifier: number;
}

/**
 * A Banca do ponto de vista de `viewer`: para cada outro jogador, cada efeito com o preço final e o motivo da recusa
 * (Fechar lugar sem lugar escolhido mostra o motivo dos outros limites; o lugar é conferido na compra).
 */
export function prankShop(state: GameState, viewer: number): PrankShop {
  const leader = isolatedLeader(state.players, state.weeks);
  const me = state.players[viewer];
  const targets = state.players.flatMap((player, target): PrankShopTarget[] => {
    if (target === viewer) return [];
    const places = closablePlaces(player);
    return [
      {
        target,
        name: player.name,
        behind: isBehind(state.players, viewer, target, state.weeks),
        leader: leader === target,
        places,
        effects: prankDefs.map((def) => {
          const place = def.kind === "closePlace" ? places[0] : undefined;
          const blocker = prankBlocker(state, viewer, target, def.id, place);
          return { id: def.id, price: prankPrice(state.players, viewer, target, def.id, state.weeks), blocker: def.kind === "closePlace" && places.length === 0 && blocker === "need_place" ? "place_protected" : blocker };
        }),
      },
    ];
  });
  return {
    targets,
    insurance: { price: prankInsurance.price, blocker: insuranceBlocker(state, viewer), insured: me.prank.insured },
    sentCount: me.prank.sent.length,
    roleModifier: pranksCostModifier(me),
  };
}

// ---------- bots ----------

/** Amostra estável da semana para o bot (não gasta o RNG da partida): depende da semana, do lugar e do começo da semana. */
export function botPrankRoll(state: GameState, player: number, salt: number, n: number): number {
  const p = state.players[player];
  const start = p.weekStart;
  let seed = (Math.imul(state.week, 0x9e3779b1) ^ Math.imul(player + 1, 0x85ebca6b) ^ Math.imul(salt, 0xc2b2ae35)) >>> 0;
  seed = (seed ^ Math.imul(start.money + 10_000, 0x27d4eb2f) ^ Math.imul(start.health + 1, 0x165667b1)) >>> 0;
  seed = (seed ^ Math.imul(start.education + 1, 0x7feb352d) ^ Math.imul(start.happiness + 1, 0x846ca68b) ^ Math.imul(start.stress + 1, 0x2c1b3c6d)) >>> 0;
  return drawBelow(nextRandom(seed), n).value;
}

/**
 * Os efeitos que o perfil (ou estratégia) do bot tenta, na ordem. Fora da tabela, sorteia uma das 1ªs opções dos
 * perfis (`fallback`) e segue a ordem do perfil que a tem (a 1ª opção, depois a 2ª).
 */
export function botPrankEffects(state: GameState, player: number, key: string | null): readonly PrankId[] {
  const table = prankBots.effects as Readonly<Record<string, readonly string[]>>;
  const known = (list: readonly string[]) => list.filter((id): id is PrankId => prankById(id) !== undefined);
  const listed = key ? table[key] : undefined;
  if (listed) return known(listed);
  const fallback = known(prankBots.fallback);
  if (fallback.length === 0) return [];
  const pick = fallback[botPrankRoll(state, player, 3, fallback.length)];
  return known(Object.values(table).find((list) => list[0] === pick) ?? [pick]);
}

/**
 * Efeitos que já têm `overusedShareBps` ou mais das pegadinhas compradas na partida (todos os jogadores, inclusive as
 * barradas pelo seguro).
 */
export function overusedPranks(state: GameState): ReadonlySet<PrankId> {
  const sent = state.players.flatMap((player) => player.prank.sent);
  const counts = new Map<PrankId, number>();
  for (const hit of sent) counts.set(hit.effect, (counts.get(hit.effect) ?? 0) + 1);
  return new Set([...counts].filter(([, count]) => count * 10_000 >= sent.length * prankBots.overusedShareBps).map(([id]) => id));
}

/** A ordem de efeitos do bot com os efeitos muito usados na partida (`overusedPranks`) por último. */
export function botPrankOrder(state: GameState, effects: readonly PrankId[]): readonly PrankId[] {
  const overused = overusedPranks(state);
  return [...effects.filter((id) => !overused.has(id)), ...effects.filter((id) => overused.has(id))];
}

/** O lugar permitido que o alvo mais visitou na semana anterior (empate: a ordem do mapa); `null` se nenhum. */
export function mostVisitedClosable(target: PlayerState): string | null {
  let best: string | null = null;
  let count = 0;
  for (const id of closablePlaces(target)) {
    const visits = target.prank.visits.prev[id] ?? 0;
    if (visits > count) {
      best = id;
      count = visits;
    }
  }
  return best;
}

export interface BotPrankPlan {
  readonly target: number;
  readonly effect: PrankId;
  readonly placeId?: string;
  readonly price: number;
}

/**
 * A pegadinha que o bot quer mandar nesta semana (ou `null`), conferida como se ele já estivesse na Banca com as horas
 * da compra. Regra fixa: a partir de `fromWeek`, chance `chanceBps` por semana (amostra estável da semana), com
 * `minCash` em mão e preço até `maxShareBps` da mão. Alvo: o líder do placar (fora o próprio bot), senão o 2º. Em
 * `closeChanceBps` das compras tenta Fechar lugar no lugar que o alvo mais visitou na semana anterior; senão segue a
 * ordem de efeitos do perfil, com os efeitos muito usados na partida por último (`botPrankOrder`).
 */
export function botPrankPlan(state: GameState, player: number, key: string | null): BotPrankPlan | null {
  const me = state.players[player];
  if (state.week < prankBots.fromWeek || me.cash < prankBots.minCash) return null;
  if (me.prank.sent.some((hit) => hit.week === state.week)) return null;
  if (botPrankRoll(state, player, 1, 10_000) >= prankBots.chanceBps) return null;
  const atCounter: GameState = { ...state, players: state.players.map((p, i) => (i === player ? { ...p, placeId: prankCounter.placeId, hours: Math.max(p.hours, prankCounter.hours) } : p)) };
  const order = rankPlayers(state.players, state.weeks).ranking.map((row) => row.player).filter((index) => index !== player).slice(0, 2);
  const closing = botPrankRoll(state, player, 2, 10_000) < prankBots.closeChanceBps;
  const close = prankDefs.find((def) => def.kind === "closePlace")?.id;
  const effects = botPrankOrder(state, botPrankEffects(state, player, key));
  const affordable = (price: number) => price * 10_000 <= me.cash * prankBots.maxShareBps;
  for (const target of order) {
    if (closing && close) {
      const placeId = mostVisitedClosable(state.players[target]) ?? undefined;
      const price = prankPrice(state.players, player, target, close, state.weeks);
      if (placeId && prankBlocker(atCounter, player, target, close, placeId) === null && affordable(price)) return { target, effect: close, placeId, price };
    }
    for (const effect of effects) {
      const price = prankPrice(state.players, player, target, effect, state.weeks);
      if (prankBlocker(atCounter, player, target, effect) === null && affordable(price)) return { target, effect, price };
    }
  }
  return null;
}

/** O bot quer o seguro: já foi alvo `afterHits` vezes, não tem seguro e tem `minCash` em mão (e a Banca vende). */
export function botWantsInsurance(state: GameState, player: number): boolean {
  const me = state.players[player];
  return (
    !me.prank.insured &&
    me.prank.received.length >= prankBots.insurance.afterHits &&
    me.cash >= Math.max(prankBots.insurance.minCash, prankInsurance.price) &&
    prankWeekBlocker("insurance", state.week, state.weeks) === null
  );
}

/** O bot paga a multa quando mão + banco cobrem; senão contesta. */
export function botPaysFine(player: Pick<PlayerState, "cash" | "bank" | "prank">): boolean {
  const def = fineDef(player);
  return def !== undefined && player.cash + player.bank >= (def.amount ?? 0);
}
