// Replay da vez de outro jogador: quanto tempo cada passo fica na tela e o texto de cada passo. TS puro, sem DOM. Os
// passos vêm da gravação das regras (`TurnRecord`); os tempos, de content/replay.json; os números, sempre do evento.
import data from "../content/replay.json";
import balance from "../content/balance.json";
import { eventById, findOffer, newGame, viewFor } from "../rules";
import type { BankOp, GameView, MarkChange, TurnRecord, TurnStep } from "../rules";
import { placeLabel } from "./describe";
import type { LabelResolver } from "./describe";
import { feedbackForEvent } from "./feedback";
import { hudStatLabels, walletLabels } from "./hud";
import { walkDurationFor } from "./routes";
import { walkKindOf } from "./walk";
import type { WalkKind } from "./walk";

type TimedStep = Exclude<TurnStep["kind"], "travel">;

export interface ReplayTiming {
  readonly budgetMs: number;
  readonly minStepMs: number;
  readonly steps: Readonly<Record<TimedStep, number>>;
  readonly travelFactor: number;
  readonly speeds: readonly number[];
}

export const replayTiming: ReplayTiming = data as unknown as ReplayTiming;

/** Cor da camiseta do retrato de cada lugar da partida (na ordem dos lugares). */
export function shirtOf(player: number): string {
  return data.shirts[player % data.shirts.length];
}

/** Como o boneco se desloca num passo de viagem (o mesmo tipo da animação da vez do humano). */
export function travelKind(step: Extract<TurnStep, { kind: "travel" }>): WalkKind {
  return walkKindOf({ mode: step.mode, sameBuilding: step.sameBuilding });
}

/** Duração natural (1x, sem o teto da vez) da animação de uma viagem: a mesma conta da viagem do humano. */
export function travelMs(step: Extract<TurnStep, { kind: "travel" }>, view: string | null = "cidade", timing: ReplayTiming = replayTiming): number {
  const kind = travelKind(step);
  const mode = kind === "bus" || kind === "car" ? balance.transport.animation[kind] : 1;
  return Math.round(walkDurationFor(view, step.from, step.to, kind) * mode * timing.travelFactor);
}

/**
 * Quanto cada passo fica na tela, em 1x. Se a vez inteira passar do alvo (`budgetMs`), todos os passos encolhem na mesma
 * proporção, sem ficar abaixo de `minStepMs`.
 */
export function stepDurations(turn: Pick<TurnRecord, "steps">, view: string | null = "cidade", timing: ReplayTiming = replayTiming): readonly number[] {
  const natural = turn.steps.map((step) => (step.kind === "travel" ? travelMs(step, view, timing) : timing.steps[step.kind]));
  const total = natural.reduce((sum, ms) => sum + ms, 0);
  const scale = total > timing.budgetMs ? timing.budgetMs / total : 1;
  return natural.map((ms) => Math.max(timing.minStepMs, Math.round(ms * scale)));
}

/** Duração total da vez em 1x. */
export function turnMs(turn: Pick<TurnRecord, "steps">, view: string | null = "cidade", timing: ReplayTiming = replayTiming): number {
  return stepDurations(turn, view, timing).reduce((sum, ms) => sum + ms, 0);
}

const modeText: Readonly<Record<WalkKind, string>> = { foot: "a pé", bus: "de ônibus", car: "de carro", lift: "pelo elevador" };

const bankVerb: Readonly<Record<BankOp, { readonly done: string; readonly masked: string }>> = {
  deposit: { done: "Depositou", masked: "Fez um depósito" },
  withdraw: { done: "Sacou", masked: "Fez um saque" },
  borrow: { done: "Pegou um empréstimo de", masked: "Pegou um empréstimo" },
  repay: { done: "Pagou da dívida", masked: "Pagou parte da dívida" },
};

/** Nome da ação escolhida (o mesmo do menu do lugar). */
export function actionName(placeId: string, actionId: string, jobId: string | null): string {
  return findOffer(placeId, actionId, jobId ?? undefined)?.label ?? actionId;
}

