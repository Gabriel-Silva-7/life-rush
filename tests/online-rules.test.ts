import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import online from "../content/online.json";
import {
  autoProfile, insurancePreview, logTurns, newGame, offers, openingTurnLog, places, prankCounter, prankDefs, prankPreview, publicStep, publicTurn, rankPlayers,
  runBots, stepBot, turnPreview, viewFor, viewInsurancePreview, viewPrankPreview, viewPreview,
} from "../rules";
import type { GameState, TurnRecord, TurnStep } from "../rules";
import { hudScoreFromView } from "../viewkit/scoreHud";
import { at, fresh } from "./helpers";

// Online ao vivo: máscara passo a passo, lugar humano no automático e
// prévias a partir da projeção. Nenhuma regra nova: estes testes conferem que o que já existia sai igual.

const seats = balance.solo.players as unknown as Parameters<typeof newGame>[1];
const humans = (count: number) => seats!.map((seat, index) => (index < count ? { name: `Gente ${index + 1}`, kind: "human" as const, profile: null } : seat));

describe("publicStep: a máscara de publicTurn, passo a passo", () => {
  const turnsOf = (seed: number): TurnRecord[] => {
    let state = newGame(seed, humans(2));
    let log = openingTurnLog(state);
    const finished: TurnRecord[] = [];
    for (let n = 0; n < 20_000 && state.phase === "playing"; n++) {
      const before = state;
      const result = state.players[state.turn].kind === "bot" ? stepBot(state) : stepBot(state, autoProfile);
      state = result.state;
      const logged = logTurns(log, result.events, before);
      log = logged.log;
      finished.push(...logged.finished);
    }
    return finished;
  };

  it("publicTurn de toda vez gravada é a lista de publicStep dos passos (sem os nulos), marcada como pública", () => {
    for (const seed of [3, 8]) {
      const turns = turnsOf(seed);
      expect(turns.some((turn) => turn.kind === "human" && turn.steps.some((step) => step.kind === "event"))).toBe(true);
      for (const turn of turns) {
        const masked = publicTurn(turn);
        const steps = turn.steps.map((step) => publicStep(step, turn.kind)).filter((step): step is TurnStep => step !== null);
        expect(masked.steps).toEqual(steps);
        expect(masked.masked).toBe(turn.kind === "human");
        if (turn.kind === "bot") expect(masked).toBe(turn);
      }
    }
  });

  it("humano: some o dinheiro, a geladeira, as refeições e o evento pessoal; bot: o passo igual", () => {
    const travel: TurnStep = { kind: "travel", from: "home", to: "terminal", mode: "bus", sameBuilding: false, hours: 2, fare: 5 };
    expect(publicStep(travel, "human")).toEqual({ ...travel, fare: null });
    expect(publicStep(travel, "bot")).toBe(travel);
    const event: TurnStep = { kind: "event", event: { type: "EventChosen", player: 0, eventId: "x", optionIndex: 0 } as never };
    expect(publicStep(event, "human")).toBeNull();
    expect(publicStep(event, "bot")).toBe(event);
    const open: TurnStep = { kind: "open", placeId: "home" };
    expect(publicStep(open, "human")).toBe(open);
    const bank: TurnStep = { kind: "bank", event: { type: "BankDone", player: 0, op: "deposit", amount: 50, cash: 10, bank: 50, debt: 0 } as never };
    expect(publicStep(bank, "human")).toEqual({ kind: "bank", event: { type: "BankDone", player: 0, op: "deposit", amount: 0, cash: 0, bank: 0, debt: 0 } });
  });
});

describe("runBots com lugares no automático", () => {
  it("o perfil do automático vem do conteúdo e é um perfil de bot que existe", () => {
    expect(autoProfile).toBe(online.autoProfile);
    expect(Object.keys(balance.bots.profiles)).toContain(autoProfile);
  });

  it("sem lugares marcados é exatamente o runBots de antes: para na vez de um humano", () => {
    const state = newGame(4, humans(2));
    expect(runBots(state)).toEqual(runBots(state, []));
    expect(runBots(state).state.players[runBots(state).state.turn].kind).toBe("human");
  });

  it("um humano marcado joga sozinho: escolhe o papel, responde o evento e encerra as vezes; o outro humano para a fila", () => {
    const state = newGame(4, humans(2));
    const first = state.turn;
    const other = first === 0 ? 1 : 0;
    const result = runBots(state, [first]);
    expect(result.state.players[first].role.id).not.toBeNull();
    expect(result.state.players[first].role.offer).toContain(result.state.players[first].role.id);
    expect(result.events.some((event) => event.type === "TurnEnded" && event.player === first)).toBe(true);
    expect(result.state.turn).toBe(other);
    expect(result.state.phase).toBe("playing");
    // determinístico
    expect(runBots(state, [first])).toEqual(result);
  });

  it("todos os humanos marcados: a partida vai até o fim, igual com o perfil padrão ou explícito", () => {
    for (const seed of [1, 9]) {
      const state = newGame(seed, humans(2));
      const end = runBots(state, [0, 1]);
      expect(end.state.phase).toBe("ended");
      expect(runBots(state, [0, 1], "bot_zen")).toEqual(end);
      expect(end.state.players.every((player) => player.role.id !== null)).toBe(true);
    }
  });

  it("o perfil pedido decide: outro perfil, outra partida", () => {
    const state = newGame(2, humans(2));
    expect(runBots(state, [0, 1], "bot_grana").state).not.toEqual(runBots(state, [0, 1], "bot_zen").state);
  });
});

