// Retorno de cada ação: a partir dos eventos que as regras devolvem, decide qual efeito (desenho e som) acompanha a
// jogada e quais números andam até o HUD. TS puro, sem DOM: o mapeamento vem de content/feedback.json e os números são
// sempre os que as regras devolveram (nunca um valor fixo).
import data from "../content/feedback.json";
import { clampAttribute } from "../rules/core";
import { prankCounter } from "../rules";
import type { BankOp, GameEvent, PlayerState } from "../rules";
import { hudStatLabels, walletLabels } from "./hud";
import type { Cue } from "./sound/cues";

/** Contadores do HUD que um efeito pode alcançar. */
export type FeedbackTarget = "cash" | "bank" | "debt" | "health" | "education" | "happiness" | "stress" | "meals" | "fridge";

/** Desenhos disponíveis (cada um tem a sua animação na interface). */
export type FeedbackGlyph =
  | "coins" | "briefcase" | "bite" | "page" | "confetti" | "zzz" | "bag" | "key" | "vaultIn" | "vaultOut" | "stamp" | "shake" | "spark";

export interface FeedbackKind {
  readonly glyph: FeedbackGlyph;
  readonly sound: Cue;
  /** Selo escrito no desenho (por exemplo, o do aluguel pago). */
  readonly text?: string;
}

interface BankSpec {
  readonly kind: string;
  readonly cash: number;
  readonly bank: number;
  readonly debt: number;
}

interface FeedbackData {
  readonly version: number;
  readonly timing: FeedbackTiming;
  readonly kinds: Readonly<Record<string, FeedbackKind>>;
  readonly actions: Readonly<Record<string, string>>;
  readonly bank: Readonly<Record<BankOp, BankSpec>>;
  readonly rent: string;
  readonly rentLate: string;
  readonly refused: string;
  readonly fallback: string;
  readonly labels: Readonly<Record<"fridge" | "meals", string>>;
  readonly invert: readonly string[];
}

export interface FeedbackTiming {
  /** Voo de um número do botão até o contador. */
  readonly flyMs: number;
  /** O desenho que estoura no ponto da ação. */
  readonly burstMs: number;
  /** Atraso entre um número e o próximo. */
  readonly staggerMs: number;
  /** Tremor da recusa. */
  readonly shakeMs: number;
  /** Com movimento reduzido: quanto tempo o número fica parado ao lado do contador. */
  readonly staticMs: number;
}

const feedback = data as unknown as FeedbackData;

export const feedbackTiming: FeedbackTiming = feedback.timing;
export const feedbackKinds: Readonly<Record<string, FeedbackKind>> = feedback.kinds;
export const feedbackActions: Readonly<Record<string, string>> = feedback.actions;

/** Teto de duração de qualquer animação de retorno (ms). Nenhuma passa disso e nenhuma bloqueia o próximo clique. */
export const MAX_FEEDBACK_MS = 1200;

/** Atraso entre números quando `count` voam juntos: encolhe para o último ainda pousar dentro do teto. */
export function staggerFor(count: number): number {
  if (count <= 1) return 0;
  return Math.max(0, Math.min(feedbackTiming.staggerMs, Math.floor((MAX_FEEDBACK_MS - feedbackTiming.flyMs) / (count - 1))));
}

/** Duração total de um efeito com `count` números voando (o desenho e o último número já pousados). */
export function feedbackMs(count: number): number {
  const fly = count > 0 ? feedbackTiming.flyMs + (count - 1) * staggerFor(count) : 0;
  return Math.max(fly, feedbackTiming.burstMs, feedbackTiming.shakeMs);
}

export interface FeedbackDelta {
  readonly target: FeedbackTarget;
  /** Variação real, devolvida pelas regras. */
  readonly value: number;
  /** Texto curto: “+$30”, “+4 Educação”. */
  readonly text: string;
  /** Bom ou ruim para o jogador (o estresse e a dívida invertem). */
  readonly tone: "good" | "bad";
}

export interface Feedback {
  /** Nome do efeito em content/feedback.json (`work`, `buy`, `refused`…). */
  readonly kind: string;
  readonly glyph: FeedbackGlyph;
  readonly sound: Cue;
  readonly text?: string;
  /** Números que andam até o HUD (vazio na recusa). */
  readonly deltas: readonly FeedbackDelta[];
  readonly refused: boolean;
  /** Evento das regras que originou o efeito. */
  readonly trigger: GameEvent;
}

const ORDER: readonly FeedbackTarget[] = ["cash", "bank", "debt", "health", "education", "happiness", "stress", "meals", "fridge"];

const kindOf = (name: string): FeedbackKind => feedback.kinds[name] ?? feedback.kinds[feedback.fallback];

