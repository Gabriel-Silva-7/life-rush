import balance from "../content/balance.json";
import map from "../content/map.json";
import type { Attribute, Deltas, GameState, Place, PlayerState, Stats, WeatherId } from "./types";

export const places: readonly Place[] = map.places;
export const attributes: readonly Attribute[] = ["health", "education", "happiness", "stress"];

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const range = balance.limits.attribute;
export const clampAttribute = (value: number) => clamp(value, range.min, range.max);
export const clampCash = (value: number) => clamp(value, balance.limits.cash.min, balance.limits.cash.max);
export const clampBank = (value: number) => clamp(value, balance.limits.bank.min, balance.limits.bank.max);
export const clampDebt = (value: number) => clamp(value, balance.limits.debt.min, balance.limits.debt.max);
export const clampFridge = (value: number) => clamp(value, balance.limits.fridge.min, balance.limits.fridge.max);
export const clampClothes = (value: number) => clamp(value, balance.limits.clothes.min, balance.limits.clothes.max);

export function placeById(id: string): Place | undefined {
  return places.find((place) => place.id === id);
}

/** Horas extras de caminhada do clima (chuva: +1 h). */
export function weatherExtra(weather: WeatherId): number {
  return balance.weather.options.find((option) => option.id === weather)?.walkExtra ?? 0;
}

/** Teto das horas de chuva por jogador na semana (`null` = sem teto). */
export const walkExtraWeekCap: number | null = balance.weather.walkExtraWeekCap;

/**
 * Horas de chuva desta viagem a pé para quem já pagou `paid` horas de chuva na semana: o extra do clima, até o que ainda
 * cabe no teto semanal.
 */
export function weatherExtraFor(weather: WeatherId, paid = 0): number {
  const extra = weatherExtra(weather);
  return walkExtraWeekCap === null ? extra : Math.max(0, Math.min(extra, walkExtraWeekCap - paid));
}

const walkRule = balance.transport.walk;

/** Dois lugares do mesmo prédio (marcado em `content/map.json`): o deslocamento entre eles é só subir ou descer. */
export function sameBuilding(from: Pick<Place, "building">, to: Pick<Place, "building">): boolean {
  return from.building !== undefined && from.building === to.building;
}

/**
 * Custo-base da viagem: `base + floor(|zonaA − zonaB| ÷ zoneDivisor)` (`balance.transport.walk`) entre prédios diferentes;
 * 0 dentro do mesmo prédio. A pé, sem clima nem bônus.
 */
export function baseHours(from: Pick<Place, "zone" | "building">, to: Pick<Place, "zone" | "building">): number {
  return sameBuilding(from, to) ? 0 : walkRule.base + Math.floor(Math.abs(from.zone - to.zone) / walkRule.zoneDivisor);
}

/** Custo da caminhada a pé: base mais o extra do clima (o ônibus e o carro não o sentem; no mesmo prédio não há clima). */
export function walkCost(from: Place, to: Place, weather: WeatherId = "normal"): number {
  return sameBuilding(from, to) ? 0 : baseHours(from, to) + weatherExtra(weather);
}

/** Dinheiro total: mão mais banco, menos dívida. É o número da pontuação, do placar e do objetivo de poupar. */
export function moneyOf(player: Pick<PlayerState, "cash" | "bank" | "debt">): number {
  return player.cash + player.bank - player.debt;
}

export function statsOf(player: PlayerState): Stats {
  return {
    money: moneyOf(player),
    health: player.health,
    education: player.education,
    happiness: player.happiness,
    stress: player.stress,
  };
}

export function withPlayer(state: GameState, index: number, player: PlayerState): GameState {
  return { ...state, players: state.players.map((current, i) => (i === index ? player : current)) };
}

/**
 * Mudança pedida (oferta ou opção de evento). Dinheiro e atributos são variações; `hours` é custo (positivo).
 * `money` entra e sai da mão (o banco e a dívida só mudam no banco e na virada da semana).
 */
export interface Change {
  readonly hours?: number;
  readonly money?: number;
  readonly effects?: Readonly<Partial<Record<Attribute, number>>>;
  readonly fridge?: number;
  readonly meals?: number;
  readonly leisure?: number;
}

const gains = balance.gains;

/** Ganho de um atributo com a faixa alta: acima do limiar, os ganhos positivos valem a metade (pelo menos 1). */
export function gainInRange(before: number, delta: number): number {
  return delta > 0 && before >= gains.highThreshold
    ? Math.max(1, Math.floor(delta / gains.highDivisor))
    : delta;
}

/** O que `applyChange` lê e escreve do jogador (vale para o estado completo e para a projeção da interface). */
export type ChangeActor = Pick<
  PlayerState,
  "health" | "education" | "happiness" | "stress" | "cash" | "fridge" | "hours" | "mealsThisWeek" | "leisureThisWeek"
>;

/** Aplica a mudança com clamp após cada efeito e devolve as variações realmente aplicadas. */
export function applyChange<P extends ChangeActor>(player: P, change: Change): { readonly player: P; readonly deltas: Deltas } {
  const leisure = change.leisure ?? 0;
  const happiness = change.effects?.happiness ?? 0;
  const limit: number | null = gains.leisureLimit;
  const cappedHappiness = leisure > 0 && limit !== null && player.leisureThisWeek >= limit ? Math.min(0, happiness) : happiness;
  const next = {
    health: clampAttribute(player.health + gainInRange(player.health, change.effects?.health ?? 0)),
    education: clampAttribute(player.education + gainInRange(player.education, change.effects?.education ?? 0)),
    happiness: clampAttribute(player.happiness + gainInRange(player.happiness, cappedHappiness)),
    stress: clampAttribute(player.stress + (change.effects?.stress ?? 0)),
  };
  const cash = clampCash(player.cash + (change.money ?? 0));
  const fridge = clampFridge(player.fridge + (change.fridge ?? 0));
  const meals = change.meals ?? 0;
  return {
    player: {
      ...player,
      ...next,
      cash,
      fridge,
      hours: player.hours - (change.hours ?? 0),
      mealsThisWeek: player.mealsThisWeek + meals,
      leisureThisWeek: player.leisureThisWeek + leisure,
    },
    deltas: {
      money: cash - player.cash,
      health: next.health - player.health,
      education: next.education - player.education,
      happiness: next.happiness - player.happiness,
      stress: next.stress - player.stress,
      fridge: fridge - player.fridge,
      meals,
    },
  };
}
