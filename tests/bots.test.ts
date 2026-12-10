import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import { nextRandom } from "../rules/rng";
import { adjustWeights, autoplay, botChoose, botChooseWeighted, legalActions, newGame, runBots, step, stepBot, valueOf, weightsFor } from "../rules";
import type { Action, GameState } from "../rules";
import { at, fresh, housing, me, patch } from "./helpers";

/** Joga o turno do humano de forma simples (evento + encerrar) e deixa os bots jogarem. */
function humanSkipsWeek(state: GameState): GameState {
  let current = state;
  if (me(current, 0).pendingEvent) {
    const choice = legalActions(current)[0];
    current = step(current, { ...choice, by: 0 }).state;
  }
  current = step(current, { type: "EndWeek", by: 0 }).state;
  return runBots(current).state;
}

/** Mesma ação; numa operação de banco o valor do bot só precisa caber no máximo que a regra aceita. */
const same = (chosen: Action, legal: Action) =>
  chosen.type === "Bank" && legal.type === "Bank"
    ? chosen.op === legal.op && chosen.amount >= 1 && chosen.amount <= legal.amount
    : JSON.stringify(chosen) === JSON.stringify(legal);

describe("bots", () => {
  it("só escolhem entre as legalActions, em qualquer ponto de várias partidas", () => {
    for (const seed of [1, 2, 3]) {
      let state = newGame(seed);
      for (let guard = 0; guard < 4000 && state.phase === "playing"; guard++) {
        const choice = botChoose(state, state.turn === 0 ? "bot_estudo" : undefined);
        expect(legalActions(state).some((legal) => same(choice.action, legal))).toBe(true);
        state = step({ ...state, rngState: choice.rngState }, { ...choice.action, by: state.turn }).state;
      }
      expect(state.phase).toBe("ended");
    }
  });

  it("runBots joga os turnos de bot (os três do fim da semana 1 e os três que abrem a semana 2) e devolve a vez ao humano, com 60 h", () => {
    const start = fresh(2);
    const afterHuman = step(start, { type: "EndWeek", by: 0 }).state;
    expect(afterHuman.turn).toBe(1);
    const result = runBots(afterHuman);
    expect(result.state).toMatchObject({ week: 2, turn: 0, phase: "playing" });
    // Semana 2 na rotação: 1, 2, 3 e o humano por último.
    expect(result.state.order).toEqual([1, 2, 3, 0]);
    expect(result.events.filter((e) => e.type === "TurnEnded").map((e) => "player" in e && e.player)).toEqual([1, 2, 3, 1, 2, 3]);
    expect(result.events.some((e) => e.type === "WeekEnded")).toBe(true);
    // Mesma entrada, mesma saída (inclui o ε dos bots).
    expect(runBots(afterHuman)).toEqual(result);
    // Para quando é a vez do humano.
    expect(runBots(result.state).state).toBe(result.state);
  });

  it("as mesmas entradas do humano com a mesma semente repetem a partida inteira", () => {
    const play = (seed: number) => {
      let state = newGame(seed);
      for (let week = 0; week < 12; week++) state = humanSkipsWeek(state);
      return state;
    };
    const a = play(11);
    expect(a.phase).toBe("ended");
    expect(a.week).toBe(12);
    expect(a).toEqual(play(11));
    expect(a.rngState).not.toBe(play(12).rngState);
  });

  it("autoplay termina em 12 semanas exatas, sem horas negativas e sem estourar as faixas", () => {
    for (const seed of [1, 5, 9]) {
      const end = autoplay(newGame(seed), "bot_estudo");
      expect(end).toMatchObject({ phase: "ended", week: balance.weeks });
      for (const player of end.players) {
        expect(player.cash).toBeGreaterThanOrEqual(balance.limits.cash.min);
        expect(player.debt).toBeLessThanOrEqual(balance.bank.debtCap);
        for (const key of ["health", "education", "happiness", "stress", "clothes"] as const) {
          expect(player[key]).toBeGreaterThanOrEqual(0);
          expect(player[key]).toBeLessThanOrEqual(100);
        }
        expect(player.fridge).toBeGreaterThanOrEqual(0);
        expect(player.fridge).toBeLessThanOrEqual(14);
      }
    }
  });

  it("a mesma regra vale para o bot: uma ação ilegal de bot é recusada como a de qualquer jogador", () => {
    const state = patch(fresh(1), {}, 0);
    const turnBot = { ...state, turn: 1 };
    const result = step(turnBot, { type: "DoAction", placeId: "mercado", actionId: "buy_food", by: 1 });
    expect(result.state).toBe(turnBot);
    expect(result.events[0]).toMatchObject({ type: "ActionRejected", player: 1, reason: "wrong_place" });
  });
});

