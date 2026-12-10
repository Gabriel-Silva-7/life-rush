// Propriedade: em estados de partidas reais (bots jogando com sementes fixas), todo número que a interface mostra antes de
// agir é o que `step` aplica. Vale para cada ação de lugar disponível (horas, dinheiro, geladeira, Saúde, Educação,
// Felicidade, Estresse e a promoção com o pagamento novo do turno) e para cada opção de evento pessoal. Compara com
// `stepRaw`: o encerramento automático da semana (semana cheia) vem depois e tem teste próprio.
import { describe, expect, it } from "vitest";
import { autoProfile, eventDefs, findOffer, legalActions, newGame, optionBlocker, optionPreview, previewOption, shiftPay, stepBot, stepRaw, turnPreview, viewFor, viewPreview } from "../rules";
import type { Action, ActionPreview, GameState } from "../rules";
import { optionLabels, optionOdds } from "../viewkit/describe";
import { withChosenRoles } from "./helpers";

type DoAction = Extract<Action, { type: "DoAction" }>;

const doActions = (state: GameState): DoAction[] => legalActions(state).filter((action): action is DoAction => action.type === "DoAction");

function predicted(preview: ActionPreview) {
  const delta = (attribute: string) => preview.attributes.find((change) => change.attribute === attribute)?.delta.min ?? 0;
  expect(preview.money.min).toBe(preview.money.max);
  return {
    hours: preview.totalHours,
    money: preview.money.min,
    health: delta("health"),
    education: delta("education"),
    happiness: delta("happiness"),
    stress: delta("stress"),
    fridge: preview.fridge,
    promoted: preview.promotes,
    nextShiftPay: preview.promotion?.after ?? null,
  };
}

function actual(state: GameState, action: DoAction) {
  const before = state.players[state.turn];
  const done = stepRaw(state, action);
  const event = done.events[0];
  expect(event.type).toBe("ActionDone");
  const after = done.state.players[state.turn];
  const promoted = event.type === "ActionDone" && event.promoted === true;
  return {
    hours: before.hours - after.hours,
    money: after.cash - before.cash,
    health: after.health - before.health,
    education: after.education - before.education,
    happiness: after.happiness - before.happiness,
    stress: after.stress - before.stress,
    fridge: after.fridge - before.fridge,
    promoted,
    // O que o próximo turno paga de fato, com o emprego já promovido.
    nextShiftPay: promoted && after.job ? shiftPay(after.job, findOffer(action.placeId, action.actionId)!.hours) : null,
  };
}

/** Estados de partidas jogadas por bots: um a cada `every` passos, até `limit` estados. */
function sampledStates(seed: number, every: number, limit: number): GameState[] {
  let state = withChosenRoles(newGame(seed));
  const out: GameState[] = [];
  for (let n = 0; n < 4000 && state.phase === "playing" && out.length < limit; n++) {
    if (n % every === 0 && doActions(state).length > 0) out.push(state);
    state = stepBot(state, state.players[state.turn].profile ?? autoProfile).state;
  }
  return out;
}

const withFields = (state: GameState, fields: Partial<GameState["players"][number]>): GameState => ({
  ...state,
  players: state.players.map((player, index) => (index === state.turn ? { ...player, ...fields } : player)),
});

const seeds = [1, 2, 3, 7, 11, 42, 101, 2026];

