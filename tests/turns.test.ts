import { describe, expect, it } from "vitest";
import {
  act, acceptHandoff, ackSummary, catchUpFor, lastTurnsFor, logTurns, newTurnLog, openingTurnLog, publicTurn, seatsOfKinds, setupSession, soloSeats, startSession,
} from "../rules";
import type { GameEvent, Session, TurnLog, TurnRecord } from "../rules";

/** Partida solo: o humano encerra a semana e os três bots jogam; devolve a gravação e as vezes que terminaram. */
function soloWeek(seed: number) {
  const opened = startSession(setupSession(soloSeats(), seed)).session;
  const pending = opened.game!.players[0].pendingEvent;
  // O evento pessoal da semana 1 é respondido antes (o humano não pode encerrar com ele pendente).
  const started = pending ? act(opened, { type: "ChooseEvent", eventId: pending, optionIndex: 0 }).session : opened;
  const before = started.game!;
  const result = act(started, { type: "EndWeek" });
  const logged = logTurns(openingTurnLog(before), result.events, before);
  return { started, result, ...logged };
}

const walkedOf = (events: readonly GameEvent[], player: number) => events.filter((event) => event.type === "Walked" && event.player === player);

describe("gravação da vez (passos)", () => {
  it("grava a vez de cada bot a partir dos eventos, na ordem, terminando em `end`", () => {
    const { finished } = soloWeek(7);
    // Ordem rotativa: depois da semana 1 (0, 1, 2, 3) a semana 2 começa no lugar 1, e os três bots jogam antes do humano.
    expect(finished.map((turn) => turn.player)).toEqual([0, 1, 2, 3, 1, 2, 3]);
    expect(finished.map((turn) => turn.week)).toEqual([1, 1, 1, 1, 2, 2, 2]);
    for (const turn of finished.slice(1)) {
      expect(turn.kind).toBe("bot");
      expect(turn.steps.at(-1)?.kind).toBe("end");
      // O boneco parte do início da vez e cada viagem sai de onde a anterior chegou.
      let at = turn.startPlaceId;
      for (const step of turn.steps) {
        if (step.kind === "travel") {
          expect(step.from).toBe(at);
          at = step.to;
        }
        // Toda ação e operação do banco acontece onde o boneco está, com o menu aberto antes.
        if (step.kind === "choose") expect(step.placeId).toBe(at);
      }
      turn.steps.forEach((step, index) => {
        if (step.kind === "choose" || step.kind === "bank") {
          const previous = turn.steps.slice(0, index).reverse().find((s) => s.kind === "open" || s.kind === "travel");
          expect(previous?.kind).toBe("open");
        }
        if (step.kind === "result") expect(turn.steps[index - 1].kind).toBe("choose");
      });
      expect(turn.steps.some((step) => step.kind === "result")).toBe(true);
    }
  });

  it("cada deslocamento gravado é um `Walked` do jogador, na mesma ordem (somando as vezes dele nas duas semanas)", () => {
    const { result, finished } = soloWeek(7);
    for (const player of [1, 2, 3]) {
      const travels = finished.filter((turn) => turn.player === player).flatMap((turn) => turn.steps.filter((step) => step.kind === "travel"));
      expect(travels.map((step) => step.kind === "travel" && step.to)).toEqual(walkedOf(result.events, player).map((event) => event.type === "Walked" && event.to));
    }
  });

  it("é determinística com a semente e serializável (JSON ida e volta)", () => {
    const a = soloWeek(11);
    const b = soloWeek(11);
    expect(a.finished).toEqual(b.finished);
    expect(a.log).toEqual(b.log);
    expect(JSON.parse(JSON.stringify(a.log))).toEqual(a.log);
    expect(soloWeek(12).finished).not.toEqual(a.finished);
  });

  it("não muda a partida: os mesmos eventos e o mesmo estado com ou sem gravação", () => {
    const { started, result } = soloWeek(5);
    const again = act(started, { type: "EndWeek" });
    expect(again.session).toEqual(result.session);
    expect(again.events).toEqual(result.events);
  });

  it("junta jogadas aos poucos: a vez em andamento só termina no `TurnEnded`", () => {
    const started = startSession(setupSession(soloSeats(), 3)).session;
    let session: Session = started;
    let log: TurnLog = newTurnLog(started.game!);
    // Evento pendente da semana 1 e uma caminhada: a vez do humano continua aberta.
    const pending = session.game!.players[0].pendingEvent;
    if (pending) {
      const result = act(session, { type: "ChooseEvent", eventId: pending, optionIndex: 0 });
      log = logTurns(log, result.events, session.game).log;
      session = result.session;
    }
    const walked = act(session, { type: "Walk", to: "universidade" });
    const step = logTurns(log, walked.events, session.game);
    expect(step.finished).toEqual([]);
    expect(step.log.open?.player).toBe(0);
    expect(step.log.open?.steps.at(-1)).toMatchObject({ kind: "travel", from: "home", to: "universidade", mode: "foot" });
    const ended = act(walked.session, { type: "EndWeek" });
    const done = logTurns(step.log, ended.events, walked.session.game);
    expect(done.finished[0].player).toBe(0);
    expect(done.finished[0].steps.map((s) => s.kind)).toEqual([...(pending ? ["event"] : []), "travel", "end"]);
    expect(done.log.last[0]).toEqual(done.finished[0]);
    expect(done.log.marks[0]?.mark.cash).toBe(walked.session.game!.players[0].cash);
  });
});

