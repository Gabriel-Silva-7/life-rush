import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import eventsData from "../content/events.json";
import jobsData from "../content/jobs.json";
import { applyChange, eventDefs, jobs, legalActions, objectiveDefs, rankPlayers, scoreOf, shiftPay, step, viewFor, wageOf } from "../rules";
import type { GameState, PlayerState } from "../rules";
import { at, fresh, me, patch } from "./helpers";
import { drawEvent, recentEventLimit } from "../rules/events";
import { beginWeek } from "../rules/week";

const doIt = (state: GameState, placeId: string, actionId: string, jobId?: string) =>
  step(state, { type: "DoAction", placeId, actionId, ...(jobId ? { params: { jobId } } : {}) });

describe("eventos pessoais (content/events.json, provisórios)", () => {
  it("tem 20 eventos únicos, pesos positivos somando 100 e uma opção sem custo em dinheiro", () => {
    const ids = eventsData.events.map((e) => e.id);
    expect(new Set(ids).size).toBe(20);
    expect(ids).toEqual(expect.arrayContaining(["vizinho_barulhento", "convite_festa", "bonus_surpresa"]));
    expect(eventDefs.reduce((total, event) => total + event.weight, 0)).toBe(100);
    expect(eventDefs.every((e) => e.weight > 0 && e.options.some((option) => (option.money ?? 0) >= 0))).toBe(true);
  });

  it("sorteia deterministicamente entre eventos elegíveis e guarda só os quatro mais recentes por jogador", () => {
    let state = fresh(7);
    for (let week = 1; week <= 12; week++) {
      const first = beginWeek(state, week).state;
      expect(first).toEqual(beginWeek(state, week).state);
      for (const [index, player] of first.players.entries()) {
        const previous = state.players[index].recentEvents;
        expect(previous).not.toContain(player.pendingEvent);
        expect(player.recentEvents).toEqual([...previous, player.pendingEvent].slice(-recentEventLimit));
      }
      state = first;
    }
    expect(viewFor(state, 0).player).not.toHaveProperty("recentEvents");
    const blocked = eventDefs.slice(0, 4).map(({ id }) => id);
    expect(blocked).not.toContain(drawEvent(1, blocked).id);
  });

  it("aplica cada opção com clamp e horas/dinheiro/lazer", () => {
    const base = patch(fresh(1), { pendingEvent: "vizinho_barulhento" });
    const choose = (state: GameState, eventId: string, optionIndex: number) => step(state, { type: "ChooseEvent", eventId, optionIndex });
    expect(me(choose(base, "vizinho_barulhento", 0).state)).toMatchObject({ hours: 58, stress: 23, pendingEvent: null });
    expect(me(choose(base, "vizinho_barulhento", 1).state)).toMatchObject({ health: 66, hours: 60, stress: 24 });
    expect(me(choose(base, "vizinho_barulhento", 2).state)).toMatchObject({ money: 110, health: 70 });
    const party = patch(fresh(1), { pendingEvent: "convite_festa" });
    expect(me(choose(party, "convite_festa", 0).state)).toMatchObject({ hours: 56, money: 105, happiness: 66, stress: 16, leisureThisWeek: 1 });
    expect(me(choose(party, "convite_festa", 1).state)).toMatchObject({ stress: 22, hours: 60 });
    const bonus = patch(fresh(1), { pendingEvent: "bonus_surpresa" });
    expect(me(choose(bonus, "bonus_surpresa", 0).state)).toMatchObject({ money: 160 });
    expect(me(choose(bonus, "bonus_surpresa", 1).state)).toMatchObject({ happiness: 64, leisureThisWeek: 1, money: 140 });
    expect(me(choose(patch(bonus, { happiness: 98 }), "bonus_surpresa", 1).state).happiness).toBe(100);
  });

  it("recusa opção inexistente, evento errado e opção sem dinheiro (sem mudar o estado); sempre sobra uma opção", () => {
    const poor = patch(fresh(1), { pendingEvent: "convite_festa", money: 14 });
    for (const [eventId, optionIndex, reason] of [
      ["convite_festa", 0, "insufficient_money"],
      ["convite_festa", 7, "unknown_option"],
      ["convite_festa", -1, "unknown_option"],
      ["bonus_surpresa", 0, "no_event"],
    ] as const) {
      const result = step(poor, { type: "ChooseEvent", eventId, optionIndex });
      expect(result.state).toBe(poor);
      expect(result.events).toEqual([{ type: "EventRejected", player: 0, eventId, optionIndex, reason }]);
    }
    expect(legalActions(poor)).toEqual([{ type: "ChooseEvent", eventId: "convite_festa", optionIndex: 1 }]);
    for (const event of eventDefs) {
      const broke = patch(fresh(1), { pendingEvent: event.id, money: 0, hours: 30 });
      expect(legalActions(broke).length).toBeGreaterThan(0);
    }
  });
});

