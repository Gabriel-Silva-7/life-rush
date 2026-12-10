import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import {
  ackSummary, act, acceptHandoff, assignBots, botNamePool, backToSetup, defaultSeats, humanSlots, legalActions, newGame, normalizeSeats,
  runBots, screenOf, seatCount, seatsOfKinds, sessionFromGame, setupSession, soloSeats, startSession, step, validateSeats, viewFor,
} from "../rules";
import type { GameState, Seats, Session } from "../rules";

// Partida de EXATAMENTE 4 participantes, com ao menos 1 humano: 4, 3, 2 ou 1 humano(s).

const kinds = (humans: readonly number[]): Seats => seatsOfKinds([0, 1, 2, 3].map((slot) => (humans.includes(slot) ? "human" : "bot")));
const begin = (humans: readonly number[], seed = 3): Session => {
  const result = startSession(setupSession(kinds(humans), seed));
  expect(result.refusal).toBeUndefined();
  return result.session;
};
const game = (session: Session): GameState => session.game!;

/** O humano com o aparelho joga um turno simples e encerra: responde o evento, faz UMA ação legal e encerra a semana. */
function playTurn(session: Session): { session: Session; weekClosed: boolean } {
  let current = session;
  const holder = current.holder!;
  const first = legalActions(game(current))[0];
  if (game(current).players[holder].pendingEvent && first.type === "ChooseEvent") current = act(current, first).session;
  // Multa-surpresa de uma pegadinha: o humano decide antes de agir (paga).
  if (game(current).players[holder].prank.fineDue) current = act(current, { type: "ResolveFine", pay: true }).session;
  const doIt = legalActions(game(current)).find((action) => action.type === "DoAction");
  if (doIt) current = act(current, doIt).session;
  const result = act(current, { type: "EndWeek" });
  return { session: result.session, weekClosed: result.events.some((event) => event.type === "WeekEnded") };
}

/** Joga a partida inteira por humanos (proxy simples) passando o aparelho; devolve o histórico de fases e os estados. */
function playAll(start: Session, onStep?: (session: Session) => void): { final: Session; phases: string[]; weeks: Set<number> } {
  let session = start;
  const phases: string[] = [];
  const weeks = new Set<number>();
  for (let guard = 0; guard < 600 && game(session).phase === "playing"; guard++) {
    onStep?.(session);
    phases.push(session.phase);
    weeks.add(game(session).week);
    if (session.phase === "passing") session = acceptHandoff(session).session;
    else if (session.phase === "summary") session = ackSummary(session).session;
    else session = playTurn(session).session;
  }
  onStep?.(session);
  return { final: session, phases, weeks };
}

const SEATINGS: readonly (readonly [string, readonly number[]])[] = [
  ["4 humanos", [0, 1, 2, 3]],
  ["3 humanos + 1 bot (bot no fim)", [0, 1, 2]],
  ["3 humanos + 1 bot (bot no começo)", [1, 2, 3]],
  ["2 humanos + 2 bots (bots no fim)", [0, 1]],
  ["2 humanos + 2 bots (bots intercalados)", [0, 2]],
  ["2 humanos + 2 bots (humanos nas pontas)", [0, 3]],
  ["1 humano + 3 bots (solo padrão)", [0]],
  ["1 humano no último lugar", [3]],
];

