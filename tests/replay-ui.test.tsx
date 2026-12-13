// @vitest-environment jsdom

import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UserEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { act as actSession, logTurns, newGame, objectiveDefs, objectiveIds, openingTurnLog, publicTurn, seatsOfKinds, setupSession, soloSeats, startSession } from "../rules";
import type { GameState, TurnRecord } from "../rules";
import type { StageProps } from "../viewkit";
import { replayTiming, stageViewAt, stepDurations, turnLines } from "../viewkit/replay";
import type { ReplayTiming } from "../viewkit/replay";
import { FeedbackProvider } from "../views/feedback/FeedbackLayer";
import type { FeedbackApi, FeedbackRequest } from "../views/feedback/FeedbackLayer";
import { BOT_TURN_MS, BotTurns, botMoment } from "../views/replay/BotTurns";
import { walkProgress } from "../viewkit/walk";
import { Replay } from "../views/replay/Replay";
import TownView from "../views/town/TownView";
import { acceptPass, chooseFirstEvent, endWeek, passWeekEffects } from "./ui";
import { withChosenRoles } from "./helpers";

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 60_000 });

/** Vez de um bot de verdade: o humano da partida solo encerra a semana 1 e os bots jogam. */
function botTurn(seed = 7): TurnRecord {
  const opened = startSession(setupSession(soloSeats(), seed)).session;
  const pending = opened.game!.players[0].pendingEvent;
  const started = pending ? actSession(opened, { type: "ChooseEvent", eventId: pending, optionIndex: 0 }).session : opened;
  const result = actSession(started, { type: "EndWeek" });
  const turn = logTurns(openingTurnLog(started.game!), result.events, started.game).finished.find((entry) => entry.kind === "bot" && entry.steps.some((step) => step.kind === "travel") && entry.steps.some((step) => step.kind === "result"));
  if (!turn) throw new Error("nenhum bot andou e agiu");
  return turn;
}

/** Mapa de mentira: mostra onde o boneco está e a viagem em curso (o mapa real é testado nas suas próprias suítes). */
function FakeStage({ state, walk }: StageProps) {
  return <div data-testid="stage" data-place={state.placeId} data-started-at={walk?.startedAt} data-paused-at={walk?.pausedAt} data-duration={walk?.durationMs} data-walk={walk ? `${walk.from}>${walk.to}:${walk.kind}:${walk.durationMs}` : ""} />;
}

/** Tempos fixos e curtos, sem o teto da vez, para medir 1x e 2x. */
const timing: ReplayTiming = { ...replayTiming, budgetMs: 1_000_000, minStepMs: 1, travelFactor: 1, steps: { open: 100, choose: 100, result: 100, bank: 100, event: 100, end: 100 } };

function renderReplay(turns: readonly TurnRecord[], options: { reduced?: boolean; fire?: (request: FeedbackRequest) => void; onDone?: () => void } = {}) {
  const fired: FeedbackRequest[] = [];
  const api: FeedbackApi = { fire: (request) => { fired.push(request); options.fire?.(request); return []; }, clear: () => undefined };
  const onDone = options.onDone ?? vi.fn();
  render(
    <FeedbackProvider api={api}>
      <Replay turns={turns} Stage={FakeStage} stageView={stageViewAt} reduced={options.reduced ?? false} kicker="Vez dos bots" onDone={onDone} timing={timing} />
    </FeedbackProvider>,
  );
  return { fired, onDone };
}