/** Nome do efeito de uma ação do catálogo ou dos empregos; ação sem linha no mapeamento usa o efeito genérico. */
export function actionFeedbackKind(actionId: string): string {
  return feedback.actions[actionId] ?? feedback.fallback;
}

export function targetLabel(target: FeedbackTarget): string {
  if (target === "cash" || target === "bank" || target === "debt") return walletLabels[target];
  if (target === "meals" || target === "fridge") return feedback.labels[target];
  return hudStatLabels[target];
}

function deltaText(target: FeedbackTarget, value: number): string {
  const sign = value > 0 ? "+" : "−";
  const size = Math.abs(value);
  if (target === "cash" || target === "bank" || target === "debt") {
    return target === "cash" ? `${sign}$${size}` : `${sign}$${size} ${targetLabel(target)}`;
  }
  return `${sign}${size} ${targetLabel(target)}`;
}

function deltasOf(values: Partial<Record<FeedbackTarget, number>>): FeedbackDelta[] {
  return ORDER.flatMap((target) => {
    const value = values[target] ?? 0;
    if (!Number.isFinite(value) || value === 0) return [];
    const up = value > 0;
    const good = feedback.invert.includes(target) ? !up : up;
    return [{ target, value, text: deltaText(target, value), tone: good ? "good" : "bad" } as const];
  });
}

function make(name: string, trigger: GameEvent, deltas: readonly FeedbackDelta[], refused = false): Feedback {
  const kind = kindOf(name);
  return { kind: feedback.kinds[name] ? name : feedback.fallback, glyph: kind.glyph, sound: kind.sound, ...(kind.text ? { text: kind.text } : {}), deltas, refused, trigger };
}

/** Mão, banco e dívida antes da jogada: com eles a operação do banco mostra a variação exata. */
export type WalletBefore = Pick<PlayerState, "cash" | "bank" | "debt"> & Partial<Pick<PlayerState, "stress">>;

/**
 * O retorno de UM evento para o jogador `actor`, ou `null` se o evento não pede efeito (outro jogador, deslocamento,
 * fim de turno…). `before` é opcional: sem ele, a operação do banco usa o valor do evento e o lado de content/.
 */
export function feedbackForEvent(event: GameEvent, actor: number, before?: WalletBefore | null): Feedback | null {
  switch (event.type) {
    case "ActionDone": {
      if (event.player !== actor) return null;
      const d = event.deltas;
      return make(actionFeedbackKind(event.actionId), event, deltasOf({
        cash: d.money, health: d.health, education: d.education, happiness: d.happiness, stress: d.stress, meals: d.meals, fridge: d.fridge,
      }));
    }
    case "BankDone": {
      if (event.player !== actor) return null;
      const spec = feedback.bank[event.op];
      const values = before
        ? { cash: event.cash - before.cash, bank: event.bank - before.bank, debt: event.debt - before.debt }
        : { cash: spec ? spec.cash * event.amount : 0, bank: spec ? spec.bank * event.amount : 0, debt: spec ? spec.debt * event.amount : 0 };
      return make(spec?.kind ?? feedback.fallback, event, deltasOf(values));
    }
    case "WeekEnded": {
      const mine = event.summary.players.find((entry) => entry.player === actor);
      if (!mine) return null;
      const m = mine.maintenance;
      // O aluguel que a virada não cobriu inteiro: o que saiu do dinheiro e o que entrou na dívida (com a multa).
      if (m.rentLate) return make(feedback.rentLate, event, deltasOf({ cash: -m.rentPaid, debt: m.rentToDebt }));
      return m.rentPaid > 0 ? make(feedback.rent, event, deltasOf({ cash: -m.rentPaid })) : null;
    }
    case "PrankSent": {
      if (event.player !== actor) return null;
      const stress = before?.stress;
      return make("buy", event, deltasOf({
        cash: -event.price,
        stress: stress === undefined ? undefined : clampAttribute(stress + prankCounter.buyerStress) - stress,
      }));
    }
    case "InsuranceBought":
      return event.player === actor ? make("buy", event, deltasOf({ cash: -event.price })) : null;
    case "PrankRejected":
    case "InsuranceRejected":
    case "ActionRejected":
    case "BankRejected":
      return event.player === actor ? make(feedback.refused, event, [], true) : null;
    default:
      return null;
  }
}

/** Todos os efeitos de uma jogada de `actor`, na ordem dos eventos. Eventos de outros jogadores ficam de fora. */
export function feedbackFor(events: readonly GameEvent[], actor: number, before?: WalletBefore | null): readonly Feedback[] {
  return events.flatMap((event) => {
    const item = feedbackForEvent(event, actor, before);
    return item ? [item] : [];
  });
}