describe("configuração: exatamente 4 lugares, ao menos 1 humano", () => {
  it("o padrão é a partida solo de hoje: 1 humano + 3 bots (os três perfis existentes), com nomes da lista", () => {
    const seats = defaultSeats();
    expect(seats.map((seat) => [seat.kind, seat.profile])).toEqual([["human", null], ["bot", "bot_grana"], ["bot", "bot_zen"], ["bot", "bot_estudo"]]);
    expect(seats[0].name).toBe("Jogador 1");
    for (const seat of seats.slice(1)) expect(botNamePool).toContain(seat.name);
    expect(validateSeats(seats)).toBeNull();
    expect(seats).toHaveLength(4);
    expect(seatCount).toBe(4);
    expect(balance.solo.players).toHaveLength(seatCount); // o solo direto do motor tem os mesmos 4
    expect(soloSeats().map((seat) => seat.profile)).toEqual(seats.map((seat) => seat.profile));
    // os perfis do solo são exatamente os três da spec, sem inventar outro
    expect(new Set(seats.flatMap((seat) => (seat.profile ? [seat.profile] : [])))).toEqual(new Set(["bot_grana", "bot_estudo", "bot_zen"]));
  });

  it("as 4 combinações válidas (4, 3, 2 e 1 humano) valem; toda a configuração de bots é recusada", () => {
    for (const humans of [[0, 1, 2, 3], [0, 1, 2], [1, 2, 3], [0, 1], [2, 3], [0, 3], [0], [1], [2], [3]]) expect(validateSeats(kinds(humans))).toBeNull();
    expect(validateSeats(kinds([]))).toBe("no_human");
    const setup = setupSession(kinds([]), 1);
    const refused = startSession(setup);
    expect(refused.refusal).toBe("no_human");
    expect(refused.session).toBe(setup);
    expect(screenOf(setup)).toMatchObject({ kind: "setup", refusal: "no_human" });
  });

  it("nenhum lugar vago e nem lugar demais: só vale com exatamente 4", () => {
    const four = defaultSeats();
    expect(validateSeats(four.slice(0, 3))).toBe("wrong_count");
    expect(validateSeats(four.slice(0, 2))).toBe("wrong_count");
    expect(validateSeats([])).toBe("wrong_count");
    expect(validateSeats([...four, { kind: "human", profile: null, name: "Jogador 5" }])).toBe("wrong_count");
    const refused = startSession(setupSession(four.slice(0, 3), 1));
    expect(refused.refusal).toBe("wrong_count");
    expect(refused.session.phase).toBe("setup");
  });

  it("a partida padrão é idêntica à solo de hoje (mesma semente = mesmo jogo, só mudam os nomes)", () => {
    const solo = newGame(7, soloSeats());
    expect(solo).toEqual(newGame(7)); // sem lugares = solo de sempre
    expect(solo.players).toHaveLength(4);
    const started = startSession(setupSession(defaultSeats(7), 7));
    const configured = game(started.session);
    expect(started.session.phase).toBe("playing"); // 1 humano: sem tela de passagem
    expect(started.session.holder).toBe(0);
    const names = defaultSeats(7).map((seat) => seat.name);
    const renamed = { ...solo, players: solo.players.map((player, index) => ({ ...player, name: names[index] })) };
    expect(configured).toEqual(renamed);
  });

  it("a mesma semente dá o mesmo clima, eventos, objetivos e RNG em qualquer configuração de lugares", () => {
    const solo = newGame(11);
    for (const humans of [[0], [0, 1], [0, 1, 2], [0, 1, 2, 3], [1, 2], [3]]) {
      const other = newGame(11, kinds(humans));
      expect(other.weather).toBe(solo.weather);
      expect(other.rngState).toBe(solo.rngState);
      expect(other.players.map((player) => [player.objective.id, player.pendingEvent])).toEqual(solo.players.map((player) => [player.objective.id, player.pendingEvent]));
    }
  });

  it("confere nomes e perfis", () => {
    const [a, b, c, d] = defaultSeats();
    expect(validateSeats([{ ...a, name: b.name }, b, c, d])).toBe("duplicate_name");
    expect(validateSeats([{ ...a, name: b.name.toUpperCase() }, b, c, d])).toBe("duplicate_name"); // sem diferenciar maiúsculas
    expect(validateSeats([{ ...a, name: "x".repeat(balance.hotSeat.nameMaxLength + 1) }, b, c, d])).toBe("name_too_long");
    expect(validateSeats([a, { ...b, profile: "bot_inexistente" }, c, d])).toBe("bad_profile");
    expect(validateSeats([a, { ...b, profile: "note" }, c, d])).toBe("bad_profile");
    expect(validateSeats([{ ...a, profile: "bot_zen" }, b, c, d])).toBe("bad_profile"); // humano não tem perfil
    expect(validateSeats([a, { ...b, profile: null }, c, d])).toBe("bad_profile");
  });

  it("normaliza os nomes: apara espaços e usa o padrão do lugar quando vazio", () => {
    const [a, b, c, d] = defaultSeats();
    const seats = normalizeSeats([{ ...a, name: "  Ana   Maria " }, b, c, d]);
    expect(seats.map((seat) => seat.name)).toEqual(["Ana Maria", b.name, c.name, d.name]);
    expect(normalizeSeats([{ ...a, name: "" }, b, c, d])[0].name).toBe("Jogador 1");
    const started = startSession(setupSession([{ ...a, name: "  Rui  " }, { ...b, name: "   " }, c, d], 4));
    const names = game(started.session).players.map((player) => player.name);
    expect(names[0]).toBe("Rui");
    expect(botNamePool).toContain(names[1]); // bot com o campo vazio ganha um nome sorteado ao começar
    expect(names.slice(2)).toEqual([c.name, d.name]);
    expect(new Set(names).size).toBe(4);
  });

  it("os perfis de bot seguem a ORDEM dos bots (grana, zen, estudo): sem repetir e sem perfil novo, em toda combinação", () => {
    for (const [, humans] of SEATINGS) {
      const seats = kinds(humans);
      const profiles = seats.flatMap((seat) => (seat.profile ? [seat.profile] : []));
      expect(profiles).toEqual(["bot_grana", "bot_zen", "bot_estudo"].slice(0, profiles.length));
      expect(new Set(profiles).size).toBe(profiles.length);
      expect(new Set(seats.map((seat) => seat.name)).size).toBe(4); // nomes coerentes e distintos
      for (const seat of seats) expect(seat.kind === "bot" ? botNamePool.includes(seat.name) : /^Jogador \d$/.test(seat.name)).toBe(true);
      expect(humanSlots(seats)).toEqual(humans);
    }
    // os nomes (digitados ou sorteados) ficam quando os perfis se reorganizam
    const typed = seatsOfKinds(["human", "bot", "bot", "bot"], [undefined, "Rival"]);
    const toggled = assignBots(typed.map((seat, slot) => (slot === 2 ? { ...seat, kind: "human" as const, name: "" } : seat)));
    expect(toggled.map((seat) => [seat.kind, seat.profile, seat.name])).toEqual([
      ["human", null, "Jogador 1"], ["bot", "bot_grana", "Rival"], ["human", null, "Jogador 3"], ["bot", "bot_zen", typed[3].name],
    ]);
  });

  it("sem humano os perfis voltam ao começo (só numa configuração inválida): a configuração interna de só-bots continua possível no motor", () => {
    const allBots = seatsOfKinds(["bot", "bot", "bot", "bot"]);
    expect(allBots.map((seat) => seat.profile)).toEqual(["bot_grana", "bot_zen", "bot_estudo", "bot_grana"]);
    expect(validateSeats(allBots)).toBe("no_human");
    const state = newGame(2, allBots); // o motor aceita (simulação interna, sem humano)
    expect(state.players.map((player) => player.kind)).toEqual(["bot", "bot", "bot", "bot"]);
    expect(runBots(state).state.phase).toBe("ended");
  });
});

