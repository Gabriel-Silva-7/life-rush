import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import scoring from "../content/scoring.json";
import turns from "../content/turns.json";
import {
  decodeSave, encodeSave, finalWeek, isFinalWeek, isTurnOrder, lastChanceOf, moneyOf, nextInOrder, rankPlayers, rotationOrder, runBots,
  chanceMoveCount, chanceMoves, closedPlaceFor, newGame, prankWeekBlocker, turnPreview, seatsOfKinds, stepBot, scoreOf, scoreRoomOf, setupSession, soloSeats, standingsOf, startSession, step, turnOrderFor, viewFor,
} from "../rules";
import type { GameEvent, GameState, PlayerState, Session } from "../rules";
import { endWeek, fresh } from "./helpers";

type Rec = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const seats = 4;
const rotationStart = (week: number) => (week - 1) % seats;

/** Avança `fresh(seed)` até a abertura da semana `week` (todos encerram o turno direto). */
function atWeek(week: number, seed = 1, edit: (state: GameState) => GameState = (s) => s): GameState {
  let state = fresh(seed);
  while (state.week < week) state = endWeek(state.week === week - 1 ? edit(state) : state, false);
  return state;
}

/** Joga a semana inteira só encerrando turnos e devolve quem começou cada turno, na ordem. */
function turnsOfWeek(state: GameState): { readonly started: readonly number[]; readonly events: readonly GameEvent[] } {
  let current = state;
  const started = [current.turn];
  const events: GameEvent[] = [];
  for (let guard = 0; guard < 10 && current.week === state.week && current.phase === "playing"; guard++) {
    const result = step(current, { type: "EndWeek", by: current.turn });
    events.push(...result.events);
    for (const event of result.events) if (event.type === "TurnStarted") started.push(event.player);
    current = result.state;
  }
  return { started, events };
}

/** Os mesmos números para todos, para isolar um critério de desempate de cada vez. */
const same: Partial<PlayerState> = { health: 60, education: 30, happiness: 60, stress: 20, cash: 300, bank: 0, debt: 0 };
const everyone = (state: GameState, fields: Partial<PlayerState> = same): GameState => ({ ...state, players: state.players.map((p) => ({ ...p, ...fields })) });
const only = (state: GameState, index: number, fields: Partial<PlayerState>): GameState => ({ ...state, players: state.players.map((p, i) => (i === index ? { ...p, ...fields } : p)) });

describe("ordem do turno: rotação a cada semana", () => {
  it("a semana N começa no lugar (N − 1) mod 4 e segue a ordem dos lugares, em todas as semanas antes da última", () => {
    for (let week = 1; week < finalWeek; week++) {
      const start = rotationStart(week);
      expect(rotationOrder(week, seats)).toEqual([0, 1, 2, 3].map((k) => (start + k) % seats));
    }
    expect(turns.rotation).toBe(true);
  });

  it("o estado guarda a ordem da semana, o primeiro da ordem abre a semana e os turnos seguem a ordem até a virada", () => {
    let state = fresh(1);
    for (let week = 1; week < finalWeek; week++) {
      expect(state.week).toBe(week);
      expect(state.order).toEqual(rotationOrder(week, seats));
      expect(state.turn).toBe(state.order[0]);
      const { started, events } = turnsOfWeek(state);
      expect(started).toEqual(state.order);
      // a semana só fecha depois do último da ordem
      const ended = events.findIndex((event) => event.type === "WeekEnded");
      const lastTurn = events.findIndex((event) => event.type === "TurnEnded" && event.player === state.order[seats - 1]);
      expect(ended).toBe(lastTurn + 1);
      state = endWeek(state, false);
    }
  });

  it("antes da última semana cada lugar abre e fecha a semana quase o mesmo número de vezes (diferença de no máximo 1)", () => {
    const firsts = [0, 0, 0, 0];
    const lasts = [0, 0, 0, 0];
    for (let week = 1; week < finalWeek; week++) {
      const order = rotationOrder(week, seats);
      firsts[order[0]]++;
      lasts[order[seats - 1]]++;
    }
    expect(Math.max(...firsts) - Math.min(...firsts)).toBeLessThanOrEqual(1);
    expect(Math.max(...lasts) - Math.min(...lasts)).toBeLessThanOrEqual(1);
  });

  it("quem joga e recusa de quem não é a vez continuam valendo com a ordem nova", () => {
    const state = atWeek(2);
    expect(state.turn).toBe(1);
    const other = step(state, { type: "EndWeek", by: 0 });
    expect(other.state).toBe(state);
    expect(other.events).toEqual([{ type: "EndWeekRejected", player: 1, reason: "not_your_turn" }]);
    expect(nextInOrder(state.order, 1)).toBe(2);
    expect(nextInOrder(state.order, 0)).toBeNull();
    expect(nextInOrder(state.order, 9)).toBeNull();
  });
});