describe("prévias a partir da GameView: iguais às do GameState", () => {
  /** Estados variados de partidas reais (semana, dinheiro, pegadinhas já mandadas, empregos), com quem joga no balcão. */
  function counterStates(): GameState[] {
    const out: GameState[] = [];
    for (const seed of [5, 6, 7]) {
      let state = newGame(seed, humans(2));
      for (let n = 0; n < 20_000 && state.phase === "playing"; n++) {
        if (n % 37 === 0) {
          out.push(at(state, prankCounter.placeId));
          out.push(at(state, prankCounter.placeId, { cash: 0 }));
          out.push(at(state, "home"));
        }
        state = state.players[state.turn].kind === "bot" ? stepBot(state).state : stepBot(state, autoProfile).state;
      }
    }
    return out;
  }
  const states = counterStates();
  const placeIds: (string | undefined)[] = [undefined, "lugar_que_nao_existe", ...places.map((place) => place.id)];

  it("pegadinha: horas, preço, Estresse e recusa saem iguais para cada alvo, efeito e lugar", () => {
    expect(states.length).toBeGreaterThan(30);
    let compared = 0;
    for (const state of states) {
      const view = viewFor(state, state.turn);
      for (let target = 0; target < state.players.length; target++) {
        if (target === state.turn) continue;
        for (const def of [...prankDefs, { id: "nao_existe", kind: "stress" }]) {
          for (const placeId of def.kind === "closePlace" ? placeIds : [undefined]) {
            expect(viewPrankPreview(view, target, def.id, placeId), `${def.id} → ${target} em ${String(placeId)}`).toEqual(prankPreview(state, state.turn, target, def.id, placeId));
            compared++;
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(1000);
  });

  it("pegadinha: alvo fora da partida é recusado como na regra; sem Banca (fora da vez) não há prévia", () => {
    const state = at({ ...fresh(), week: 4 }, prankCounter.placeId, { cash: 400 });
    const view = viewFor(state, state.turn);
    expect(viewPrankPreview(view, 9, "trote")).toEqual(prankPreview(state, state.turn, 9, "trote"));
    expect(viewPrankPreview(view, state.turn, "trote")?.blocker).toBe("bad_target");
    expect(viewPrankPreview(viewFor(state, (state.turn + 1) % 4), 0, "trote")).toBeNull();
  });

  it("seguro: igual à regra; sem Banca não há prévia", () => {
    for (const state of states) expect(viewInsurancePreview(viewFor(state, state.turn))).toEqual(insurancePreview(state, state.turn));
    const state = fresh();
    expect(viewInsurancePreview(viewFor(state, (state.turn + 1) % 4))).toBeNull();
  });

  it("ação do catálogo: igual a turnPreview com a semana", () => {
    for (const state of states.filter((_, index) => index % 4 === 0)) {
      const view = viewFor(state, state.turn);
      for (const offer of offers) {
        const jobId = offer.kind === "work" || offer.kind === "apply" ? offer.job ?? undefined : undefined;
        expect(viewPreview(view, offer.placeId, offer.actionId, jobId)).toEqual(turnPreview(state, offer.placeId, offer.actionId, jobId, { week: state.week }));
      }
    }
    expect(viewPreview(viewFor(fresh(), 0), "home", "nao_existe")).toBeNull();
  });

  it("HUD de pontos: a posição pela projeção é a de rankPlayers sobre o estado, no meio e no fim da partida", () => {
    const checked: GameState[] = [...states];
    for (const seed of [1, 2]) checked.push(runBots(newGame(seed, humans(2)), [0, 1]).state);
    expect(checked.some((state) => state.phase === "ended")).toBe(true);
    for (const state of checked) {
      const { ranking } = rankPlayers(state.players);
      for (let index = 0; index < state.players.length; index++) {
        const hud = hudScoreFromView(viewFor(state, index));
        expect(hud.standing.rank).toBe(ranking.findIndex((row) => row.player === index) + 1);
        expect(hud.total).toBe(ranking.find((row) => row.player === index)!.score);
      }
    }
  });
});