describe("turnos e passagem", () => {
  it("1 humano (solo 1 + 3 bots): nenhuma tela de passagem em nenhum momento, em qualquer lugar", () => {
    for (const humans of [[0], [1], [2], [3]]) {
      const start = begin(humans, 5);
      const { phases, final } = playAll(start);
      expect(new Set(phases)).toEqual(new Set(["playing"]));
      expect(final.phase).toBe("playing");
      expect(game(final).phase).toBe("ended");
      expect(game(final).week).toBe(balance.weeks);
    }
  });

  it("2 humanos + 2 bots no fim: abre na passagem; ordem da semana; os bots jogam sozinhos e a semana fecha", () => {
    let session = begin([0, 1]);
    expect(session.phase).toBe("passing");
    expect(session.handoff).toEqual({ to: 0, from: null, reason: "start" });
    expect(session.holder).toBeNull();
    session = acceptHandoff(session).session;
    expect(session).toMatchObject({ phase: "playing", holder: 0, handoff: null });

    const first = playTurn(session);
    expect(first.weekClosed).toBe(false);
    session = first.session;
    expect(session).toMatchObject({ phase: "passing", handoff: { to: 1, from: 0, reason: "turn" } });
    expect(game(session).turn).toBe(1);
    session = acceptHandoff(session).session;
    expect(session.holder).toBe(1);

    const second = playTurn(session);
    expect(second.weekClosed).toBe(true); // os bots dos lugares 3 e 4 jogaram e a semana fechou
    session = second.session;
    // semana 2 na rotação: 1, 2, 3, 0. Quem fechou a semana 1 abre a 2: o resumo público aparece e o aparelho fica.
    expect(game(session).week).toBe(2);
    expect(game(session).order).toEqual([1, 2, 3, 0]);
    expect(session.phase).toBe("summary");
    expect(session.handoff).toEqual({ to: 1, from: 1, reason: "week" });
    expect(screenOf(session).kind).toBe("summary");
    session = ackSummary(session).session;
    expect(session).toMatchObject({ phase: "playing", holder: 1, handoff: null });
    expect(game(session).players[1].pendingEvent).not.toBeNull(); // abre com o evento pessoal DELE

    // o humano 1 joga, os bots 2 e 3 jogam sozinhos e a vez passa ao humano 0, o último da semana 2
    const third = playTurn(session);
    expect(third.weekClosed).toBe(false);
    session = third.session;
    expect(session).toMatchObject({ phase: "passing", handoff: { to: 0, from: 1, reason: "turn" } });
    session = acceptHandoff(session).session;
    expect(session).toMatchObject({ phase: "playing", holder: 0 });
    expect(game(session).players[0].pendingEvent).not.toBeNull();
  });

  it("3 humanos + 1 bot: a ordem gira a cada semana e o bot não pede o aparelho", () => {
    let session = acceptHandoff(begin([0, 1, 2])).session;
    const order: number[] = [];
    for (let i = 0; i < 7; i++) {
      order.push(session.holder!);
      session = playTurn(session).session;
      if (session.phase === "summary") session = ackSummary(session).session;
      expect(session.phase).toBe("passing");
      session = acceptHandoff(session).session;
    }
    // semana 1: 0, 1, 2 (bot 3); semana 2: 1, 2, (bot 3), 0; semana 3: 2…
    expect(order).toEqual([0, 1, 2, 1, 2, 0, 2]);
  });

  it("4 humanos: a ordem gira (0, 1, 2, 3; depois 1, 2, 3, 0; depois 2…) e cada fim de turno passa o aparelho, inclusive na virada", () => {
    let session = begin([0, 1, 2, 3]);
    expect(session.handoff).toEqual({ to: 0, from: null, reason: "start" });
    session = acceptHandoff(session).session;
    const order: number[] = [];
    const reasons: string[] = [];
    for (let i = 0; i < 9; i++) {
      order.push(session.holder!);
      session = playTurn(session).session;
      if (session.phase === "summary") {
        reasons.push("summary");
        session = ackSummary(session).session;
      }
      expect(session.phase).toBe("passing");
      reasons.push(session.handoff!.reason);
      session = acceptHandoff(session).session;
    }
    expect(order).toEqual([0, 1, 2, 3, 1, 2, 3, 0, 2]);
    expect(reasons.slice(0, 5)).toEqual(["turn", "turn", "turn", "summary", "week"]);
    expect(game(session).week).toBe(3);
  });

  it("bots intercalados não pedem passagem: humanos nos lugares 1 e 3 passam direto de um ao outro; 1 e 4 também", () => {
    for (const [humans, expectedTo] of [[[0, 2], 2], [[0, 3], 3]] as const) {
      let session = acceptHandoff(begin(humans)).session;
      session = playTurn(session).session;
      expect(session.phase).toBe("passing");
      expect(session.handoff).toEqual({ to: expectedTo, from: 0, reason: "turn" });
      expect(game(session).turn).toBe(expectedTo);
      expect(game(session).week).toBe(1); // os bots do meio já jogaram no intervalo
    }
    // bot no meio de três humanos: 0 → 1 (direto), 1 → 3 (o bot do lugar 3 joga no intervalo)
    let session = acceptHandoff(begin([0, 1, 3])).session;
    session = acceptHandoff(playTurn(session).session).session;
    expect(session.holder).toBe(1);
    session = playTurn(session).session;
    expect(session.handoff).toMatchObject({ to: 3, from: 1 });
  });

  it("bot no primeiro lugar joga sozinho antes do primeiro humano; a passagem vai ao humano do lugar 2", () => {
    const session = begin([1, 2, 3]);
    expect(session.phase).toBe("passing");
    expect(session.handoff).toMatchObject({ to: 1, reason: "start" });
    expect(game(session).turn).toBe(1);
  });

  it("depois do fim da partida não há passagem: o resultado é para todos (4 no placar)", () => {
    const { final } = playAll(begin([0, 1, 2, 3], 9));
    expect(game(final).phase).toBe("ended");
    expect(final.phase).toBe("playing");
    expect(final.handoff).toBeNull();
    const screen = screenOf(final);
    expect(screen.kind).toBe("play");
    if (screen.kind === "play") {
      expect(screen.view.shared).toBe(true);
      expect(screen.view.objective).toBeNull();
      expect(screen.view.result?.ranking).toHaveLength(4);
      expect(screen.view.players).toHaveLength(4);
    }
  });

  it("ações do jogador errado continuam recusadas (not_your_turn) sem mutar a sessão nem o jogo, inclusive o 4º lugar", () => {
    const session = acceptHandoff(begin([0, 1, 2, 3])).session;
    const before = JSON.stringify(session);
    for (const by of [1, 2, 3]) {
      for (const action of [
        { type: "EndWeek", by },
        { type: "Walk", to: "mercado", by },
        { type: "DoAction", placeId: "home", actionId: "rest", by },
        { type: "ChooseEvent", eventId: "convite_festa", optionIndex: 0, by },
      ] as const) {
        const result = act(session, action);
        expect(result.session).toBe(session);
        expect(result.session.game).toBe(session.game);
        expect(result.events.map((event) => ("reason" in event ? event.reason : event.type))).toEqual(["not_your_turn"]);
      }
    }
    expect(JSON.stringify(session)).toBe(before);
    const raw = step(game(session), { type: "EndWeek", by: 3 });
    expect(raw.state).toBe(game(session));
  });

  it("fora de `playing` as ações e transições erradas são recusadas sem mudar nada", () => {
    const passing = begin([0, 1]);
    const tried = act(passing, { type: "EndWeek" });
    expect(tried.refusal).toBe("wrong_phase");
    expect(tried.session).toBe(passing);
    expect(ackSummary(passing).refusal).toBe("wrong_phase");
    const playing = acceptHandoff(passing).session;
    expect(acceptHandoff(playing).refusal).toBe("wrong_phase");
    expect(startSession(playing).refusal).toBe("wrong_phase");
  });
});