describe("versão pública da vez de um humano", () => {
  const human = (): TurnRecord => ({
    player: 0,
    name: "Ana",
    kind: "human",
    week: 2,
    weather: "normal",
    startPlaceId: "home",
    masked: false,
    steps: [
      { kind: "event", event: { type: "EventChosen", player: 0, eventId: "assalto", optionIndex: 0, hours: 0, deltas: { money: -40, health: 0, education: 0, happiness: -2, stress: 3, fridge: 0, meals: 0 } } },
      { kind: "travel", from: "home", to: "banco", mode: "bus", sameBuilding: false, hours: 2, fare: 4 },
      { kind: "open", placeId: "banco" },
      { kind: "bank", event: { type: "BankDone", player: 0, op: "deposit", amount: 120, hours: 1, cash: 13, bank: 120, debt: 0 } },
      { kind: "choose", placeId: "banco", actionId: "x", jobId: null },
      { kind: "result", event: { type: "ActionDone", player: 0, placeId: "banco", actionId: "x", hours: 2, deltas: { money: 55, health: -1, education: 2, happiness: 0, stress: 1, fridge: 4, meals: 1 } } },
      { kind: "end", placeId: "banco" },
    ],
  });

  it("some o dinheiro (mão, banco, dívida, tarifa), a geladeira e o evento pessoal; lugares e ações ficam", () => {
    const shown = publicTurn(human());
    expect(shown.masked).toBe(true);
    expect(shown.steps.map((step) => step.kind)).toEqual(["travel", "open", "bank", "choose", "result", "end"]);
    const text = JSON.stringify(shown);
    for (const secret of ["assalto", "120", "\"cash\":13", "55", "\"fare\":4"]) expect(text).not.toContain(secret);
    expect(shown.steps[0]).toMatchObject({ kind: "travel", from: "home", to: "banco", mode: "bus", fare: null });
    expect(shown.steps[4]).toMatchObject({ kind: "result", event: { actionId: "x", deltas: { money: 0, fridge: 0, meals: 0, education: 2 } } });
    // Aplicar de novo não muda nada; um bot nunca é mascarado.
    expect(publicTurn(shown)).toBe(shown);
    const bot = { ...human(), kind: "bot" as const };
    expect(publicTurn(bot)).toBe(bot);
  });
});

describe("hot-seat: o que aconteceu desde a sua última vez", () => {
  it("cada humano vê só os próprios contadores e cobranças; dos outros, só a vez pública", () => {
    // Jogador 1 e Jogador 3 humanos, bots no meio.
    const seats = seatsOfKinds(["human", "bot", "human", "bot"]);
    let session = startSession(setupSession(seats, 21)).session;
    let log = openingTurnLog(session.game!);
    const play = (action: Parameters<typeof act>[1]) => {
      const before = session.game;
      const result = act(session, action);
      log = logTurns(log, result.events, before).log;
      session = result.session;
    };
    const accept = () => {
      session = acceptHandoff(session.phase === "summary" ? ackSummary(session).session : session).session;
    };
    const answer = () => {
      const pending = session.game!.players[session.holder!].pendingEvent;
      if (pending) play({ type: "ChooseEvent", eventId: pending, optionIndex: 0 });
    };
    accept();
    answer();
    play({ type: "Walk", to: "universidade" });
    play({ type: "EndWeek" });
    expect(session.handoff?.to).toBe(2);
    // Antes da primeira vez do Jogador 3 não há "desde a última vez".
    expect(catchUpFor(log, 2, session.game!.players[2])).toBeNull();
    accept();
    answer();
    play({ type: "EndWeek" });
    // Ordem rotativa: a semana 2 começa no lugar 2 (o bot), e o Jogador 3 volta a jogar logo depois, sem passagem.
    expect(session.phase).toBe("summary");
    accept();
    expect(session.phase).toBe("playing");
    expect(session.holder).toBe(2);
    answer();
    play({ type: "EndWeek" });
    accept();
    // De volta ao Jogador 1, por último na semana 2: a virada aparece com a parte dele e a vez do outro humano é pública.
    expect(session.holder).toBe(0);
    const mine = catchUpFor(log, 0, session.game!.players[0])!;
    expect(mine.player).toBe(0);
    expect(mine.weeks.map((entry) => entry.week)).toEqual([1]);
    expect(mine.weeks[0].row.player).toBe(0);
    expect(mine.changes.length).toBeGreaterThan(0);
    expect(mine.turns.map((turn) => turn.player)).toEqual([1, 2, 3, 1, 2, 3]);
    const other = mine.turns.find((turn) => turn.player === 2)!;
    expect(other.masked).toBe(true);
    expect(other.steps.some((step) => step.kind === "event")).toBe(false);
    expect(lastTurnsFor(log, 0).map((turn) => [turn.player, turn.masked])).toEqual([[1, false], [2, true], [3, false]]);
  });
});
