// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UserEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import balance from "../content/balance.json";
import { newGame, seatsOfKinds } from "../rules";
import type { GameState } from "../rules";
import { App } from "../src/App";
import { createSoundEngine, recipes, SOUND_STORAGE_KEY, SoundProvider } from "../viewkit/sound";
import { makeEnv } from "./audio-doubles";
import { acceptPass as acceptPassUi, endWeek } from "./ui";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 90_000 });

// Humanos nos lugares 0 e 2, bots nos lugares 1 e 3: cada humano joga com um bot no meio.
const seats = seatsOfKinds(["human", "bot", "human", "bot"]);
const states = {
  /** Semana 1 sem evento pendente, clima normal, 60 h para todos. */
  open: (patch: (state: GameState) => GameState = (state) => state): GameState =>
    patch({
      ...newGame(5, seats),
      weather: "normal",
      players: newGame(5, seats).players.map((player) => ({ ...player, pendingEvent: null, hours: 60 })),
    }),
};

function setup(initial: GameState) {
  const env = makeEnv();
  env.storage.setItem(SOUND_STORAGE_KEY, "off");
  const engine = createSoundEngine(env.deps);
  const utils = render(
    <SoundProvider engine={engine}>
      <App search="?view=null" seed={5} animate={false} initialState={initial} />
    </SoundProvider>,
  );
  const user = userEvent.setup();
  const oscillators = () => env.contexts.reduce((total, context) => total + context.oscillators.length, 0);
  const toggle = () => screen.getByRole("button", { name: /^Som/ });
  const hasToggle = () => screen.queryByRole("button", { name: /^Som/ }) !== null;
  return { env, engine, user, oscillators, toggle, hasToggle, ...utils };
}

const acceptPass = (user: UserEvent, name: string) => acceptPassUi(user, name);
const walkToUniversity = (user: UserEvent) => user.click(screen.getByRole("button", { name: /Universidade/ }));
const endTurn = (user: UserEvent) => endWeek(user);

describe("som no hot-seat (2 humanos intercalados por bots)", () => {
  it("toca para o humano que está com o aparelho, nunca para bots, e a preferência e o contexto passam de um humano para o outro", async () => {
    const { env, engine, user, oscillators, toggle, hasToggle } = setup(states.open());
    expect(screen.getByText(/Vez de/).textContent).toBe("Vez de Jogador 1");
    engine.noteGesture(); // o gesto confiável real (o provedor filtra `isTrusted`)
    await user.click(toggle());
    expect(env.storage.getItem(SOUND_STORAGE_KEY)).toBe("on");
    expect(env.created()).toBe(1);

    // Jogador 1 anda e encerra o turno; o Bot do lugar 1 joga em silêncio no meio.
    await walkToUniversity(user);
    expect(oscillators()).toBe(recipes.move.length);
    await endTurn(user);
    expect(oscillators()).toBe(recipes.move.length + recipes.turnEnd.length); // só o turno do humano; o bot não soou

    // Passagem para o Jogador 3: a tela não tem HUD nem botão de som, e interagir com ela não toca nada.
    const pass = await screen.findByRole("dialog", { name: "Passe o aparelho para Jogador 3" });
    expect(hasToggle()).toBe(false);
    expect(within(pass).queryByRole("button", { name: /^Som/ })).toBeNull();
    await acceptPass(user, "Jogador 3");
    expect(oscillators()).toBe(recipes.move.length + recipes.turnEnd.length);

    // Outro humano, outra montagem do HUD: a preferência continua ligada e o contexto é o mesmo.
    expect(screen.getByText(/Vez de/).textContent).toBe("Vez de Jogador 3");
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
    expect(env.created()).toBe(1);
    await walkToUniversity(user);
    expect(oscillators()).toBe(2 * recipes.move.length + recipes.turnEnd.length);
    expect(env.created()).toBe(1);
  });

  it("silenciar com um humano vale para o outro; a preferência desligada atravessa a passagem", async () => {
    const { env, engine, user, oscillators, toggle } = setup(states.open());
    engine.noteGesture();
    await user.click(toggle());
    await user.click(toggle()); // desliga de novo
    expect(env.storage.getItem(SOUND_STORAGE_KEY)).toBe("off");
    await endTurn(user);
    await acceptPass(user, "Jogador 3");
    expect(toggle().getAttribute("aria-pressed")).toBe("false");
    await walkToUniversity(user);
    expect(oscillators()).toBe(0);
  });

  it("resumo público e passagem de nova semana não tocam nem têm botão; o fim do turno do humano toca uma vez", async () => {
    // semana 2 na rotação: Bot (lugar 2), Jogador 3, Bot (lugar 4), Jogador 1. O Jogador 3 fecha a semana 1 e abre a 2.
    const { user, oscillators, engine, toggle, hasToggle } = setup(states.open());
    engine.noteGesture();
    await user.click(toggle());
    await endTurn(user); // Jogador 1
    await acceptPass(user, "Jogador 3");
    await endTurn(user); // Jogador 3: o bot do lugar 3 fecha a semana
    expect(oscillators()).toBe(2 * recipes.turnEnd.length);
    const summary = await screen.findByRole("dialog", { name: /Resumo da semana 1/ });
    expect(hasToggle()).toBe(false);
    await user.click(within(summary).getByRole("button", { name: "Continuar" }));
    expect(screen.getByText(/Vez de/).textContent).toBe("Vez de Jogador 3");
    expect(oscillators()).toBe(2 * recipes.turnEnd.length); // resumo: silêncio
    await user.click(document.querySelector<HTMLElement>('.fl-choice:not([aria-disabled="true"])')!); // evento da semana 2 (escolher não toca)
    await endTurn(user); // Jogador 3 na semana 2
    expect(oscillators()).toBe(3 * recipes.turnEnd.length);
    await acceptPass(user, "Jogador 1");
    expect(oscillators()).toBe(3 * recipes.turnEnd.length); // passagem: silêncio
  });

  it("jogada recusada (sem horas) não toca para nenhum dos humanos", async () => {
    const { user, oscillators, engine, toggle } = setup(states.open((state) => ({ ...state, players: state.players.map((player, index) => (index === 0 || index === 2 ? { ...player, hours: 0 } : player)) })));
    engine.noteGesture();
    await user.click(toggle());
    await user.click(screen.getByRole("button", { name: /^Universidade/ }));
    expect(screen.getByRole("status").textContent).toContain("Não dá mais tempo esta semana.");
    expect(oscillators()).toBe(0);
  });

  it("o som de fim de jogo só vem do encerramento real: o primeiro humano da semana 12 não o dispara", async () => {
    const { user, oscillators, engine, toggle } = setup(states.open((state) => ({ ...state, week: balance.weeks })));
    engine.noteGesture();
    await user.click(toggle());
    await endTurn(user); // Jogador 1 na semana 12: a partida segue (falta o Jogador 3)
    expect(oscillators()).toBe(recipes.turnEnd.length);
    await acceptPass(user, "Jogador 3");
    // o aviso da última semana abre para o Jogador 3 com a chamada de abertura (uma vez)
    expect(oscillators()).toBe(recipes.turnEnd.length + recipes.finalWeek.length);
    await endTurn(user); // Jogador 3: o bot fecha a semana 12 e a partida acaba
    expect(oscillators()).toBe(recipes.turnEnd.length + recipes.finalWeek.length + recipes.gameEnd.length);
    expect(await screen.findByRole("dialog", { name: /Fim de jogo/ })).toBeTruthy();
  });
});