describe("faixa alta e limite de lazer", () => {
  it.each([[69, 5], [70, 2]])("aplica o ganho de S, E e F com valor inicial %i", (before, gain) => {
    const player = { ...me(fresh(1)), health: before, education: before, happiness: before };
    expect(applyChange(player, { effects: { health: 5, education: 5, happiness: 5 } }).deltas)
      .toMatchObject({ health: gain, education: gain, happiness: gain });
    expect(applyChange(player, { effects: { health: 1, education: -5 } }).deltas)
      .toMatchObject({ health: 1, education: -5 });
  });

  it("a quinta ação de lazer afeta saúde e estresse e preserva a felicidade", () => {
    const base = patch(fresh(1), { leisureThisWeek: balance.gains.leisureLimit - 1, happiness: 60, stress: 20 });
    const park = at(base, "parque");
    const fourth = doIt(park, "parque", "walk_park").state;
    expect(me(fourth)).toMatchObject({ happiness: 62, stress: 15, health: 71 });
    const fifth = doIt(fourth, "parque", "walk_park").state;
    expect(me(fifth)).toMatchObject({ happiness: 62, stress: 10, health: 72 });
  });

  it("eventos também passam pela faixa alta e pelo limite de lazer", () => {
    const base = patch(fresh(1), { pendingEvent: "bonus_surpresa", happiness: 70 });
    const action = { type: "ChooseEvent", eventId: "bonus_surpresa", optionIndex: 1 } as const;
    expect(me(step(base, action).state)).toMatchObject({ happiness: 72, money: 140 });
    const atLimit = patch(base, { leisureThisWeek: balance.gains.leisureLimit });
    expect(me(step(atLimit, action).state)).toMatchObject({ happiness: 70, money: 140 });
  });
});

