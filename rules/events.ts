import balance from "../content/balance.json";
import eventsData from "../content/events.json";
import { applyChange } from "./core";
import type { ChangeActor } from "./core";
import { drawBelow } from "./rng";
import type { Attribute, Deltas, EventRejection, PlayerState } from "./types";

/** Perda proporcional da mão: `percent`% do dinheiro em mão (arredondado para baixo), no máximo `max`. */
export interface CashLoss {
  readonly percent: number;
  readonly max: number;
}

/** Um dos dois desfechos de uma opção com sorteio: o que se soma ao custo fixo da opção. */
export interface EventOutcome {
  readonly money?: number;
  readonly cashLoss?: CashLoss;
  readonly effects?: Readonly<Partial<Record<Attribute, number>>>;
}

/** Sorteio de uma opção: `chance`% de `success`, senão `failure`. Usa uma amostra do PRNG do jogo na escolha. */
export interface EventRisk {
  readonly chance: number;
  readonly success: EventOutcome;
  readonly failure: EventOutcome;
}

/** Escala das horas das opções de evento, em bps (`balance.eventHours.scaleBps`). */
const eventHoursScale = balance.eventHours.scaleBps;

export interface EventOption {
  readonly label: string;
  /** Variação de horas (negativo = custo). */
  readonly hours?: number;
  /** Variação de dinheiro (negativo = custo). */
  readonly money?: number;
  readonly effects?: Readonly<Partial<Record<Attribute, number>>>;
  readonly leisure?: number;
  /** Perda proporcional da mão: `percent`% do dinheiro em mão (arredondado para baixo), no máximo `max`. Nunca toca no banco. */
  readonly cashLoss?: CashLoss;
  /** Sorteio de sucesso ou falha, somado ao custo fixo da opção. */
  readonly risk?: EventRisk;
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
/** Maior número de horas que uma opção de evento devolve à semana (as horas podem passar da semana cheia nesse tanto). */
export const eventHoursGain = Math.max(0, ...eventDefs.flatMap((event) => event.options.map((option) => optionHours(option))));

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
export function cashShareLoss(cash: number, loss: CashLoss): number {
  return Math.min(loss.max, Math.floor((cash * loss.percent) / 100));
}

/** Pior custo fixo em dinheiro da opção: o da opção mais o pior `money` dos desfechos do sorteio. */
function worstMoney(option: EventOption): number {
  const risk = option.risk ? Math.min(0, option.risk.success.money ?? 0, option.risk.failure.money ?? 0) : 0;
  return (option.money ?? 0) + risk;
}

/** Por que a opção não pode ser escolhida agora (ou `null`). Mesma função para as regras, os bots e a interface. */
/**
 * Horas que a opção custa de fato (negativas = custo): o custo do conteúdo escalado por `balance.eventHours.scaleBps`,
 * arredondado para cima em módulo (1→1, 2→1, 3→2 com 5000). Ganhos de horas, se houver, ficam como estão.
 */
export function optionHours(option: Pick<EventOption, "hours">): number {
  const raw = option.hours ?? 0;
  if (raw >= 0) return raw;
  return -Math.ceil((-raw * eventHoursScale) / 10_000);
}

export function optionBlocker(player: Pick<PlayerState, "cash" | "hours">, option: EventOption): EventRejection | null {
  const cost = worstMoney(option);
  // Compras e eventos saem da mão: sem o valor em mão (no pior desfecho) a opção fica indisponível.
  if (cost < 0 && player.cash + cost < 0) return "insufficient_money";
  if (player.hours + optionHours(option) < 0) return "insufficient_hours";
  return null;
}

const lossOf = (cash: number, loss: CashLoss | undefined) => (loss ? cashShareLoss(cash, loss) : 0);

/**
 * Aplica a opção (com clamp) e devolve as variações reais e as horas gastas. Numa opção com sorteio, `lucky` diz qual
 * desfecho vale (`true` = sucesso); sem sorteio, `lucky` é ignorado.
 */
export function applyOption<P extends ChangeActor>(
  player: P,
  option: EventOption,
  lucky = true,
): { readonly player: P; readonly deltas: Deltas; readonly hours: number } {
  // `0 - x` (e não `-x`): uma opção sem horas dá 0, nunca −0 (o registro dos turnos vai e volta em JSON).
  const hours = 0 - optionHours(option);
  const outcome = option.risk ? (lucky ? option.risk.success : option.risk.failure) : undefined;
  const money = (option.money ?? 0) + (outcome?.money ?? 0) - lossOf(player.cash, option.cashLoss) - lossOf(player.cash, outcome?.cashLoss);
  const effects: Partial<Record<Attribute, number>> = { ...option.effects };
  for (const [key, value] of Object.entries(outcome?.effects ?? {}) as [Attribute, number][]) effects[key] = (effects[key] ?? 0) + value;
  const result = applyChange(player, { hours, money, effects, leisure: option.leisure, meals: option.meals });
  return { ...result, hours };
}

/** Um desfecho possível da opção: a chance em % e as variações reais que ele aplicaria a quem escolhe agora. */
export interface OptionOutcomePreview {
  readonly chance: number;
  /** `true` = sucesso, `false` = falha; ausente numa opção sem sorteio. */
  readonly lucky?: boolean;
  readonly deltas: Deltas;
}

/**
 * Prévia da opção para quem escolhe agora: horas gastas e os desfechos possíveis (um só, com 100%, sem sorteio; o
 * sucesso e a falha, com as chances, numa opção com sorteio). Usa `applyOption`, então mostra o que `step` aplicaria.
 */
export function previewOption(player: ChangeActor, option: EventOption): { readonly hours: number; readonly outcomes: readonly OptionOutcomePreview[] } {
  if (!option.risk) {
    const applied = applyOption(player, option);
    return { hours: applied.hours, outcomes: [{ chance: 100, deltas: applied.deltas }] };
  }
  const success = applyOption(player, option, true);
  const failure = applyOption(player, option, false);
  return {
    hours: success.hours,
    outcomes: [
      { chance: option.risk.chance, lucky: true, deltas: success.deltas },
      { chance: 100 - option.risk.chance, lucky: false, deltas: failure.deltas },
    ],
  };
}

/** Sorteio da opção com o PRNG do jogo: uma amostra em [0, 100) abaixo de `chance` é sucesso. */
export function drawRisk(rngState: number, risk: EventRisk): { readonly lucky: boolean; readonly rngState: number } {
  const draw = drawBelow(rngState, 100);
  return { lucky: draw.value < risk.chance, rngState: draw.rngState };
}
