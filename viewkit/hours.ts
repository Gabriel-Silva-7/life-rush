// Quanto uma coisa custa em horas, caminhada incluída. TS puro e testado, sem conta própria: o tempo da viagem vem de
// `travelQuote` e o da ação de `actionPreview` (que usa `offerHours`), as mesmas funções que o motor usa ao cobrar.
// Serve ao relógio da semana (prévia ao passar o mouse, tocar ou focar) e a qualquer outra prévia de ação.
import balance from "../content/balance.json";
import { actionPreview, bankHours, bankPlaceId, findOffer, places, prankCounter, travelQuote } from "../rules";
import type { BankOp, GameView, Offer, PlayerState, TravelMode, TravelQuote } from "../rules";
import { bankOpLabels, placeLabel } from "./describe";
import type { LabelResolver } from "./describe";
import { shortWeekText, takesTime, weekLength, weekPhase } from "./time";

/** Horas de uma semana cheia: o círculo inteiro do relógio. */
export const weekHours = balance.hoursPerWeek;

/** Quanto algo consome do relógio: a caminhada até o lugar e a ação em si (cada uma pode ser 0). */
export interface HoursCost {
  /** Horas da viagem até o lugar (0 quando já se está nele). Já com modo, clima e bônus de sono. */
  readonly walk: number;
  /** Horas da ação em si, já com o bônus de sono que sobra depois da caminhada (0 numa viagem sem ação). */
  readonly action: number;
  readonly total: number;
  /** Como se vai até o lugar quando há caminhada. */
  readonly mode: TravelMode;
}

/** O que está sendo visto: ir a um lugar, ou fazer uma ação (num lugar qualquer, não só no atual). */
export type HoursTarget =
  | { readonly kind: "trip"; readonly to: string; readonly mode?: TravelMode }
  | { readonly kind: "action"; readonly placeId: string; readonly actionId: string; readonly jobId?: string; readonly mode?: TravelMode }
  | { readonly kind: "bank"; readonly op: BankOp; readonly mode?: TravelMode }
  /** Compra na Banca do Zoeiro (pegadinha ou seguro): `label` é o nome do item e `hours` as horas da compra. */
  | { readonly kind: "counter"; readonly label: string; readonly hours: number; readonly mode?: TravelMode };

/** Prévia pronta para o relógio: o custo, o rótulo e o quanto falta para caber (0 quando cabe). */
export interface HoursPreview extends HoursCost {
  readonly kind: HoursTarget["kind"];
  /** Nome curto do que se vê (“Turno de Atendente”, “Ir para Mercado”). */
  readonly label: string;
  /** Horas que faltam para caber nas que restam. */
  readonly missing: number;
  readonly fits: boolean;
}

function placeOf(id: string) {
  return places.find((place) => place.id === id);
}

/** A cotação da viagem do lugar atual até `to` (`null` quando já se está lá ou o lugar não existe). */
export function walkQuote(state: GameView, to: string, mode: TravelMode = "foot"): TravelQuote | null {
  const from = placeOf(state.placeId);
  const target = placeOf(to);
  if (!from || !target || from.id === target.id) return null;
  return travelQuote(state.player, state.weather, from, target, mode, undefined, state.news);
}

/** Custo de ir ao lugar `to` (sem ação): o tempo da cotação de viagem. `null` quando já se está lá. */
export function tripCost(state: GameView, to: string, mode: TravelMode = "foot"): HoursCost | null {
  const quote = walkQuote(state, to, mode);
  return quote ? { walk: quote.hours, action: 0, total: quote.hours, mode } : null;
}

/**
 * Custo de fazer `offer`: a caminhada até o lugar dela (se não estiver lá) mais a ação. O bônus de sono que a caminhada
 * usa já sai da conta da ação, como acontece quando as duas coisas são feitas em sequência.
 */
export function actionCost(state: GameView, offer: Offer, mode: TravelMode = "foot"): HoursCost {
  const preview = actionPreview(state.player, state.weather, offer, { mode });
  return { walk: preview.walkHours, action: preview.actionHours, total: preview.totalHours, mode };
}

