import eventsData from "../content/events.json";
import { applyChange } from "./core";
import { drawBelow } from "./rng";
import type { Attribute, Deltas, EventRejection, PlayerState } from "./types";

export interface EventOption {
  readonly label: string;
  /** Variação de horas (negativo = custo). */
  readonly hours?: number;
  /** Variação de dinheiro (negativo = custo). */
  readonly money?: number;
  readonly effects?: Readonly<Partial<Record<Attribute, number>>>;
  readonly leisure?: number;
}

export interface EventDef {
  readonly id: string;
  readonly weight: number;
  readonly label: string;
  readonly blurb: string;
  readonly source: string;
  readonly options: readonly EventOption[];
}

export const eventDefs: readonly EventDef[] = eventsData.events;
export const eventsVersion = eventsData.version;
export const recentEventLimit = eventsData.recentLimit;

/** Uma amostra do PRNG entre os pesos dos eventos elegíveis, na ordem da tabela. */
export function drawEvent(rngState: number, recentEvents: readonly string[]): { readonly id: string; readonly rngState: number } {
  const eligible = eventDefs.filter((event) => !recentEvents.includes(event.id));
  const draw = drawBelow(rngState, eligible.reduce((total, event) => total + event.weight, 0));
  let end = 0;
  for (const event of eligible) {
    end += event.weight;
    if (draw.value < end) return { id: event.id, rngState: draw.rngState };
  }
  throw new Error("Nenhum evento elegível para sorteio");
}

export function eventById(id: string): EventDef | undefined {
  return eventDefs.find((event) => event.id === id);
}

/** Por que a opção não pode ser escolhida agora (ou `null`). Mesma função para as regras, os bots e a interface. */
export function optionBlocker(player: Pick<PlayerState, "money" | "hours">, option: EventOption): EventRejection | null {
  const cost = option.money ?? 0;
  if (cost < 0 && player.money + cost < 0) return "insufficient_money";
  if (player.hours + (option.hours ?? 0) < 0) return "insufficient_hours";
  return null;
}

/** Aplica a opção (com clamp) e devolve as variações reais e as horas gastas. */
export function applyOption(
  player: PlayerState,
  option: EventOption,
): { readonly player: PlayerState; readonly deltas: Deltas; readonly hours: number } {
  const hours = -(option.hours ?? 0);
  const result = applyChange(player, { hours, money: option.money, effects: option.effects, leisure: option.leisure });
  return { ...result, hours };
}
