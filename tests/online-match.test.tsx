// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { useReducer } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { legalActions, viewFor } from "../rules";
import type { Action } from "../rules";
import { PROTOCOL_VERSION, roomReduce } from "../rules/online";
import type { Outgoing, Room } from "../rules/online";
import type { StageProps } from "../viewkit";
import {
  currentStep, emptyMatch, intentOf, liveCatchUp, liveSpeed, matchReduce, newActionId, ownEvents, rejectionEvent, stepsBehind,
} from "../viewkit/live";
import type { MatchBox, MatchInput } from "../viewkit/live";
import { replayTiming, stageViewAt } from "../viewkit/replay";
import type { ReplayTiming } from "../viewkit/replay";
import { FeedbackProvider } from "../views/feedback/FeedbackLayer";
import { LiveReplay } from "../views/replay/Replay";
import { lobbyWith, memberId, send } from "./online-harness";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// O estado da partida online no cliente (viewkit/live/match.ts): só o que o servidor mandou, sem regra de jogo. As
// mensagens vêm do núcleo de verdade da sala (`roomReduce`).

const msg = (member: string, body: Record<string, unknown>) => ({ type: "message" as const, member, text: send({ v: PROTOCOL_VERSION, ...body }) });

/** Sala com 2 humanos já começada, com uma semente em que `first` decide quem abre a semana. */
function started(first: "human" | "bot"): { room: Room; outbox: readonly Outgoing[] } {
  for (let seed = 1; seed < 500; seed++) {
    const { room } = lobbyWith(2, seed);
    const result = roomReduce(room, msg(memberId(0), { type: "start" }), 0);
    const game = result.room!.game!;
    if (result.room!.seats![game.order[0]].kind === first) return { room: result.room!, outbox: result.outbox };
  }
  throw new Error("nenhuma semente serviu");
}

const feed = (box: MatchBox, outbox: readonly Outgoing[], member: string): MatchBox =>
  outbox.reduce((current, entry) => (entry.to === member ? matchReduce(current, { kind: "message", message: entry.message }) : current), box);

const memberAt = (room: Room, seat: number) => room.members.find((member) => member.seat === seat)!.id;

/** O humano da vez age (o servidor aplica) e cada aparelho recebe a sua parte. */
function actAs(room: Room, action: Action, id: string): { room: Room; outbox: readonly Outgoing[] } {
  const member = memberAt(room, room.game!.turn);
  const result = roomReduce(room, msg(member, { type: "act", id, action }), 0);
  return { room: result.room!, outbox: result.outbox };
}

/** Responde o que trava a vez do humano da vez (papel e evento), sem encerrar. */
function opening(room: Room): { room: Room; outbox: Outgoing[] } {
  let current = room;
  const outbox: Outgoing[] = [];
  for (let guard = 0; guard < 6; guard++) {
    const game = current.game!;
    const me = game.players[game.turn];
    let action: Action | null = null;
    if (me.role.id === null && me.role.offer.length > 0) action = { type: "ChooseRole", roleId: me.role.offer[0] };
    else if (me.pendingEvent) action = legalActions(game)[0];
    if (!action) break;
    const next = actAs(current, action, `abre-${guard}`);
    current = next.room;
    outbox.push(...next.outbox);
  }
  return { room: current, outbox };
}