describe("ordem do turno: última semana pelo placar", () => {
  it("a última semana é a da partida", () => {
    expect(finalWeek).toBe(balance.weeks);
    expect(isFinalWeek(finalWeek - 1)).toBe(false);
    expect(isFinalWeek(finalWeek)).toBe(true);
  });

  it("na semana 12 o líder joga primeiro e o último colocado joga por último (placar depois da virada da semana 11)", () => {
    const state = atWeek(finalWeek, 1, (s) => {
      // o lugar 2 lidera com folga, o 0 vem em segundo, o 3 em terceiro e o 1 fica em último
      let edited = everyone(s);
      edited = only(edited, 2, { education: 90, happiness: 90 });
      edited = only(edited, 0, { education: 70 });
      edited = only(edited, 3, { education: 50 });
      return only(edited, 1, { education: 5, health: 30 });
    });
    expect(state.week).toBe(finalWeek);
    expect(state.order).toEqual([2, 0, 3, 1]);
    expect(state.turn).toBe(2);
    // a mesma ordem do placar provisório (o desempate da rotação não entra: não há empate)
    expect(state.order).toEqual(rankPlayers(state.players).ranking.map((row) => row.player));
    expect(turnsOfWeek(state).started).toEqual([2, 0, 3, 1]);
  });

  it("a ordem da semana 12 é a do placar de todas as categorias, não a da rotação", () => {
    const state = atWeek(finalWeek, 5);
    const scores = state.order.map((player) => scoreOf(state.players[player]).score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    expect(state.order).toEqual(standingsOf(state.players, rotationOrder(finalWeek, seats)).map((row) => row.player));
  });

  it("desempate: mais dinheiro, depois mais Saúde, depois a posição na rotação da semana", () => {
    const base = everyone(fresh(1));
    const rotation12 = rotationOrder(finalWeek, seats);
    expect(rotation12).toEqual([3, 0, 1, 2]);
    // tudo igual: vale a rotação daquela semana
    expect(turnOrderFor(finalWeek, base.players)).toEqual(rotation12);
    // mesmo placar, mais dinheiro na frente ($18 a mais não muda a pontuação de quem já passa do teto)
    const moneyCap = scoring.categories.money.max * scoring.categories.money.per;
    const rich = everyone(fresh(1), { ...same, cash: moneyCap + 100 });
    const moneyTie = only(rich, 1, { cash: moneyCap + 150 });
    expect(scoreOf(moneyTie.players[1]).score).toBe(scoreOf(moneyTie.players[0]).score);
    expect(turnOrderFor(finalWeek, moneyTie.players)).toEqual([1, 3, 0, 2]);
    // mesmo placar e mesmo dinheiro: mais Saúde na frente (+10 de Saúde e −10 de Felicidade mantêm a pontuação)
    const healthTie = only(base, 2, { health: 70, happiness: 50 });
    expect(scoreOf(healthTie.players[2]).score).toBe(scoreOf(healthTie.players[0]).score);
    expect(moneyOf(healthTie.players[2])).toBe(moneyOf(healthTie.players[0]));
    expect(turnOrderFor(finalWeek, healthTie.players)).toEqual([2, 3, 0, 1]);
  });

  it("o desempate é determinístico: a mesma entrada dá sempre a mesma ordem", () => {
    const players = everyone(fresh(7)).players;
    expect(turnOrderFor(finalWeek, players)).toEqual(turnOrderFor(finalWeek, players));
    expect(turnOrderFor(finalWeek, [...players].reverse())).toEqual(rotationOrder(finalWeek, seats));
  });

  it("ordens válidas: cada lugar exatamente uma vez", () => {
    for (let week = 1; week <= finalWeek; week++) expect(isTurnOrder(turnOrderFor(week, fresh(week).players), seats)).toBe(true);
    expect(isTurnOrder([0, 1, 2], seats)).toBe(false);
    expect(isTurnOrder([0, 1, 1, 2], seats)).toBe(false);
    expect(isTurnOrder([0, 1, 2, 4], seats)).toBe(false);
    expect(isTurnOrder("0123", seats)).toBe(false);
  });

  it("a partida termina depois do último da ordem da semana 12 e o resultado não depende da ordem", () => {
    const state = atWeek(finalWeek, 3);
    const { events } = turnsOfWeek(state);
    const ended = events.find((event) => event.type === "GameEnded");
    expect(ended).toBeDefined();
    const last = events.filter((event) => event.type === "TurnEnded").at(-1);
    expect(last).toEqual({ type: "TurnEnded", player: state.order[seats - 1] });
  });
});

describe("sabotagem na última semana: uma regra só (prankWeekBlocker)", () => {
  it("“Fechar lugar” não é vendido nas duas últimas semanas e a Banca fecha na última", () => {
    for (let week = 1; week <= finalWeek - 2; week++) expect(prankWeekBlocker("fechar", week)).toBeNull();
    expect(prankWeekBlocker("fechar", finalWeek - 1)).toBe("close_late");
    expect(prankWeekBlocker("fechar", finalWeek)).toBe("shop_closed");
    // as outras pegadinhas seguem à venda até a penúltima semana
    expect(prankWeekBlocker("trote", finalWeek - 1)).toBeNull();
    expect(prankWeekBlocker("trote", finalWeek)).toBe("shop_closed");
  });

  it("em partidas inteiras, nenhum lugar fica fechado na semana 12 (a pegadinha só vale na semana seguinte à compra)", () => {
    for (const seed of [1, 2, 3, 4]) {
      let state = newGame(seed, seatsOfKinds(["bot", "bot", "bot", "bot"]));
      for (let guard = 0; guard < 20_000 && state.phase === "playing"; guard++) {
        if (state.week === finalWeek) for (const player of state.players) expect(closedPlaceFor(player)).toBeNull();
        state = stepBot(state).state;
      }
      expect(state.phase).toBe("ended");
    }
  });
});

describe("“Última chance”: dados da tela", () => {
  it("só existe na última semana, com a partida em andamento", () => {
    expect(lastChanceOf(atWeek(finalWeek - 1), 0, true)).toBeNull();
    expect(viewFor(atWeek(finalWeek - 1), 0).lastChance).toBeNull();
    const state = atWeek(finalWeek);
    expect(lastChanceOf(state, 0, true)).not.toBeNull();
    expect(lastChanceOf({ ...state, phase: "ended" }, 0, true)).toBeNull();
  });

  it("o placar é o da pontuação de agora, do líder ao último, e a ordem é a da semana", () => {
    const state = atWeek(finalWeek, 4);
    const chance = viewFor(state, 0).lastChance!;
    expect(chance.week).toBe(finalWeek);
    expect(chance.order).toEqual(state.order);
    expect(chance.standings.map((row) => row.player)).toEqual(state.order);
    for (const row of chance.standings) {
      const { score, breakdown } = scoreOf(state.players[row.player]);
      expect(row.score).toBe(score);
      expect(row.name).toBe(state.players[row.player].name);
      const parts = Object.fromEntries(row.parts.map((part) => [part.id, part.points]));
      expect(parts).toEqual({ ...breakdown });
    }
    expect(chance.standings.map((row) => row.rank)).toEqual([1, 2, 3, 4]);
  });

  it("o que ainda vale ponto: pontos de hoje, teto e o ganho de um passo, pela própria pontuação", () => {
    const state = only(atWeek(finalWeek, 1), 0, { cash: 360, bank: 0, debt: 0, health: 50, education: 40, happiness: 95, stress: 30 });
    const chance = lastChanceOf(state, 0, true)!;
    const room = Object.fromEntries(chance.room.map((row) => [row.id, row]));
    const { breakdown } = scoreOf(state.players[0]);
    // dinheiro: $360 → 30 pontos ($12 por ponto); teto 90; +$100 → +8
    expect(room.money).toMatchObject({ points: breakdown.money, ceiling: 90, room: 90 - breakdown.money, step: { amount: 100, points: 8 } });
    // Saúde 50 → 40 (4 pontos a cada 5); teto 80; +10 → +8
    expect(room.health).toMatchObject({ points: 40, ceiling: 80, room: 40, step: { amount: 10, points: 8 } });
    // Felicidade perto do teto: o passo para no máximo
    expect(room.happiness).toMatchObject({ points: 76, ceiling: 80, room: 4, step: { amount: 10, points: 4 } });
    // Estresse 30 → −3 (1 a cada 3 acima de 20); zerar devolve 3
    expect(room.stress).toMatchObject({ points: -3, ceiling: 0, room: 3, step: { amount: 10, points: 3 } });
    // Missões: o objetivo ainda não conta (só na checagem); o teto é o do objetivo (as missões globais não existem)
    expect(room.missions).toMatchObject({ points: 0, ceiling: scoring.categories.missions.objective, room: scoring.categories.missions.objective });
    // categorias sem passo típico: pontos de hoje e o teto da categoria
    expect(room.career).toMatchObject({ points: breakdown.career, ceiling: scoring.categories.career.max, step: null });
    expect(chance.room.map((row) => row.id)).toEqual(scoring.order);
  });

  it("jogadas que mais rendem: vêm da prévia de ação (possíveis agora) e somam pontos pela própria pontuação", () => {
    const state = only(atWeek(finalWeek, 1), 0, { cash: 200, health: 40, education: 30, happiness: 50, stress: 40 });
    const chance = lastChanceOf(state, 0, true)!;
    expect(chance.moves).toEqual(chanceMoves(state, 0));
    expect(chance.moves.length).toBeGreaterThan(0);
    expect(chance.moves.length).toBeLessThanOrEqual(chanceMoveCount);
    for (const [index, move] of chance.moves.entries()) {
      const preview = turnPreview({ ...state, turn: 0 }, move.placeId, move.actionId, move.jobId, { week: state.week })!;
      expect(preview.blocker).toBeNull();
      expect(move.hours).toBe(preview.totalHours);
      expect(move.points).toBeGreaterThan(0);
      if (index > 0) expect(move.points).toBeLessThanOrEqual(chance.moves[index - 1].points);
    }
    // a manchete da semana entra na prévia: com a Semana da leitura, estudar rende pelo menos o mesmo
    const plain = chanceMoves({ ...state, news: null }, 0, 50).find((move) => move.actionId === "study");
    const reading = chanceMoves({ ...state, news: "semana_leitura" }, 0, 50).find((move) => move.actionId === "study");
    if (plain && reading) expect(reading.points).toBeGreaterThanOrEqual(plain.points);
  });

  it("o andamento do objetivo é só de quem vê; sem objetivo revelado, nada dele aparece", () => {
    const state = atWeek(finalWeek, 2);
    const mine = lastChanceOf(state, 1, true)!;
    expect(mine.objective?.id).toBe(state.players[1].objective.id);
    const hidden = lastChanceOf(state, 1, false)!;
    expect(hidden.objective).toBeNull();
    expect(hidden.room.some((row) => row.id === "missions")).toBe(false);
    // tela dividida (fim do hot-seat) não mostra objetivo de ninguém
    expect(viewFor(state, 1, { shared: true }).lastChance?.objective ?? null).toBeNull();
  });

  it("scoreRoomOf nunca dá espaço negativo", () => {
    const state = atWeek(finalWeek, 6);
    for (const player of state.players) for (const row of scoreRoomOf(player)) expect(row.room).toBeGreaterThanOrEqual(0);
  });
});

describe("ordem do turno no hot-seat e no solo", () => {
  it("no solo os bots que vêm antes na ordem jogam sozinhos e o aparelho fica com o humano", () => {
    let session: Session = startSession(setupSession(soloSeats(), 1)).session;
    const advance = () => {
      const game = session.game!;
      const result = runBots(step(game, { type: "ChooseEvent", eventId: game.players[0].pendingEvent ?? "", optionIndex: 0, by: 0 }).state);
      const ended = runBots(step(result.state, { type: "EndWeek", by: 0 }).state);
      session = { ...session, game: ended.state };
    };
    advance();
    const game = session.game!;
    expect(game.week).toBe(2);
    expect(game.order).toEqual([1, 2, 3, 0]);
    expect(game.turn).toBe(0);
  });

  it("o save guarda a ordem e a lê de volta; ordem impossível é save danificado", () => {
    const state = atWeek(3);
    const session: Session = { phase: "playing", seats: soloSeats(), seed: 1, game: runBots(state).state, holder: 0, handoff: null };
    expect(session.game!.turn).toBe(0);
    const parsed = decodeSave(encodeSave(session, 2)!);
    expect(parsed).toMatchObject({ ok: true });
    if (parsed.ok) expect(parsed.session.game!.order).toEqual(rotationOrder(3, seats));
    const raw = JSON.parse(encodeSave(session, 2)!) as Rec;
    const bad = (order: unknown) => decodeSave(JSON.stringify({ ...raw, session: { ...raw.session, game: { ...raw.session.game, order } } }));
    expect(bad([0, 1, 2])).toMatchObject({ ok: false, refusal: "corrupt" });
    expect(bad([0, 0, 1, 2])).toMatchObject({ ok: false, refusal: "corrupt" });
    expect(bad(undefined)).toMatchObject({ ok: false, refusal: "corrupt" });
  });

  it("migra v10 → v11: a semana em andamento segue a ordem dos lugares; o original não muda", () => {
    const state = fresh(1);
    const session: Session = { phase: "playing", seats: soloSeats(), seed: 1, game: state, holder: 0, handoff: null };
    const raw = JSON.parse(encodeSave(session, 0)!) as Rec;
    const { order: dropped, ...legacyGame } = raw.session.game;
    void dropped;
    const v10 = { ...raw, saveVersion: 10, session: { ...raw.session, game: legacyGame } };
    const text = JSON.stringify(v10);
    const parsed = decodeSave(text);
    expect(parsed).toMatchObject({ ok: true, from: 10 });
    if (parsed.ok) expect(parsed.session.game!.order).toEqual([0, 1, 2, 3]);
    expect(JSON.stringify(v10)).toBe(text);
  });
});