describe("decisão do bot: regras duras, score e ε", () => {
  const botTurn = (fields = {}, weekFields = {}): GameState => ({ ...patch({ ...fresh(3), turn: 1 }, fields, 1), ...weekFields });

  it("score = Σ w·Δ·100 / horas; estresse conta pela redução; objetivo soma +5 só a partir da semana 4", () => {
    const grana = weightsFor(me(fresh(1), 1), 1);
    expect(grana).toEqual({ money: 10, health: 5, education: 4, happiness: 4, stress: 6 });
    expect(valueOf(grana, { money: -15, health: 6, education: 0, happiness: 1, stress: -4, fridge: 0, meals: 0 })).toBe(10 * -15 + 6 * (5 * 6 + 4 * 1 + 6 * 4));
    const player = { ...me(fresh(1), 1), objective: { id: "sage" as const, revealed: true, done: false } };
    expect(weightsFor(player, 3).education).toBe(4);
    expect(weightsFor(player, 4).education).toBe(4 + balance.bots.objectiveBoost);
    expect(weightsFor({ ...player, objective: { id: "saver", revealed: true, done: false } }, 5).money).toBe(10 + balance.bots.objectiveBoost);
    expect(weightsFor({ ...player, objective: { id: "bonvivant", revealed: true, done: false } }, 5).happiness).toBe(4 + balance.bots.objectiveBoost);
  });

  it.each([["bot_grana", 6], ["bot_estudo", 6], ["bot_zen", 9]])("dobra o peso de estresse de %s acima do limiar da penalidade (20) só nas duas últimas semanas", (profile, weight) => {
    const player = { ...me(fresh(1), 1), profile };
    expect(weightsFor({ ...player, stress: 60 }, 10).stress).toBe(weight);
    expect(weightsFor({ ...player, stress: 20 }, 11).stress).toBe(weight);
    expect(weightsFor({ ...player, stress: 21 }, 11).stress).toBe(2 * weight);
    expect(weightsFor({ ...player, stress: 21 }, 12).stress).toBe(2 * weight);
  });

  it("pesos explícitos recebem os mesmos ajustes dos perfis e decidem igual ao perfil de mesmos pesos", () => {
    const base = { money: 3, health: 2, education: 9, happiness: 1, stress: 4 };
    const player = { ...me(fresh(1), 1), objective: { id: "sage" as const, revealed: true, done: false }, stress: 40 };
    expect(adjustWeights(base, player, 3)).toEqual(base);
    expect(adjustWeights(base, player, 4)).toEqual({ ...base, education: 9 + balance.bots.objectiveBoost });
    expect(adjustWeights(base, player, 12)).toEqual({ ...base, education: 9 + balance.bots.objectiveBoost, stress: 8 });
    expect(adjustWeights(base, player, 4)).not.toBe(base);
    // Sem papel: o peso extra do papel depende do perfil (preferido ou não) e fica de fora desta comparação.
    for (const profile of ["bot_grana", "bot_estudo", "bot_zen"]) {
      for (const seed of [1, 2, 3]) {
        const state = { ...fresh(seed), turn: 1, players: fresh(seed).players.map((p) => ({ ...p, role: { ...p.role, id: null } })) };
        const weights = weightsFor(me(state, 1), state.week, profile);
        expect(botChooseWeighted(state, balance.bots.profiles[profile as "bot_grana"])).toEqual(botChoose(state, profile));
        expect(adjustWeights(balance.bots.profiles[profile as "bot_grana"], me(state, 1), state.week)).toEqual(weights);
      }
    }
  });

  it("escolhe a opção legal do evento pelo valor por hora, sem gastar RNG", () => {
    const state = botTurn({ pendingEvent: "prazo_apertado" });
    expect(botChoose(state)).toEqual({
      action: { type: "ChooseEvent", eventId: "prazo_apertado", optionIndex: 1 },
      rngState: state.rngState,
    });
    // sem horas, só a opção que não gasta tempo cabe
    const withoutHours = botTurn({ pendingEvent: "prazo_apertado", hours: 0 });
    expect(botChoose(withoutHours).action).toEqual({ type: "ChooseEvent", eventId: "prazo_apertado", optionIndex: 2 });
  });

  it("saúde < 35: só ações que dão saúde", () => {
    let state = { ...at(botTurn({ health: 20, pendingEvent: null }), "academia", {}, 60), turn: 1 };
    const done: number[] = [];
    for (let i = 0; i < 4 && done.length === 0; i++) {
      const result = stepBot(state);
      const first = result.events[0];
      if (first.type === "ActionDone") done.push(first.deltas.health);
      state = result.state;
    }
    // Pode caminhar antes (para um lugar melhor), mas a primeira ação feita dá saúde.
    expect(done).toHaveLength(1);
    expect(done[0]).toBeGreaterThan(0);
  });

  it("faltam refeições e restam poucas horas: come antes de qualquer coisa", () => {
    const state = { ...at(botTurn({ pendingEvent: null, mealsThisWeek: 0, money: 100 }), "fastfood", {}, 5), turn: 1 };
    const choice = botChoose(state);
    expect(choice.action).toEqual({ type: "DoAction", placeId: "fastfood", actionId: "eat_fast" });
    expect(choice.rngState).toBe(state.rngState); // regra dura não gasta o ε
    // Com muitas horas e dinheiro a regra não vale e o bot segue o score.
    expect(botChoose({ ...state, players: state.players.map((p, i) => (i === 1 ? { ...p, hours: 50 } : p)) }).action).not.toEqual({ type: "DoAction", placeId: "fastfood", actionId: "eat_fast" });
  });

  it("aluguel vencendo sem dinheiro: só ações que dão dinheiro", () => {
    const worker = { jobId: "atendente", xp: 0, promoted: false };
    const state = { ...at(botTurn({ pendingEvent: null, mealsThisWeek: 3, leisureThisWeek: 1, job: worker, money: 10, housing: housing("cheap", 1) }), "fastfood", {}, 60), turn: 1 };
    expect(botChoose(state).action).toEqual({ type: "DoAction", placeId: "fastfood", actionId: "work_shift" });
  });

  it("sem 4ª repetição seguida da mesma ação", () => {
    let state = { ...at(botTurn({ pendingEvent: null, mealsThisWeek: 3, leisureThisWeek: 1, health: 30, stress: 60 }), "home", {}, 60), turn: 1 };
    const seen: string[] = [];
    for (let i = 0; i < 8; i++) {
      const choice = botChoose(state);
      const action = choice.action;
      if (action.type !== "DoAction") { if (action.type === "EndWeek") break; state = step({ ...state, rngState: choice.rngState }, { ...action, by: 1 }).state; continue; }
      seen.push(action.actionId);
      state = step({ ...state, rngState: choice.rngState }, { ...action, by: 1 }).state;
    }
    for (let i = 3; i < seen.length; i++) expect(seen.slice(i - 3, i + 1).every((id) => id === seen[i])).toBe(false);
  });

  it("ε: ~12% das decisões com ≥ 2 candidatos positivos escolhem o 2º; as outras escolhem o 1º", () => {
    // Com no máximo o limite de depósito em mão o bot não vai ao banco: toda decisão é entre as ações do lugar.
    const base = { ...at(botTurn({ pendingEvent: null, mealsThisWeek: 3, leisureThisWeek: 1, cash: balance.bank.bots.depositAbove }), "parque", {}, 60), turn: 1 };
    const counts = new Map<string, number>();
    let rng = 12345;
    const N = 4000;
    for (let i = 0; i < N; i++) {
      rng = nextRandom(rng);
      const choice = botChoose({ ...base, rngState: rng });
      const key = JSON.stringify(choice.action);
      counts.set(key, (counts.get(key) ?? 0) + 1);
      expect(choice.rngState).toBe(nextRandom(rng)); // uma amostra por decisão com ≥ 2 candidatos
    }
    const shares = [...counts.values()].sort((a, b) => b - a).map((n) => n / N);
    expect(shares).toHaveLength(2);
    expect(shares[0]).toBeGreaterThan(0.85);
    expect(shares[1]).toBeGreaterThan(0.1);
    expect(shares[1]).toBeLessThan(0.14);
    expect(balance.bots.epsilonBps).toBe(1200);
  });

  it("stepBot aplica a decisão pelas mesmas regras e já guarda o PRNG depois do ε", () => {
    const state = { ...at(botTurn({ pendingEvent: null, mealsThisWeek: 3, leisureThisWeek: 1 }), "parque", {}, 60), turn: 1 };
    const choice = botChoose(state);
    const result = stepBot(state);
    expect(result.state).toEqual(step({ ...state, rngState: choice.rngState }, { ...choice.action, by: 1 }).state);
  });
});