const stepOf = () => document.querySelector<HTMLElement>("[data-screen='replay']")?.dataset.step;
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe("replay da vez de um bot", () => {
  it("1x: o boneco anda com o mesmo tipo de viagem, o menu abre, a ação fica em destaque e dispara o retorno; termina no resumo", () => {
    vi.useFakeTimers();
    const turn = botTurn();
    const { fired } = renderReplay([turn]);
    const durations = stepDurations(turn, "cidade", timing);
    expect(screen.getByRole("heading", { name: new RegExp(`Vez de ${turn.name}`) })).toBeTruthy();
    let sawTravel = false;
    let sawChosen = false;
    turn.steps.forEach((step, index) => {
      expect(stepOf()).toBe(step.kind);
      if (step.kind === "travel") {
        sawTravel = true;
        const kind = step.sameBuilding ? "lift" : step.mode;
        expect(screen.getByTestId("stage").dataset.walk).toBe(`${step.from}>${step.to}:${kind}:${durations[index]}`);
      }
      if (step.kind === "choose") {
        const chosen = document.querySelector<HTMLElement>(".rp-card [data-chosen='true']");
        expect(chosen).toBeTruthy();
        sawChosen = true;
      }
      // Um passo antes do fim ainda é o mesmo passo; no fim, o próximo.
      advance(durations[index] - 1);
      expect(stepOf()).toBe(step.kind);
      advance(1);
    });
    expect(sawTravel && sawChosen).toBe(true);
    expect(stepOf()).toBe("summary");
    const summary = screen.getByRole("dialog", { name: "Resumo da vez" });
    expect(within(summary).getAllByRole("listitem").map((item) => item.textContent)).toEqual([...turnLines(turn)]);
    // O retorno (som e animação) do resultado: os eventos das regras, do jogador do bot.
    const results = turn.steps.filter((step) => step.kind === "result" || step.kind === "bank");
    expect(fired.map((request) => [request.player, request.events[0].type])).toEqual(results.map((step) => [turn.player, step.kind === "result" ? "ActionDone" : "BankDone"]));
    expect(fired.every((request) => request.origin instanceof Element)).toBe(true);
  });

  it("2x: cada passo dura a metade", () => {
    vi.useFakeTimers();
    const turn = botTurn();
    renderReplay([turn]);
    const durations = stepDurations(turn, "cidade", timing);
    act(() => screen.getByRole("button", { name: "2x" }).click());
    expect(screen.getByRole("button", { name: "2x" }).getAttribute("aria-pressed")).toBe("true");
    // A velocidade vale a partir do próximo passo.
    advance(durations[0]);
    expect(stepOf()).toBe(turn.steps[1].kind);
    const half = Math.round(durations[1] / 2);
    advance(half - 1);
    expect(stepOf()).toBe(turn.steps[1].kind);
    advance(1);
    expect(stepOf()).toBe(turn.steps[2].kind);
  });

  it("lembra a velocidade em um novo replay e ao abrir outra sessão", () => {
    vi.useFakeTimers();
    const turn = botTurn();
    renderReplay([turn]);
    act(() => screen.getByRole("button", { name: "2x" }).click());
    cleanup();
    renderReplay([{ ...turn, week: turn.week + 1 }]);
    expect(screen.getByRole("button", { name: "2x" }).getAttribute("aria-pressed")).toBe("true");
    const duration = Math.round(stepDurations(turn, "cidade", timing)[0] / 2);
    advance(duration - 1);
    expect(stepOf()).toBe(turn.steps[0].kind);
    advance(1);
    expect(stepOf()).toBe(turn.steps[1].kind);
  });

  it("Pular vai direto ao resumo da vez; Continuar fecha; com mais de uma vez, Próximo e Pular todos", () => {
    vi.useFakeTimers();
    const turn = botTurn();
    const other = { ...botTurn(8), player: 2, name: "Helena" };
    const { onDone } = renderReplay([turn, other]);
    act(() => screen.getByRole("button", { name: "Pular" }).click());
    expect(screen.getByRole("dialog", { name: "Resumo da vez" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pular" }).hasAttribute("disabled")).toBe(true);
    act(() => screen.getByRole("button", { name: "Próximo: Helena" }).click());
    expect(screen.getByRole("heading", { name: /Vez de Helena/ })).toBeTruthy();
    expect(stepOf()).toBe(other.steps[0].kind);
    act(() => screen.getByRole("button", { name: "Pular" }).click());
    act(() => screen.getByRole("button", { name: "Continuar" }).click());
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("movimento reduzido: sem mapa nem animação, só a lista do que cada um fez", () => {
    const turn = botTurn();
    const { fired, onDone } = renderReplay([turn], { reduced: true });
    expect(screen.queryByLabelText(/Mapa/)).toBeNull();
    expect(screen.queryByTestId("stage")).toBeNull();
    expect(screen.queryByRole("button", { name: "2x" })).toBeNull();
    const dialog = screen.getByRole("dialog", { name: `Vez de ${turn.name}` });
    expect(within(dialog).getAllByRole("listitem").map((item) => item.textContent)).toEqual([...turnLines(turn)]);
    expect(fired).toEqual([]);
    act(() => screen.getByRole("button", { name: "Continuar" }).click());
    expect(onDone).toHaveBeenCalled();
  });
});

/** Os nomes sorteados da partida solo direta com a semente 7 (o App sem configuração). */
const [, grana, zen, estudo] = startSession(setupSession(soloSeats(), 7)).session.game!.players.map((player) => player.name);

describe("a vez dos bots na partida", () => {
  it("solo: depois de encerrar a semana, a vez de cada bot passa na tela, pulável, antes do resumo da semana", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={7} animate={false} watchBots />);
    await chooseFirstEvent(user);
    vi.useFakeTimers();
    act(() => screen.getByRole("button", { name: "Encerrar semana" }).click());
    act(() => screen.getByRole("button", { name: "Encerrar mesmo assim" }).click());
    expect(screen.getByRole("heading", { name: `${grana} · Bot` })).toBeTruthy();
    expect(document.querySelector(".bot-turn-face img")).toBeTruthy();
    expect(within(document.querySelector<HTMLElement>(".bot-turn-band")!).getByRole("status").textContent).toContain(grana);
    expect(document.querySelector(".next-objective")).toBeNull();
    expect(document.querySelector("[data-wallet]")).toBeNull();
    const skip = screen.getByRole("button", { name: "Pular" });
    expect(document.activeElement).toBe(skip);
    act(() => skip.click());
    vi.useRealTimers();
    await passWeekEffects(user);
    expect(await screen.findByRole("dialog", { name: "Resumo da semana 1" })).toBeTruthy();
  });

  it("a faixa e o peão de cada bot usam o emprego dele", () => {
    vi.useFakeTimers();
    const turn = botTurn();
    const bots = [
      { turn, portraitId: "04", jobLevel: 1 },
      { turn: { ...turn, player: 3 }, portraitId: "06", jobLevel: 2 },
    ];
    const { container } = render(<BotTurns bots={bots} Stage={TownView} reduced onDone={vi.fn()} />);
    const faces = () => Array.from(container.querySelectorAll(".bot-turn-face img, .actor-pawn-face img"), (img) => img.getAttribute("src"));
    expect(faces()).toEqual(Array(2).fill(expect.stringMatching(/retrato-04--feliz-p\.webp$/)));
    advance(BOT_TURN_MS);
    expect(faces()).toEqual(Array(2).fill(expect.stringMatching(/retrato-06--feliz--social-p\.webp$/)));
  });

  it.each([false, true])("cada bot tem 2,5 s de tela e pode ser pulado (movimento reduzido: %s)", (reduced) => {
    vi.useFakeTimers();
    const turn = botTurn();
    const names = [grana, zen, estudo];
    const bots = names.map((name, index) => ({ turn: { ...turn, name, player: index + 1 }, portraitId: "01", jobLevel: 1 }));
    const done = vi.fn();
    render(<BotTurns bots={bots} Stage={FakeStage} reduced={reduced} onDone={done} />);
    const skip = screen.getByRole("button", { name: "Pular" });
    for (const name of names) {
      expect(screen.getByRole("heading", { name: `${name} · Bot` })).toBeTruthy();
      expect(screen.getByTestId("stage").dataset.walk === "").toBe(reduced);
      expect(screen.getByRole("button", { name: "Pular" })).toBe(skip);
      expect(skip.hasAttribute("disabled")).toBe(false);
      advance(BOT_TURN_MS - 1);
      expect(screen.getByRole("heading", { name: `${name} · Bot` })).toBeTruthy();
      expect(done).not.toHaveBeenCalled();
      advance(1);
    }
    expect(done).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])("pausa caminhada e troca de bot e retoma do mesmo ponto (movimento reduzido: %s)", (reduced) => {
    vi.useFakeTimers();
    const turn = botTurn();
    const bots = [grana, zen].map((name, index) => ({ turn: { ...turn, name, player: index + 1 }, portraitId: "01", jobLevel: 1 }));
    const done = vi.fn();
    render(<BotTurns bots={bots} Stage={FakeStage} reduced={reduced} onDone={done} />);
    advance(400);
    act(() => screen.getByRole("button", { name: "Pausar" }).click());
    advance(BOT_TURN_MS * 10);
    expect(screen.getByRole("heading", { name: `${grana} · Bot` })).toBeTruthy();
    const stage = screen.getByTestId("stage");
    if (reduced) {
      expect(stage.dataset.walk).toBe("");
    } else {
      const travel = botMoment(turn).travel!;
      const walk = {
        id: turn.player, from: travel.from, to: travel.to,
        startedAt: Number(stage.dataset.startedAt), pausedAt: Number(stage.dataset.pausedAt), durationMs: Number(stage.dataset.duration),
      };
      expect(walkProgress(walk, performance.now())).toBeCloseTo(400 / walk.durationMs);
    }
    const resume = screen.getByRole("button", { name: "Continuar" });
    resume.focus();
    act(() => resume.click());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Pausar" }));
    advance(BOT_TURN_MS - 401);
    expect(screen.getByTestId("stage").dataset.walk).toBe("");
    expect(screen.getByRole("heading", { name: `${grana} · Bot` })).toBeTruthy();
    advance(1);
    expect(screen.getByRole("heading", { name: `${zen} · Bot` })).toBeTruthy();
    expect(done).not.toHaveBeenCalled();
    advance(BOT_TURN_MS);
    expect(done).toHaveBeenCalledOnce();
  });

  it("Pular todos vale na semana seguinte e em outra sessão, e pode ser desfeito no placar", async () => {
    const user = userEvent.setup();
    const app = () => <App search="" seed={7} animate={false} watchBots />;
    const first = render(app());
    await chooseFirstEvent(user);
    await endWeek(user);
    await user.click(screen.getByRole("button", { name: /Pular todos/ }));
    await passWeekEffects(user);
    await user.click(within(screen.getByRole("dialog", { name: "Resumo da semana 1" })).getByRole("button", { name: "Continuar" }));
    await chooseFirstEvent(user);
    await endWeek(user);
    expect(document.querySelector('[data-screen="bot-turn"]')).toBeNull();
    expect(screen.getByRole("dialog", { name: "Resumo da semana 2" })).toBeTruthy();
    first.unmount();

    render(app());
    await chooseFirstEvent(user);
    await user.click(screen.getByRole("button", { name: "Placar" }));
    const skip = screen.getByRole<HTMLInputElement>("checkbox", { name: /Pular todos os replays/ });
    expect(skip.checked).toBe(true);
    await user.click(skip);
    expect(skip.checked).toBe(false);
    await user.click(screen.getByRole("button", { name: "Voltar ao mapa" }));
    await endWeek(user);
    expect(screen.getByRole("heading", { name: `${grana} · Bot` })).toBeTruthy();
  });

  it("mostra a caminhada real mesmo quando o bot agiu antes de sair", () => {
    const turn = botTurn();
    const action = turn.steps.find((step) => step.kind === "result")!;
    const travel = turn.steps.find((step) => step.kind === "travel");
    if (!travel) throw new Error("nenhum deslocamento na vez do bot");
    const moment = botMoment({ ...turn, steps: [action, travel] });
    expect(moment.travel).toEqual(travel);
    expect(moment.placeId).toBe(travel.to);
  });

  it("“Ver turno de X” no placar: revê a última vez de um bot e não gasta horas", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={7} animate={false} />);
    await chooseFirstEvent(user);
    await endWeek(user);
    await user.click(await screen.findByRole("button", { name: "Continuar" }));
    await chooseFirstEvent(user);
    const hours = document.querySelector(".week-clock")?.getAttribute("aria-label");
    await user.click(screen.getByRole("button", { name: "Placar" }));
    const board = screen.getByRole("dialog", { name: "Placar" });
    expect(within(board).getByRole("heading", { name: "Últimas jogadas" })).toBeTruthy();
    expect(within(board).queryByRole("button", { name: /Ver turno de Jogador 1/ })).toBeNull();
    await user.click(within(board).getByRole("button", { name: `Ver turno de ${zen}` }));
    expect(await screen.findByRole("heading", { name: new RegExp(`Vez de ${zen}`) })).toBeTruthy();
    expect(document.querySelector("[data-screen='replay']")?.getAttribute("data-player")).toBe("2");
    await user.click(screen.getByRole("button", { name: "Pular" }));
    await user.click(screen.getByRole("button", { name: "Continuar" }));
    await screen.findByRole("button", { name: "Placar" });
    expect(document.querySelector(".week-clock")?.getAttribute("aria-label")).toBe(hours);
  });
});

describe("hot-seat: nada de segredo de outro humano entre as vezes", () => {
  const seats = seatsOfKinds(["human", "bot", "human", "bot"]);
  const secrets = (state: GameState, player: number) => {
    const me = state.players[player];
    return [objectiveDefs[me.objective.id].label, objectiveDefs[me.objective.id].text, "Mão", "$"];
  };
  /** Jogador 1 começa empregado na lanchonete (trabalhar mexe na mão) e Jogador 3 na casa. */
  const opening = (): GameState => {
    const base = withChosenRoles(newGame(5, seats));
    return {
      ...base,
      weather: "normal",
      players: base.players.map((player, index) => ({
        ...player,
        pendingEvent: null,
        hours: 60,
        ...(index === 0 ? { placeId: "fastfood", job: { jobId: "atendente", xp: 0, promoted: false }, cash: 77 } : {}),
      })),
    };
  };

  async function workAndPass(user: UserEvent) {
    await user.click(await screen.findByRole("button", { name: /^Menu de / }, { timeout: 10_000 }));
    await user.click(document.querySelector<HTMLElement>('.pm-offer[data-action="work_shift"] .pm-do')!);
    await endWeek(user);
  }

  it("a tela de passagem tem o nome, o retrato e “Sou eu”; nada do jogador anterior nem do próximo", async () => {
    const user = userEvent.setup();
    const state = opening();
    render(<App search="" seed={5} animate={false} initialState={state} />);
    await workAndPass(user);
    const pass = await screen.findByRole("dialog", { name: "Passe o aparelho para Jogador 3" });
    expect(pass.querySelector(".hs-portrait")?.getAttribute("aria-hidden")).toBe("true");
    expect(within(pass).getByRole("button", { name: "Sou eu" })).toBeTruthy();
    const html = document.body.innerHTML;
    for (const text of [...secrets(state, 0), ...secrets(state, 2), "Placar", "Horas", ...objectiveIds]) expect(html).not.toContain(text);
  });

  it("o replay da vez do outro humano mostra lugar e ação, sem dinheiro nem missão; o resumo “desde a sua última vez” é só seu", async () => {
    const user = userEvent.setup();
    const state = opening();
    render(<App search="" seed={5} animate={false} initialState={state} />);
    await workAndPass(user);
    await acceptPass(user, "Jogador 3");
    // Primeira vez do Jogador 3: nada a resumir.
    expect(screen.queryByRole("dialog", { name: "Desde a sua última vez" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Placar" }));
    await user.click(screen.getByRole("button", { name: "Ver turno de Jogador 1" }));
    expect(await screen.findByRole("heading", { name: /Vez de Jogador 1 \(humano\)/ })).toBeTruthy();
    const replay = document.querySelector<HTMLElement>("[data-screen='replay']")!;
    expect(replay.querySelector("[data-wallet]")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pular" }));
    const summary = screen.getByRole("dialog", { name: "Resumo da vez" });
    expect(summary.textContent).toMatch(/Trabalhar|Turno|atendente/i);
    expect(summary.textContent).toMatch(/Dinheiro e evento pessoal de outro humano não aparecem/);
    for (const text of secrets(state, 0)) expect(document.body.innerHTML).not.toContain(text);
    expect(document.querySelector(".fx-delta[data-target='cash'], .fx-delta[data-target='bank']")).toBeNull();
    await user.click(within(summary).getByRole("button", { name: "Continuar" }));

    // Jogador 3 encerra; a semana fecha. Na ordem rotativa a semana 2 segue com ele (sem passagem): joga e encerra de
    // novo; só então o Jogador 1, último da semana 2, volta e vê o que mudou para ELE.
    await endWeek(user);
    const week = await screen.findByRole("dialog", { name: /Resumo da semana 1/ });
    await user.click(within(week).getByRole("button", { name: "Continuar" }));
    expect(screen.queryByRole("dialog", { name: /Passe o aparelho/ })).toBeNull();
    expect(screen.getByText(/Vez de/).textContent).toBe("Vez de Jogador 3");
    await chooseFirstEvent(user);
    await endWeek(user);
    const pass = await screen.findByRole("dialog", { name: "Passe o aparelho para Jogador 1" });
    await user.click(within(pass).getByRole("button", { name: "Sou eu" }));
    await passWeekEffects(user);
    const catchUp = await screen.findByRole("dialog", { name: "Desde a sua última vez" });
    expect(catchUp.textContent).toMatch(/Virada da semana 1/);
    expect(catchUp.textContent).toMatch(/Os outros jogaram/);
    expect(catchUp.querySelector("[data-catchup='0']")).toBeTruthy();
    // Do Jogador 3 só a vez pública: nada da mão, do banco nem do objetivo dele.
    const third = opening().players[2];
    expect(catchUp.textContent).not.toContain(objectiveDefs[third.objective.id].label);
    await user.click(within(catchUp).getByRole("button", { name: "Começar a minha vez" }));
    expect(screen.queryByRole("dialog", { name: "Desde a sua última vez" })).toBeNull();
  });

  it("a versão pública da vez de um humano não leva a mão nem as tarifas, mesmo nos dados", () => {
    const state = opening();
    const started = actSession({ phase: "playing", seats, seed: 5, game: state, holder: 0, handoff: null }, { type: "Walk", to: "mercado", mode: "bus" });
    const ended = actSession(started.session, { type: "EndWeek" });
    const turn = logTurns(logTurns(openingTurnLog(state), started.events, state).log, ended.events, started.session.game).finished.find((entry) => entry.player === 0)!;
    const shown = JSON.stringify(publicTurn(turn));
    expect(shown).not.toMatch(/"fare":\d/);
    expect(shown).toContain("\"masked\":true");
  });
});
