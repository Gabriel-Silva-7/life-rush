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
  /** Perda proporcional da mão: `percent`% do dinheiro em mão (arredondado para baixo), no máximo `max`. Nunca toca no banco. */
  readonly cashLoss?: { readonly percent: number; readonly max: number };
  /** Refeições que a opção dá na semana (contam para o mínimo de refeições). */
  readonly meals?: number;
  /** Opção social (festa, convite, encontro): conta para o papel que pontua eventos sociais. */
  readonly social?: boolean;
}

export interface EventDef {
  readonly id: string;
  /** Peso fixo no sorteio. Ausente quando o peso depende da mão (`cashWeights`). */
  readonly weight?: number;
  /**
   * Peso que depende do dinheiro em mão no começo da semana: pares `[mão mínima, peso]`. Vale o par de maior mão
   * mínima atingida; abaixo de todas, o peso é 0 (o evento não sai).
   */
  readonly cashWeights?: readonly (readonly [number, number])[];
  /**
   * Janela de semanas `[primeira, última]` em que a carta pode sair. Uma carta com janela sai no máximo uma vez por
   * partida para cada jogador. Sem janela, a carta pode sair em qualquer semana fora do histórico recente.
   */
  readonly weeks?: readonly [number, number];
  readonly label: string;
  readonly blurb: string;
  readonly source: string;
  readonly options: readonly EventOption[];
}

export const eventDefs: readonly EventDef[] = eventsData.events as readonly EventDef[];
export const eventsVersion = eventsData.version;
export const recentEventLimit = eventsData.recentLimit;

/** Peso do evento no sorteio para quem tem `cash` em mão: o fixo ou o da maior faixa de `cashWeights` atingida. */
export function eventWeight(event: EventDef, cash: number): number {
  if (!event.cashWeights) return event.weight ?? 0;
  let best: readonly [number, number] | null = null;
  for (const band of event.cashWeights) if (cash >= band[0] && (!best || band[0] > best[0])) best = band;
  return best ? best[1] : 0;
}

/** A carta pode sair na semana dada (sem janela, sempre). */
export function inEventWindow(event: Pick<EventDef, "weeks">, week: number): boolean {
  return !event.weeks || (week >= event.weeks[0] && week <= event.weeks[1]);
}

/** A carta tem janela de semanas e, por isso, sai no máximo uma vez por partida. */
export function isOncePerGame(id: string): boolean {
  return eventById(id)?.weeks !== undefined;
}

/**
 * Histórico pessoal depois de um sorteio: as cartas com janela ficam para sempre (não se repetem na partida) e as demais
 * só as últimas `recentEventLimit`, do mais antigo ao mais recente.
 */
export function nextEventHistory(recentEvents: readonly string[], drawn: string): readonly string[] {
  const all = [...recentEvents, drawn];
  let drop = all.filter((id) => !isOncePerGame(id)).length - recentEventLimit;
  return all.filter((id) => isOncePerGame(id) || drop-- <= 0);
}

/**
 * Uma amostra do PRNG entre os pesos dos eventos elegíveis (fora do histórico, dentro da janela de semanas e com peso
 * para a mão), na ordem da tabela.
 */
export function drawEvent(rngState: number, recentEvents: readonly string[], cash: number, week: number): { readonly id: string; readonly rngState: number } {
  const eligible = eventDefs
    .filter((event) => !recentEvents.includes(event.id) && inEventWindow(event, week))
    .map((event) => ({ id: event.id, weight: eventWeight(event, cash) }))
    .filter((event) => event.weight > 0);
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

/** Perda proporcional da mão: `percent`% do que há em mão, arredondado para baixo, no máximo `max`. */
export function cashShareLoss(cash: number, loss: NonNullable<EventOption["cashLoss"]>): number {
  return Math.min(loss.max, Math.floor((cash * loss.percent) / 100));
}

/** Por que a opção não pode ser escolhida agora (ou `null`). Mesma função para as regras, os bots e a interface. */
export function optionBlocker(player: Pick<PlayerState, "cash" | "hours">, option: EventOption): EventRejection | null {
  const cost = option.money ?? 0;
  // Compras e eventos saem da mão: sem o valor em mão a opção fica indisponível.
  if (cost < 0 && player.cash + cost < 0) return "insufficient_money";
  if (player.hours + (option.hours ?? 0) < 0) return "insufficient_hours";
  return null;
}

/** Aplica a opção (com clamp) e devolve as variações reais e as horas gastas. */
export function applyOption(
  player: PlayerState,
  option: EventOption,
): { readonly player: PlayerState; readonly deltas: Deltas; readonly hours: number } {
  // `0 - x` (e não `-x`): uma opção sem horas dá 0, nunca −0 (o registro dos turnos vai e volta em JSON).
  const hours = 0 - (option.hours ?? 0);
  const money = (option.money ?? 0) - (option.cashLoss ? cashShareLoss(player.cash, option.cashLoss) : 0);
  const result = applyChange(player, { hours, money, effects: option.effects, leisure: option.leisure, meals: option.meals });
  return { ...result, hours };
}
