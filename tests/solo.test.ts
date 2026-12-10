import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import eventsData from "../content/events.json";
import jobsData from "../content/jobs.json";
import { applyChange, eventDefs, isOncePerGame, jobs, nextEventHistory, legalActions, objectiveDefs, rankPlayers, shiftHours, shiftPay, step, viewFor, wageOf } from "../rules";
import type { GameState, PlayerState } from "../rules";
import { at, fresh, me, patch } from "./helpers";
import { drawEvent, recentEventLimit } from "../rules/events";
import { beginWeek } from "../rules/week";

const doIt = (state: GameState, placeId: string, actionId: string, jobId?: string) =>
  step(state, { type: "DoAction", placeId, actionId, ...(jobId ? { params: { jobId } } : {}) });

describe("eventos pessoais (content/events.json, provisórios)", () => {
  it("tem 29 eventos únicos, pesos fixos positivos somando 100 nas cartas sem janela (o assalto pesa pela mão) e uma opção sem custo em dinheiro", () => {
    const ids = eventsData.events.map((e) => e.id);
    expect(new Set(ids).size).toBe(29);
    expect(ids).toEqual(expect.arrayContaining(["vizinho_barulhento", "convite_festa", "bonus_surpresa"]));
    expect(eventDefs.filter((event) => !event.weeks).reduce((total, event) => total + (event.weight ?? 0), 0)).toBe(100);
    expect(eventDefs.every((e) => ((e.weight ?? 0) > 0 || (e.cashWeights?.length ?? 0) > 0) && e.options.some((option) => (option.money ?? 0) >= 0))).toBe(true);
  });

  it("sorteia deterministicamente entre eventos elegíveis e guarda as quatro mais recentes (mais as cartas com janela) por jogador", () => {
    let state = fresh(7);
    for (let week = 1; week <= 12; week++) {
      const first = beginWeek(state, week).state;
      expect(first).toEqual(beginWeek(state, week).state);
      for (const [index, player] of first.players.entries()) {
        const previous = state.players[index].recentEvents;
        expect(previous).not.toContain(player.pendingEvent);
        expect(player.recentEvents).toEqual(nextEventHistory(previous, player.pendingEvent!));
        expect(player.recentEvents.filter((id) => !isOncePerGame(id)).length).toBeLessThanOrEqual(recentEventLimit);
      }
      state = first;
    }
    expect(viewFor(state, 0).player).not.toHaveProperty("recentEvents");
    const blocked = eventDefs.slice(0, 4).map(({ id }) => id);
    expect(blocked).not.toContain(drawEvent(1, blocked, balance.start.cash, 1).id);
  });

  it("aplica cada opção com clamp e horas/dinheiro/lazer", () => {
    const base = patch(fresh(1), { pendingEvent: "vizinho_barulhento" });
    const choose = (state: GameState, eventId: string, optionIndex: number) => step(state, { type: "ChooseEvent", eventId, optionIndex });
    // −2 h no conteúdo, −1 h com a escala das horas de evento (balance.eventHours)
    expect(me(choose(base, "vizinho_barulhento", 0).state)).toMatchObject({ hours: balance.hoursPerWeek - 1, stress: 23, pendingEvent: null });
    expect(me(choose(base, "vizinho_barulhento", 1).state)).toMatchObject({ health: 66, hours: balance.hoursPerWeek, stress: 24 });
    expect(me(choose(base, "vizinho_barulhento", 2).state)).toMatchObject({ cash: 110, health: 70 });
    const party = patch(fresh(1), { pendingEvent: "convite_festa" });
    expect(me(choose(party, "convite_festa", 0).state)).toMatchObject({ hours: balance.hoursPerWeek - 2, cash: 105, happiness: 66, stress: 16, leisureThisWeek: 1 });
    expect(me(choose(party, "convite_festa", 1).state)).toMatchObject({ stress: 22, hours: balance.hoursPerWeek });
    const bonus = patch(fresh(1), { pendingEvent: "bonus_surpresa" });
    expect(me(choose(bonus, "bonus_surpresa", 0).state)).toMatchObject({ cash: 160 });
    expect(me(choose(bonus, "bonus_surpresa", 1).state)).toMatchObject({ happiness: 64, leisureThisWeek: 1, cash: 140 });
    expect(me(choose(patch(bonus, { happiness: 98 }), "bonus_surpresa", 1).state).happiness).toBe(100);
  });

  it("recusa opção inexistente, evento errado e opção sem dinheiro (sem mudar o estado); sempre sobra uma opção", () => {
    const poor = patch(fresh(1), { pendingEvent: "convite_festa", cash: 14 });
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
      const broke = patch(fresh(1), { pendingEvent: event.id, cash: 0, hours: 30 });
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

  it("sem limite de lazer (o decrescente o substitui): a quinta ação de lazer da semana ainda dá Felicidade", () => {
    expect(balance.gains.leisureLimit).toBeNull();
    const base = patch(fresh(1), { leisureThisWeek: 4, happiness: 60, stress: 20 });
    const fifth = doIt(at(base, "parque"), "parque", "walk_park").state;
    expect(me(fifth)).toMatchObject({ happiness: 62, stress: 16, health: 71 });
  });

  it("eventos também passam pela faixa alta", () => {
    const base = patch(fresh(1), { pendingEvent: "bonus_surpresa", happiness: 70 });
    const action = { type: "ChooseEvent", eventId: "bonus_surpresa", optionIndex: 1 } as const;
    expect(me(step(base, action).state)).toMatchObject({ happiness: 72, cash: 140 });
    expect(me(step(patch(base, { leisureThisWeek: 9 }), action).state)).toMatchObject({ happiness: 72, cash: 140 });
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
    expect(me(hired.state)).toMatchObject({ job: { jobId: "atendente", xp: 0, promoted: false }, hours: balance.hoursPerWeek - 1 });
    expect(doIt(hired.state, "agencia", "apply_job", "atendente").events[0]).toMatchObject({ reason: "already_employed" });
    expect(me(doIt(patch(hired.state, { education: 20 }), "agencia", "apply_job", "instrutor").state).job?.jobId).toBe("instrutor");
  });

  it("turno só no emprego certo: paga wage × horas, dá XP e promove uma vez em 6 turnos (×125/100, divisão inteira)", () => {
    const worker = at(patch(fresh(1), { job: { jobId: "atendente", xp: 0, promoted: false } }), "fastfood");
    expect(doIt(at(fresh(1), "fastfood"), "fastfood", "work_shift").events[0]).toMatchObject({ reason: "no_job" });
    expect(doIt(at(patch(fresh(1), { job: { jobId: "repositor", xp: 0, promoted: false } }), "fastfood"), "fastfood", "work_shift").events[0]).toMatchObject({ reason: "no_job" });
    let state = worker;
    const pays: number[] = [];
    for (let i = 0; i < 8; i++) {
      const before = me(state).cash;
      state = patch(state, { hours: balance.hoursPerWeek, repeat: null });
      state = doIt(state, "fastfood", "work_shift").state;
      pays.push(me(state).cash - before);
    }
    const base = jobs.find((j) => j.id === "atendente")!.wage;
    const raised = Math.floor((base * 125) / 100);
    // A promoção chega com o 6º turno (xp ≥ 6) e vale a partir do 7º.
    expect(pays).toEqual([base, base, base, base, base, base, raised, raised].map((wage) => wage * shiftHours));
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

  it("desempate: pontuação, objetivo cumprido, dinheiro, saúde, menor índice", () => {
    const p = me(fresh(1));
    const make = (fields: Partial<PlayerState>): PlayerState => ({ ...p, ...fields });
    const tied = (a: Partial<PlayerState>, b: Partial<PlayerState>) => rankPlayers([make(a), make(b), make({ health: 0, happiness: 0, education: 0, cash: 0 })]).ranking.map((r) => r.player);
    // 1) pontuação
    expect(tied({ cash: 0, health: 50, education: 50, happiness: 50 }, { cash: 0, health: 60, education: 50, happiness: 50 })).toEqual([1, 0, 2]);
    // 2) objetivo cumprido em empate de pontos (Saúde 25 = 20 pontos, o mesmo do objetivo).
    const withoutObjective = { cash: 0, health: 25, education: 0, happiness: 0 };
    const withObjective = { ...withoutObjective, health: 0, objective: { ...p.objective, done: true } };
    expect(tied(withoutObjective, withObjective)).toEqual([1, 0, 2]);
    // 3) mais dinheiro bruto (os dois valores valem zero pontos).
    expect(tied({ cash: 0, health: 10 }, { cash: 1, health: 10 }).slice(0, 2)).toEqual([1, 0]);
    // 4) mais saúde em empate de pontos (Educação 10 e Saúde 10 valem 8 cada).
    expect(tied({ cash: 0, health: 0, education: 10 }, { cash: 0, health: 10, education: 0 }).slice(0, 2)).toEqual([1, 0]);
    // 5) menor índice
    expect(tied({ cash: 0, health: 10 }, { cash: 0, health: 10 }).slice(0, 2)).toEqual([0, 1]);
    expect(rankPlayers([make({}), make({})]).ranking.map((r) => r.rank)).toEqual([1, 2]);
  });

  it("limiares e textos dos objetivos vêm de balance.json", () => {
    expect(Object.keys(objectiveDefs)).toEqual(["sage", "bonvivant", "saver"]);
    expect(balance.objectives.revealWeek).toBe(4);
    expect(balance.objectives.checkWeek).toBe(12);
  });
});