describe("privacidade", () => {
  it("a tela de passagem não carrega nada do estado: só o nome e o retrato (público) de quem recebe (também o 4º humano)", () => {
    const session = begin([0, 1, 2, 3], 13);
    const face = (index: number) => game(session).players[index].portraitId;
    expect(screenOf(session)).toEqual({ kind: "pass", reason: "start", to: { index: 0, name: "Jogador 1", portraitId: face(0) } });
    let current = acceptHandoff(session).session;
    for (let turn = 1; turn <= 3; turn++) {
      current = playTurn(current).session;
      const screen = screenOf(current);
      expect(screen).toEqual({ kind: "pass", reason: "turn", to: { index: turn, name: `Jogador ${turn + 1}`, portraitId: face(turn) } });
      const text = JSON.stringify(screen);
      for (const player of game(current).players) {
        expect(text).not.toContain(player.objective.id);
        expect(text).not.toContain(String(player.pendingEvent));
      }
      current = acceptHandoff(current).session;
    }
    expect(current.holder).toBe(3);
  });

  it("o resumo público não traz objetivo, evento pendente nem o jogador seguinte além dos números do placar", () => {
    let session = acceptHandoff(begin([0, 1])).session;
    session = playTurn(session).session;
    session = playTurn(acceptHandoff(session).session).session;
    const screen = screenOf(session);
    expect(screen.kind).toBe("summary");
    const text = JSON.stringify(screen);
    expect(text).not.toMatch(/objective|pendingEvent|"sage"|"bonvivant"|"saver"/);
  });

  it.each(SEATINGS.filter(([, humans]) => humans.length > 1))("viewFor nunca devolve objetivo alheio, nem o próprio antes da semana 4 (%s)", (_label, humans) => {
    const start = begin(humans, 21);
    const seen = { early: 0, revealed: 0 };
    playAll(start, (session) => {
      const screen = screenOf(session);
      if (screen.kind !== "play") return;
      const g = game(session);
      const view = screen.view;
      const mine = g.players[view.viewer].objective.id;
      if (g.phase === "ended") expect(view.objective).toBeNull();
      else if (g.week < balance.objectives.revealWeek) expect(view.objective).toBeNull();
      else expect(view.objective).toEqual({ id: mine });
      const text = JSON.stringify(view);
      // o objetivo alheio só poderia vazar pelo id; o tipo repetido (4º lugar) é do próprio jogador quando coincide
      for (const other of g.players.filter((_, index) => index !== view.viewer)) {
        if (other.objective.id !== mine) expect(text).not.toContain(`"${other.objective.id}"`);
      }
      if (g.week < balance.objectives.revealWeek) expect(text).not.toContain(`"${mine}"`);
      expect("objective" in view.player).toBe(false);
      for (const row of view.players) expect("objective" in row).toBe(false);
      expect(view.pendingEvent).toBe(g.players[view.viewer].pendingEvent);
      expect(view.viewer).toBe(session.holder);
      if (g.phase === "playing") seen[g.week < balance.objectives.revealWeek ? "early" : "revealed"]++;
    });
    expect(seen.early).toBeGreaterThanOrEqual(3);
    expect(seen.revealed).toBeGreaterThanOrEqual(8 * humans.length);
  });

  it("viewFor de um jogador nunca traz o evento pendente de outro (4 jogadores)", () => {
    const g = newGame(3, kinds([0, 1, 2, 3]));
    for (let viewer = 0; viewer < 4; viewer++) {
      const view = viewFor(g, viewer);
      expect(view.pendingEvent).toBe(g.players[viewer].pendingEvent);
      expect(view.canAct).toBe(viewer === g.turn && g.players[viewer].pendingEvent === null);
    }
  });
});