/**
 * Custo de uma operação no banco: a caminhada até ele (se não estiver lá) mais a operação. Quem já pagou a visita e
 * continua no banco não paga de novo; quem chega é uma visita nova e paga as horas dela.
 */
export function bankCost(state: GameView, mode: TravelMode = "foot"): HoursCost {
  const quote = walkQuote(state, bankPlaceId, mode);
  const walk = quote?.hours ?? 0;
  const action = bankHours({ bankVisitPaid: quote ? false : state.player.bankVisitPaid });
  return { walk, action, total: walk + action, mode };
}

/** Quantas horas faltam para o custo caber nas que restam (0 quando cabe). */
export function hoursMissing(state: Pick<GameView, "hours">, cost: Pick<HoursCost, "total">): number {
  return Math.max(0, cost.total - state.hours);
}

/** Prévia do alvo para o estado atual; `null` quando o alvo não existe ou não custa nada (já se está no lugar). */
export function hoursPreview(state: GameView, target: HoursTarget, labelOf?: LabelResolver): HoursPreview | null {
  const mode = target.mode ?? "foot";
  let cost: HoursCost | null;
  let label: string;
  if (target.kind === "trip") {
    cost = tripCost(state, target.to, mode);
    label = `Ir para ${placeLabel(target.to, labelOf)}`;
  } else if (target.kind === "bank") {
    cost = bankCost(state, mode);
    label = bankOpLabels[target.op];
  } else if (target.kind === "counter") {
    const walk = walkQuote(state, prankCounter.placeId, mode)?.hours ?? 0;
    cost = { walk, action: target.hours, total: walk + target.hours, mode };
    label = target.label;
  } else {
    const offer = findOffer(target.placeId, target.actionId, target.jobId);
    cost = offer ? actionCost(state, offer, mode) : null;
    label = offer?.label ?? "";
  }
  if (!cost) return null;
  const missing = hoursMissing(state, cost);
  return { ...cost, kind: target.kind, label, missing, fits: missing === 0 };
}

const walkWord = (mode: TravelMode) => (mode === "foot" ? "caminhada" : "viagem");

/** Como o custo se divide, em palavras e sem número: “caminhada + ação”, “só a caminhada”, “leva um tempo”. */
export function costBreakdown(cost: Pick<HoursCost, "walk" | "action" | "mode">): string {
  if (cost.walk > 0 && cost.action > 0) return `${walkWord(cost.mode)} + ação`;
  if (cost.walk > 0) return `só a ${walkWord(cost.mode)}`;
  return takesTime(cost.action);
}

/** Etiqueta curta da prévia ao lado da barra, sem número: “leva um tempo”, “leva um tempo · caminhada + ação”. */
export function previewNoteText(preview: HoursPreview): string {
  if (preview.kind === "bank" && preview.total === 0) return "grátis nesta visita";
  if (preview.total === 0) return "sem gastar tempo";
  return preview.walk > 0 && preview.action > 0 ? `leva um tempo · ${costBreakdown(preview)}` : "leva um tempo";
}

/**
 * Texto alternativo da barra da semana: em que ponto da semana o jogador está e, havendo prévia, que ela leva um tempo.
 * Nunca diz horas nem se a prévia cabe (o jogador descobre o limite tentando).
 */
export function weekSpoken(left: number, preview: HoursPreview | null, player?: Pick<PlayerState, "hospitalNext" | "burnoutNext">, total: number = weekHours): string {
  const length = player ? weekLength(player) : total;
  const short = player ? shortWeekText(player) : null;
  const base = [weekPhase(left, total, length), short].filter(Boolean).join(" ");
  if (!preview) return base;
  if (preview.kind === "bank" && preview.total === 0) return `${base} Prévia de ${preview.label}: grátis nesta visita ao banco.`;
  const split = preview.walk > 0 && preview.action > 0 ? ` (${walkWord(preview.mode)} e ação)` : "";
  return `${base} Prévia de ${preview.label}: ${takesTime(preview.total)}${split}.`;
}