/** Variações de um resultado, como o retorno da ação as mostra (“+$30”, “+4 Educação”). */
export function resultParts(step: Extract<TurnStep, { kind: "result" | "bank" }>, player: number): readonly string[] {
  return feedbackForEvent(step.event, player)?.deltas.map((delta) => delta.text) ?? [];
}

const hoursText = (hours: number) => (hours > 0 ? `${hours} h` : "");

/** Texto de um passo para a faixa do replay e para a lista. */
export function stepText(step: TurnStep, turn: Pick<TurnRecord, "player" | "masked">, custom?: LabelResolver): string {
  const label = (id: string) => placeLabel(id, custom);
  switch (step.kind) {
    case "travel": {
      const cost = [hoursText(step.hours), step.fare ? `$${step.fare}` : ""].filter(Boolean).join(", ");
      return `Foi ${modeText[travelKind(step)]} de ${label(step.from)} para ${label(step.to)}${cost ? ` (${cost})` : ""}.`;
    }
    case "open":
      return `Abriu ${label(step.placeId)}.`;
    case "choose":
      return `Escolheu: ${actionName(step.placeId, step.actionId, step.jobId)}.`;
    case "result": {
      const name = actionName(step.event.placeId, step.event.actionId, step.event.jobId ?? null);
      const parts = [hoursText(step.event.hours), ...resultParts(step, turn.player)].filter(Boolean);
      return `${name}${parts.length ? `: ${parts.join(", ")}` : ""}.`;
    }
    case "bank": {
      const verb = bankVerb[step.event.op];
      return turn.masked ? `${verb.masked} no ${label("banco")}.` : `${verb.done} $${step.event.amount} no ${label("banco")}.`;
    }
    case "event": {
      const def = eventById(step.event.eventId);
      const option = def?.options[step.event.optionIndex];
      return `${def?.label ?? "Evento da semana"}: ${option?.label ?? "respondeu"}.`;
    }
    case "end":
      return `Encerrou a vez em ${label(step.placeId)}.`;
  }
}

/**
 * A vez em lista (resumo depois do replay, “Pular” e movimento reduzido): uma linha por viagem, ação, banco e evento, e
 * o fim. Abrir o lugar e escolher a ação já estão na linha do resultado.
 */
export function turnLines(turn: TurnRecord, custom?: LabelResolver): readonly string[] {
  return turn.steps.filter((step) => step.kind !== "open" && step.kind !== "choose").map((step) => stepText(step, turn, custom));
}

/** Uma linha só, para o placar: quantas viagens e ações e onde terminou. */
export function turnHeadline(turn: TurnRecord, custom?: LabelResolver): string {
  const trips = turn.steps.filter((step) => step.kind === "travel").length;
  const acts = turn.steps.filter((step) => step.kind === "result" || step.kind === "bank").length;
  const end = turn.steps.at(-1);
  const where = end?.kind === "end" ? ` Terminou em ${placeLabel(end.placeId, custom)}.` : "";
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return `Semana ${turn.week}: ${count(trips, "viagem", "viagens")}, ${count(acts, "ação", "ações")}.${where}`;
}

const markLabels = { ...walletLabels, ...hudStatLabels } as Readonly<Record<MarkChange["key"], string>>;

/** Uma variação do próprio jogador desde a última vez dele (“Mão: $40 → $12”). */
export function changeText(change: MarkChange): string {
  const money = change.key === "cash" || change.key === "bank" || change.key === "debt";
  const show = (value: number) => (money ? `$${value}` : `${value}`);
  return `${markLabels[change.key]}: ${show(change.before)} → ${show(change.after)}`;
}

let neutral: GameView | null = null;

/**
 * O que o mapa do replay desenha: o boneco em `placeId` e nada de jogador nenhum (uma ficha neutra de começo de
 * partida). Assim nem o mapa nem os rótulos dele carregam dinheiro, bens ou horas de quem está sendo visto.
 */
export function stageViewAt(placeId: string): GameView {
  neutral ??= viewFor(newGame(0), 0);
  return {
    ...neutral,
    canAct: false,
    placeId,
    players: [],
    objective: null,
    pendingEvent: null,
    lastSummary: null,
    result: null,
    player: { ...neutral.player, name: "", placeId, pendingEvent: null },
  };
}