describe("propriedade: prévia da ação = resultado do `step`", () => {
  it.each(seeds)("semente %i: toda ação disponível em estados sorteados", (seed) => {
    const states = sampledStates(seed, 7, 60);
    expect(states.length).toBeGreaterThan(20);
    let checked = 0;
    for (const state of states) {
      for (const action of doActions(state)) {
        const jobId = action.params?.jobId;
        const preview = turnPreview(state, action.placeId, action.actionId, jobId);
        expect(preview).not.toBeNull();
        expect(preview!.blocker).toBeNull();
        const where = `${seed} semana ${state.week} jogador ${state.turn} ${action.placeId}/${action.actionId}`;
        expect(actual(state, action), where).toEqual(predicted(preview!));
        // A projeção (interface e online) dá a mesma prévia.
        expect(viewPreview(viewFor(state, state.turn), action.placeId, action.actionId, jobId), where).toEqual(preview);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(50);
  });

  it("estados extremos: faixa alta, limites, lazer da semana cheio, promoção na vez e manchetes", () => {
    const base = sampledStates(5, 11, 30);
    let checked = 0;
    let promotions = 0;
    for (const original of base) {
      for (const fields of [
        { happiness: 70, education: 70, health: 70, stress: 0 },
        { happiness: 99, education: 100, health: 95, stress: 100 },
        { happiness: 69, education: 69, health: 69, stress: 3 },
        { leisureThisWeek: 4 },
        { job: { jobId: "produtor", xp: 5, promoted: false }, education: 60, placeId: "centro_cultural" },
        { job: { jobId: "instrutor", xp: 5, promoted: false }, education: 60, placeId: "academia" },
      ]) {
        for (const news of [null, "festival_bairro", "semana_leitura", "portas_abertas"] as const) {
          const state = { ...withFields(original, fields), news };
          for (const action of doActions(state)) {
            const preview = turnPreview(state, action.placeId, action.actionId, action.params?.jobId)!;
            expect(actual(state, action), `${action.placeId}/${action.actionId} ${JSON.stringify(fields)} ${news}`).toEqual(predicted(preview));
            if (preview.promotes) promotions++;
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
    expect(promotions).toBeGreaterThan(0);
  });

  it("promoção do Instrutor ($12/h, turno de 4 h): a prévia diz $48 → $60 por turno, e é isso que o turno seguinte paga", () => {
    const [state] = sampledStates(5, 11, 1);
    const ready = withFields(state, { job: { jobId: "instrutor", xp: 5, promoted: false }, education: 60, placeId: "academia", hours: 30, pendingEvent: null });
    const preview = turnPreview(ready, "academia", "work_shift")!;
    expect(preview.promotion).toEqual({ before: 48, after: 60 });
    const first = stepRaw(ready, { type: "DoAction", placeId: "academia", actionId: "work_shift" });
    const second = stepRaw(first.state, { type: "DoAction", placeId: "academia", actionId: "work_shift" });
    expect(second.state.players[ready.turn].cash - first.state.players[ready.turn].cash).toBe(60);
  });
});

describe("propriedade: rótulos da opção de evento = resultado do `step`", () => {
  it.each(seeds)("semente %i: toda opção de todo evento em estados sorteados", (seed) => {
    const states = sampledStates(seed, 13, 25);
    let checked = 0;
    for (const original of states) {
      for (const fields of [{}, { happiness: 80, education: 75, health: 90 }, { leisureThisWeek: 4 }, { cash: 500 }]) {
        for (const def of eventDefs) {
          const state = withFields(original, { ...fields, pendingEvent: def.id });
          const player = state.players[state.turn];
          def.options.forEach((option, optionIndex) => {
            if (optionBlocker(player, option)) return;
            const done = stepRaw(state, { type: "ChooseEvent", eventId: def.id, optionIndex });
            const event = done.events[0];
            expect(event.type, `${def.id}#${optionIndex}`).toBe("EventChosen");
            const after = done.state.players[state.turn];
            // Opção com sorteio: a prévia certa é a do desfecho que saiu; as duas faixas aparecem em `optionOdds`.
            const lucky = event.type === "EventChosen" ? event.lucky : undefined;
            const preview = option.risk ? previewOption(player, option).outcomes.find((entry) => entry.lucky === lucky)! : optionPreview(player, option);
            const previewHours = optionPreview(player, option).hours;
            const real = {
              hours: player.hours - after.hours,
              money: after.cash - player.cash,
              health: after.health - player.health,
              education: after.education - player.education,
              happiness: after.happiness - player.happiness,
              stress: after.stress - player.stress,
            };
            const { deltas } = preview;
            expect({ hours: previewHours, money: deltas.money, health: deltas.health, education: deltas.education, happiness: deltas.happiness, stress: deltas.stress }, `${def.id}#${optionIndex}`).toEqual(real);
            // O texto mostra os mesmos números (com sinal) para cada atributo que muda.
            const shown = viewFor(state, state.turn).player;
            const labels = (option.risk ? [optionOdds(option, shown)[lucky ? 0 : 1]] : optionLabels(option, shown)).join(" | ");
            for (const [key, name] of [["health", "Saúde"], ["education", "Educação"], ["happiness", "Felicidade"], ["stress", "Estresse"]] as const) {
              const value = real[key];
              if (value !== 0) expect(labels, `${def.id}#${optionIndex}`).toContain(`${value > 0 ? "+" : "−"}${Math.abs(value)} ${name}`);
            }
            if (real.money !== 0) expect(labels).toContain(`${real.money > 0 ? "+" : "−"}$${Math.abs(real.money)}`);
            checked++;
          });
        }
      }
    }
    expect(checked).toBeGreaterThan(200);
  });
});