describe("partida completa por testes (sem navegador)", () => {
  it.each(SEATINGS)("%s: 12 semanas exatas, nunca a 13ª, e termina com o placar de 4", (_label, humans) => {
    const { final, weeks, phases } = playAll(begin(humans, 33));
    const g = game(final);
    expect(g.phase).toBe("ended");
    expect(g.week).toBe(12);
    expect([...weeks]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(g.players).toHaveLength(4);
    expect(g.result?.ranking.map((row) => row.rank)).toEqual([1, 2, 3, 4]);
    expect(g.lastSummary?.players).toHaveLength(4);
    expect(new Set(g.result?.ranking.map((row) => row.player))).toEqual(new Set([0, 1, 2, 3]));
    if (humans.length > 1) {
      expect(phases).toContain("passing");
      expect(phases).toContain("summary");
    } else {
      expect(phases).not.toContain("passing");
    }
    for (const player of g.players) expect(player.hours).toBe(0);
    for (const row of g.result!.ranking) expect(typeof row.objectiveDone).toBe("boolean");
    // objetivos: os três primeiros distintos, o 4º repete um dos três
    const ids = g.players.map((player) => player.objective.id);
    expect(new Set(ids.slice(0, 3)).size).toBe(3);
    expect(ids.slice(0, 3)).toContain(ids[3]);
  });

  it("o placar de 4 usa o desempate já documentado (ordem decrescente de pontos)", () => {
    const { final } = playAll(begin([0, 1, 2, 3], 2));
    const ranking = game(final).result!.ranking;
    for (let i = 1; i < ranking.length; i++) expect(ranking[i - 1].score).toBeGreaterThanOrEqual(ranking[i].score);
  });

  it("a sessão é serializável: JSON ida e volta no meio da partida segue idêntica", () => {
    let session = acceptHandoff(begin([0, 1, 2, 3], 8)).session;
    session = playTurn(session).session;
    const revived: Session = JSON.parse(JSON.stringify(session));
    expect(revived).toEqual(session);
    const a = acceptHandoff(session).session;
    const b = acceptHandoff(revived).session;
    expect(playTurn(a).session).toEqual(playTurn(b).session);
  });

  it("a mesma semente e os mesmos lugares repetem a partida inteira", () => {
    const one = playAll(begin([0, 1], 77)).final;
    const two = playAll(begin([0, 1], 77)).final;
    expect(game(one)).toEqual(game(two));
    const other = playAll(begin([0, 1], 78)).final;
    expect(game(other)).not.toEqual(game(one));
  });
});

describe("novo jogo", () => {
  it("volta à configuração mantendo a escolha de lugares e os nomes; a mesma semente repete a partida (4 lugares)", () => {
    const seats = seatsOfKinds(["human", "human", "bot", "human"], ["Ana", "Beto", undefined, "Cris"], 42);
    const first = startSession(setupSession(seats, 42));
    const finished = playAll(first.session).final;
    const again = backToSetup(finished, 42);
    expect(again.phase).toBe("setup");
    expect(again.seats.map((seat) => [seat.kind, seat.name, seat.profile])).toEqual([
      ["human", "Ana", null], ["human", "Beto", null], ["bot", seats[2].name, "bot_grana"], ["human", "Cris", null],
    ]);
    expect(again.game).toBeNull();
    expect(again.holder).toBeNull();
    const replay = startSession(again);
    expect(replay.session.game).toEqual(first.session.game); // ?seed=N repete a mesma partida
    expect(screenOf(again)).toMatchObject({ kind: "setup", refusal: null });
  });

  it("retomar um jogo em andamento (initialState) vira uma sessão em `playing`, sem passagem", () => {
    const g = newGame(4, kinds([0, 1]));
    const session = sessionFromGame(g, 4);
    expect(session).toMatchObject({ phase: "playing", holder: 0 });
    expect(session.seats.map((seat) => seat.kind)).toEqual(["human", "human", "bot", "bot"]);
    expect(runBots(g).state).toBe(g); // vez de humano: os bots não fazem nada
  });
});
