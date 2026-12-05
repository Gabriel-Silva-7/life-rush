import balance from "../content/balance.json";
import map from "../content/map.json";
import type { Attribute, Deltas, GameState, Place, PlayerState, Stats, WeatherId } from "./types";

export const places: readonly Place[] = map.places;
export const attributes: readonly Attribute[] = ["health", "education", "happiness", "stress"];

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const range = balance.limits.attribute;
export const clampAttribute = (value: number) => clamp(value, range.min, range.max);
export const clampMoney = (value: number) => clamp(value, balance.limits.money.min, balance.limits.money.max);
export const clampFridge = (value: number) => clamp(value, balance.limits.fridge.min, balance.limits.fridge.max);
export const clampClothes = (value: number) => clamp(value, balance.limits.clothes.min, balance.limits.clothes.max);

export function placeById(id: string): Place | undefined {
  return places.find((place) => place.id === id);
}

/** Horas extras de caminhada do clima (chuva: +1 h). */
export function weatherExtra(weather: WeatherId): number {
  return balance.weather.options.find((option) => option.id === weather)?.walkExtra ?? 0;
}

/** Custo-base da viagem: `1 + |zonaA − zonaB|` (entre lugares diferentes), a pé, sem clima nem bônus. */
export function baseHours(from: Pick<Place, "zone">, to: Pick<Place, "zone">): number {
  return 1 + Math.abs(from.zone - to.zone);
}

/** Custo da caminhada a pé: base mais o extra do clima (o ônibus e o carro não o sentem; ver `travelQuote`). */
export function walkCost(from: Place, to: Place, weather: WeatherId = "normal"): number {
  return baseHours(from, to) + weatherExtra(weather);
}

export function statsOf(player: PlayerState): Stats {
  return {
    money: player.money,
    health: player.health,
    education: player.education,
    happiness: player.happiness,
    stress: player.stress,
  };
}

export function withPlayer(state: GameState, index: number, player: PlayerState): GameState {
  return { ...state, players: state.players.map((current, i) => (i === index ? player : current)) };
}

/** Mudança pedida (oferta ou opção de evento). Dinheiro e atributos são variações; `hours` é custo (positivo). */
export interface Change {
  readonly hours?: number;
  readonly money?: number;
  readonly effects?: Readonly<Partial<Record<Attribute, number>>>;
  readonly fridge?: number;
  readonly meals?: number;
  readonly leisure?: number;
}

const gains = balance.gains;

function gainInRange(before: number, delta: number): number {
  return delta > 0 && before >= gains.highThreshold
    ? Math.max(1, Math.floor(delta / gains.highDivisor))
    : delta;
}

/** Aplica a mudança com clamp após cada efeito e devolve as variações realmente aplicadas. */
export function applyChange(player: PlayerState, change: Change): { readonly player: PlayerState; readonly deltas: Deltas } {
  const leisure = change.leisure ?? 0;
  const happiness = change.effects?.happiness ?? 0;
  const cappedHappiness = leisure > 0 && player.leisureThisWeek >= gains.leisureLimit ? Math.min(0, happiness) : happiness;
  const next = {
    health: clampAttribute(player.health + gainInRange(player.health, change.effects?.health ?? 0)),
    education: clampAttribute(player.education + gainInRange(player.education, change.effects?.education ?? 0)),
    happiness: clampAttribute(player.happiness + gainInRange(player.happiness, cappedHappiness)),
    stress: clampAttribute(player.stress + (change.effects?.stress ?? 0)),
  };
  const money = clampMoney(player.money + (change.money ?? 0));
  const fridge = clampFridge(player.fridge + (change.fridge ?? 0));
  const meals = change.meals ?? 0;
  return {
    player: {
      ...player,
      ...next,
      money,
      fridge,
      hours: player.hours - (change.hours ?? 0),
      mealsThisWeek: player.mealsThisWeek + meals,
      leisureThisWeek: player.leisureThisWeek + leisure,
    },
    deltas: {
      money: money - player.money,
      health: next.health - player.health,
      education: next.education - player.education,
      happiness: next.happiness - player.happiness,
      stress: next.stress - player.stress,
      fridge: fridge - player.fridge,
      meals,
    },
  };
}