describe("renda mínima: apply_job e work_shift (provisória; ids e promoção da spec)", () => {
  it("usa os ids e lugares da spec e deixa o vendedor de fora (não há `shopping` no mapa)", () => {
    expect(jobs.map((j) => [j.id, j.placeId])).toEqual([
      ["atendente", "fastfood"], ["repositor", "mercado"], ["instrutor", "academia"], ["monitor", "universidade"], ["produtor", "centro_cultural"],
    ]);
    expect(jobsData.promotion).toEqual({ xp: 6, wageNumerator: 125, wageDenominator: 100 });
  });

  it("candidatura exige educação mínima e não repete o emprego atual", () => {
    const agency = at(fresh(1), "agencia");
    const rejected = doIt(agency, "agencia", "apply_job", "instrutor");
    expect(rejected.state).toBe(agency);
    expect(rejected.events[0]).toMatchObject({ type: "ActionRejected", reason: "education_required" });
    const hired = doIt(agency, "agencia", "apply_job", "atendente");
    expect(me(hired.state)).toMatchObject({ job: { jobId: "atendente", xp: 0, promoted: false }, hours: 59 });
    expect(doIt(hired.state, "agencia", "apply_job", "atendente").events[0]).toMatchObject({ reason: "already_employed" });
    expect(me(doIt(patch(hired.state, { education: 20 }), "agencia", "apply_job", "instrutor").state).job?.jobId).toBe("instrutor");
  });

  it("turno só no emprego certo: paga wage × horas, dá XP e promove uma vez em 6 turnos (×125/100, divisão inteira)", () => {
    const worker = at(patch(fresh(1), { job: { jobId: "atendente", xp: 0, promoted: false } }), "fastfood", {}, 60);
    expect(doIt(at(fresh(1), "fastfood"), "fastfood", "work_shift").events[0]).toMatchObject({ reason: "no_job" });
    expect(doIt(at(patch(fresh(1), { job: { jobId: "repositor", xp: 0, promoted: false } }), "fastfood"), "fastfood", "work_shift").events[0]).toMatchObject({ reason: "no_job" });
    let state = worker;
    const pays: number[] = [];
    for (let i = 0; i < 8; i++) {
      const before = me(state).money;
      state = patch(state, { hours: 60, repeat: null });
      state = doIt(state, "fastfood", "work_shift").state;
      pays.push(me(state).money - before);
    }
    const base = jobs.find((j) => j.id === "atendente")!.wage;
    const raised = Math.floor((base * 125) / 100);
    // A promoção chega com o 6º turno (xp ≥ 6) e vale a partir do 7º.
    expect(pays).toEqual([base, base, base, base, base, base, raised, raised].map((wage) => wage * 6));
    expect(me(state).job).toEqual({ jobId: "atendente", xp: 8, promoted: true });
    expect(wageOf({ jobId: "atendente", xp: 6, promoted: true })).toBe(raised);
    expect(shiftPay({ jobId: "atendente", xp: 0, promoted: false }, 6)).toBe(base * 6);
  });
});