describe("estado da partida no cliente", () => {
  it("as vezes dos bots que abrem a semana chegam antes da primeira tela e entram na fila", () => {
    const { room, outbox } = started("bot");
    const human = room.members.find((member) => member.seat !== room.game!.turn)!;
    const box = feed(emptyMatch, outbox, human.id);
    const match = box.match!;
    expect(match.view).toEqual(viewFor(room.game!, human.seat!));
    expect(match.queue.length).toBeGreaterThan(0);
    expect(match.queue.every((turn) => turn.done && turn.record.kind === "bot")).toBe(true);
    expect(match.recent.map((turn) => turn.player)).toEqual(match.queue.map((turn) => turn.record.player).sort());
    expect(stepsBehind(match)).toBe(match.queue.reduce((sum, turn) => sum + turn.record.steps.length, 0));
    expect(box.early).toEqual([]);
  });

  it("a vez de outro humano cresce passo a passo (mascarada); avançar, alcançar e pular não pedem nada ao servidor", () => {
    const begun = started("human");
    let room = begun.room;
    const active = room.game!.turn;
    const watcher = room.members.find((member) => member.seat !== active)!;
    let box = feed(emptyMatch, begun.outbox, watcher.id);
    const opened = opening(room);
    room = opened.room;
    box = feed(box, opened.outbox, watcher.id);
    // Papel e evento não viram passos para quem assiste.
    expect(box.match!.queue).toEqual([]);
    const walk = legalActions(room.game!).find((action) => action.type === "Walk")!;
    let next = actAs(room, walk, "anda");
    room = next.room;
    box = feed(box, next.outbox, watcher.id);
    const live = box.match!.queue[0];
    expect(live.done).toBe(false);
    expect(live.record.masked).toBe(true);
    expect(live.record.player).toBe(active);
    expect(live.record.steps.map((step) => step.kind)).toEqual(["travel"]);
    expect(live.record.steps[0].kind === "travel" && live.record.steps[0].fare).toBeNull();
    expect(currentStep(box.match!)?.kind).toBe("travel");
    const doAction = legalActions(room.game!).find((action) => action.type === "DoAction")!;
    next = actAs(room, doAction, "faz");
    room = next.room;
    box = feed(box, next.outbox, watcher.id);
    expect(box.match!.queue[0].record.steps.map((step) => step.kind)).toEqual(["travel", "open", "choose", "result"]);
    const result = box.match!.queue[0].record.steps[3];
    expect(result.kind === "result" && [result.event.deltas.money, result.event.deltas.fridge, result.event.deltas.meals]).toEqual([0, 0, 0]);
    expect(stepsBehind(box.match!)).toBe(4);
    expect(liveSpeed(stepsBehind(box.match!), 1)).toBe(liveCatchUp.speed);
    box = matchReduce(box, { kind: "advance" });
    expect(currentStep(box.match!)?.kind).toBe("open");
    expect(stepsBehind(box.match!)).toBe(3);
    expect(liveSpeed(stepsBehind(box.match!), 1)).toBe(1);
    // Pular: tudo o que chegou fica visto; a vez continua aberta, esperando a próxima jogada.
    box = matchReduce(box, { kind: "skip" });
    expect(stepsBehind(box.match!)).toBe(0);
    expect(currentStep(box.match!)).toBeNull();
    expect(box.match!.queue).toHaveLength(1);
    // A vez acaba: sai da fila depois de vista e vira "última jogada".
    next = actAs(room, { type: "EndWeek" }, "fim");
    box = feed(box, next.outbox, watcher.id);
    expect(currentStep(box.match!)?.kind).toBe("end");
    box = matchReduce(box, { kind: "advance" });
    expect(box.match!.queue.every((turn) => turn.record.player !== active)).toBe(true);
    expect(box.match!.recent.find((turn) => turn.player === active)?.steps.at(-1)?.kind).toBe("end");
  });

  it("a própria jogada: “enviando” até a resposta; os passos completos viram o retorno; a recusa vira o evento de recusa", () => {
    const begun = started("human");
    let room = begun.room;
    const seat = room.game!.turn;
    const me = memberAt(room, seat);
    let box = feed(emptyMatch, begun.outbox, me);
    const opened = opening(room);
    room = opened.room;
    box = feed(box, opened.outbox, me);
    const walk = intentOf({ ...legalActions(room.game!).find((action) => action.type === "Walk")!, by: 3 } as Action);
    expect("by" in walk).toBe(false);
    box = matchReduce(box, { kind: "sent", id: "x1", action: walk });
    expect(box.match!.pending?.id).toBe("x1");
    const before = box.match!.view;
    const result = roomReduce(room, msg(me, { type: "act", id: "x1", action: walk }), 0);
    room = result.room!;
    box = feed(box, result.outbox, me);
    expect(box.match!.pending).toBeNull();
    expect(box.match!.own?.events[0]).toMatchObject({ type: "Walked", player: seat, to: walk.type === "Walk" ? walk.to : "" });
    expect(box.match!.own?.before).toEqual(before.player);
    expect(box.match!.view).toEqual(viewFor(room.game!, seat));
    expect(box.match!.queue).toEqual([]);
    // Recusa: só para quem agiu, e a tela explica pelo evento de recusa do motor.
    const hours = { ...room, game: { ...room.game!, players: room.game!.players.map((player, index) => (index === seat ? { ...player, hours: 0 } : player)) } };
    const back = legalActions(room.game!).find((action) => action.type === "Walk")!;
    box = matchReduce(box, { kind: "sent", id: "x2", action: back });
    const refused = roomReduce(hours, msg(me, { type: "act", id: "x2", action: back }), 0);
    expect(refused.outbox.map((entry) => [entry.to, entry.message.type])).toEqual([[me, "rejected"]]);
    box = feed(box, refused.outbox, me);
    expect(box.match!.pending).toBeNull();
    expect(box.match!.refusal?.reason).toBe("insufficient_hours");
    expect(box.match!.shown.events[0]).toMatchObject({ type: "WalkRejected", reason: "insufficient_hours" });
    // Conexão fechada: a intenção não sai e nada fica esperando.
    box = matchReduce(box, { kind: "sent", id: "x3", action: { type: "EndWeek" } });
    box = matchReduce(box, { kind: "unsent", id: "x3" });
    expect(box.match!.pending).toBeNull();
  });

  it("converte passos e recusas sem regra de jogo; `id` curto e único", () => {
    expect(ownEvents([{ kind: "travel", from: "home", to: "terminal", mode: "bus", sameBuilding: false, hours: 2, fare: 6 }, { kind: "open", placeId: "terminal" }], 1)).toEqual([
      { type: "Walked", player: 1, from: "home", to: "terminal", hours: 2, mode: "bus", fare: 6 },
    ]);
    expect(rejectionEvent({ type: "Bank", op: "deposit", amount: 10 }, "insufficient_money", 2)).toEqual({ type: "BankRejected", player: 2, op: "deposit", amount: 10, reason: "insufficient_money" });
    expect(rejectionEvent({ type: "DismissPranks" }, "game_over", 0)).toBeNull();
    const ids = new Set(Array.from({ length: 200 }, () => newActionId()));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id.length).toBeLessThanOrEqual(32);
  });

  it("quem volta no meio da vez de outro recebe a vez até ali; o resumo antigo não reaparece", () => {
    const begun = started("human");
    let room = begun.room;
    const active = room.game!.turn;
    const watcher = room.members.find((member) => member.seat !== active)!;
    room = opening(room).room;
    room = actAs(room, legalActions(room.game!).find((action) => action.type === "Walk")!, "anda").room;
    const reconnected = roomReduce(roomReduce(room, { type: "disconnect", member: watcher.id }, 0).room, { type: "connect", member: watcher.id }, 0);
    const box = feed(emptyMatch, reconnected.outbox, watcher.id);
    expect(box.match!.queue).toHaveLength(1);
    expect(box.match!.queue[0].record.masked).toBe(true);
    expect(box.match!.queue[0].record.steps.map((step) => step.kind)).toEqual(["travel"]);
    expect(box.match!.seenWeek).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// O replay ao vivo na tela

function FakeStage({ state, walk }: StageProps) {
  return <div data-testid="stage" data-place={state.placeId} data-walk={walk ? `${walk.from}>${walk.to}` : ""} />;
}

const timing: ReplayTiming = { ...replayTiming, budgetMs: 1_000_000, minStepMs: 1, travelFactor: 1, steps: { open: 100, choose: 100, result: 100, bank: 100, event: 100, end: 100 } };

let push: (input: MatchInput) => void = () => undefined;

function Harness({ initial }: { initial: MatchBox }) {
  const [box, dispatch] = useReducer(matchReduce, initial);
  push = dispatch;
  const match = box.match!;
  return (
    <FeedbackProvider api={{ fire: () => [], clear: () => undefined }}>
      <LiveReplay
        turns={match.queue}
        step={match.step}
        behind={stepsBehind(match)}
        Stage={FakeStage}
        stageView={stageViewAt}
        waiting={{ player: match.view.turn, name: match.seats[match.view.turn].name, kind: "human", placeId: match.view.players[match.view.turn].placeId }}
        kicker="Ao vivo"
        onAdvance={() => dispatch({ kind: "advance" })}
        onSkip={() => dispatch({ kind: "skip" })}
        timing={timing}
      />
    </FeedbackProvider>
  );
}

const screenData = () => document.querySelector<HTMLElement>("[data-screen='replay-live']")!.dataset;

describe("replay ao vivo", () => {
  it("anda em 1x; mais de 3 passos atrás vai a 2x até alcançar; “Pular para agora” vai ao que já chegou", async () => {
    vi.useFakeTimers();
    const begun = started("human");
    let room = begun.room;
    const active = room.game!.turn;
    const watcher = room.members.find((member) => member.seat !== active)!;
    let box = feed(emptyMatch, begun.outbox, watcher.id);
    const opened = opening(room);
    room = opened.room;
    box = feed(box, opened.outbox, watcher.id);
    render(<Harness initial={box} />);
    const name = room.seats![active].name;
    expect(screenData().step).toBe("waiting");
    expect(screen.getByRole("status").textContent).toBe(`Esperando a próxima jogada de ${name}…`);
    expect((screen.getByRole("button", { name: "Pular para agora" }) as HTMLButtonElement).disabled).toBe(true);

    const deliver = (outbox: readonly Outgoing[]) => act(() => {
      for (const entry of outbox) if (entry.to === watcher.id) push({ kind: "message", message: entry.message });
    });
    // Um passo: 1x.
    let next = actAs(room, legalActions(room.game!).find((action) => action.type === "Walk")!, "anda");
    room = next.room;
    deliver(next.outbox);
    expect(screenData().step).toBe("travel");
    expect(screenData().speed).toBe("1");
    expect(screen.getByTestId("stage").dataset.walk).toMatch(/>/);
    await act(async () => { vi.advanceTimersByTime(10_000); });
    expect(screenData().step).toBe("waiting");

    // Muitos passos de uma vez (mais de 3 atrás): alcança em 2x, e volta a 1x quando fica a 3 ou menos.
    const batch: Outgoing[] = [];
    for (let index = 0; index < 2; index++) {
      const action = legalActions(room.game!).find((item) => item.type === (index === 0 ? "DoAction" : "Walk"))!;
      next = actAs(room, action, `mais-${index}`);
      room = next.room;
      batch.push(...next.outbox);
    }
    deliver(batch);
    expect(screenData().step).toBe("open");
    expect(Number(screenData().speed)).toBe(liveCatchUp.speed);
    expect(screen.getByRole("note").textContent).toBe(`Alcançando em ${liveCatchUp.speed}x`);
    await act(async () => { vi.advanceTimersByTime(55); });
    expect(screenData().step).toBe("choose");
    expect(screenData().speed).toBe("1");

    // Pular: direto ao último passo que chegou, sem mandar nada.
    await act(async () => { screen.getByRole("button", { name: "Pular para agora" }).click(); });
    expect(screenData().step).toBe("waiting");
    expect(screenData().speed).toBe("1");
    expect(screen.queryByRole("note")).toBeNull();
  });
});