describe("objetivos e pontuação", () => {
  it("os três primeiros jogadores recebem tipos distintos, o 4º repete um deles (4 participantes) e a checagem só acontece na semana 12", () => {
    const state = fresh(9);
    const ids = state.players.map((p) => p.objective.id);
    expect(ids.slice(0, 3).sort()).toEqual(["bonvivant", "sage", "saver"]);
    expect(ids.slice(0, 3)).toContain(ids[3]);
    expect(state.players.every((p) => p.objective.done === false)).toBe(true);
  });

  it("só o dono vê o próprio objetivo, e só a partir da semana 4; nunca o dos outros", () => {
    for (const week of [1, 2, 3, 4, 8, 12]) {
      let state: GameState = { ...fresh(9), week };
      state = { ...state, players: state.players.map((p) => ({ ...p, objective: { ...p.objective, revealed: week >= 4 } })) };
      for (const viewer of [0, 1, 2, 3]) {
        const view = viewFor(state, viewer);
        expect(view.objective).toEqual(week >= balance.objectives.revealWeek ? { id: state.players[viewer].objective.id } : null);
        const json = JSON.stringify(view);
        for (const other of state.players.filter((_, i) => i !== viewer)) {
          if (other.objective.id !== state.players[viewer].objective.id) expect(json).not.toContain(other.objective.id);
        }
        expect(JSON.stringify(view.players)).not.toContain("objective");
        expect(JSON.stringify(view.player)).not.toContain("objective");
      }
    }
  });

  it("viewFor não vaza o evento pendente alheio nem permite agir fora do turno", () => {
    const state = fresh(9);
    const withEvent = patch(patch(state, { pendingEvent: "convite_festa" }, 0), { pendingEvent: "bonus_surpresa" }, 1);
    expect(viewFor(withEvent, 0)).toMatchObject({ pendingEvent: "convite_festa", canAct: false });
    expect(viewFor(withEvent, 1).pendingEvent).toBe("bonus_surpresa");
    expect(viewFor(state, 0).canAct).toBe(true);
    expect(viewFor(state, 1).canAct).toBe(false);
  });

  it("converte dinheiro com o teto e arredonda os pesos por categoria", () => {
    const player: PlayerState = { ...me(fresh(1)), money: 3100, health: 80, education: 50, happiness: 90, stress: 0 };
    const { weights, moneyDivisor } = balance.score;
    const breakdown = {
      money: weights.money, health: Math.floor(80 * weights.health / 100),
      education: Math.floor(50 * weights.education / 100), happiness: Math.floor(90 * weights.happiness / 100),
      objective: 0, stressPenalty: 0,
    };
    expect(scoreOf(player)).toEqual({ score: Object.values(breakdown).reduce((a, b) => a + b), breakdown });
    expect(scoreOf({ ...player, money: -50 }).breakdown.money).toBe(0);
    expect(scoreOf({ ...player, money: 3 * moneyDivisor - 1 }).breakdown.money).toBe(Math.floor(2 * weights.money / 100));
    expect(scoreOf({ ...player, objective: { ...player.objective, done: true } }).breakdown.objective).toBe(20);
  });

  it.each([[0, 0], [10, 0], [11, 0], [30, 10], [31, 10], [60, 25], [100, 45]])("desconta os pontos inteiros de estresse (%i → %i)", (stress, stressPenalty) => {
    const player = me(fresh(1));
    const withObjective = { ...player, objective: { ...player.objective, done: true } };
    const baseline = scoreOf({ ...withObjective, stress: 0 });
    expect(scoreOf({ ...withObjective, stress })).toEqual({
      score: baseline.score - stressPenalty,
      breakdown: { ...baseline.breakdown, objective: 20, stressPenalty },
    });
  });

  it("a penalidade muda a colocação quando reduz o total", () => {
    const player = me(fresh(1));
    const result = rankPlayers([{ ...player, stress: 60 }, { ...player, stress: 10 }]);
    expect(result.winner).toBe(1);
    expect(result.ranking.map(({ score, breakdown }) => [score, breakdown.stressPenalty])).toEqual([
      [scoreOf({ ...player, stress: 0 }).score, 0],
      [scoreOf({ ...player, stress: 0 }).score - 25, 25],
    ]);
  });

  it("desempate: pontuação, objetivo cumprido, dinheiro, saúde, menor índice", () => {
    const p = me(fresh(1));
    const make = (fields: Partial<PlayerState>): PlayerState => ({ ...p, ...fields });
    const tied = (a: Partial<PlayerState>, b: Partial<PlayerState>) => rankPlayers([make(a), make(b), make({ health: 0, happiness: 0, education: 0, money: 0 })]).ranking.map((r) => r.player);
    // 1) pontuação
    expect(tied({ money: 0, health: 50, education: 50, happiness: 50 }, { money: 0, health: 60, education: 50, happiness: 50 })).toEqual([1, 0, 2]);
    const exact = (weight: number, tries: number) => Array.from({ length: 101 }, (_, v) => v)
      .find((v) => Math.floor(v * weight / 100) === tries)!;
    // 2) objetivo cumprido em empate de pontos.
    const { weights } = balance.score;
    const withoutObjective = { money: 0, health: exact(weights.health, 20), education: 0, happiness: 0 };
    const withObjective = { ...withoutObjective, health: 0, objective: { ...p.objective, done: true } };
    expect(tied(withoutObjective, withObjective)).toEqual([1, 0, 2]);
    // 3) mais dinheiro bruto (os dois valores valem zero pontos).
    expect(tied({ money: 0, health: 10 }, { money: 1, health: 10 }).slice(0, 2)).toEqual([1, 0]);
    // 4) mais saúde em empate de pontos.
    expect(tied({ money: 0, health: 0, education: exact(weights.education, 11) }, { money: 0, health: exact(weights.health, 11), education: 0 }).slice(0, 2)).toEqual([1, 0]);
    // 5) menor índice
    expect(tied({ money: 0, health: 10 }, { money: 0, health: 10 }).slice(0, 2)).toEqual([0, 1]);
    expect(rankPlayers([make({}), make({})]).ranking.map((r) => r.rank)).toEqual([1, 2]);
  });

  it("limiares e textos dos objetivos vêm de balance.json", () => {
    expect(Object.keys(objectiveDefs)).toEqual(["sage", "bonvivant", "saver"]);
    expect(balance.objectives.revealWeek).toBe(4);
    expect(balance.objectives.checkWeek).toBe(12);
  });
});
