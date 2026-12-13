// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UserEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import balance from "../content/balance.json";
import { newGame, seatsOfKinds } from "../rules";
import type { GameState } from "../rules";
import { App } from "../src/App";
import { createSaveStore, SAVE_STORAGE_KEY } from "../viewkit/save";
import { MemoryStorage } from "./audio-doubles";
import { withChosenRoles } from "./helpers";
import { fresh, patch } from "./helpers";
import { acceptPass, chooseFirstEvent, passWeekEffects, weekLeft } from "./ui";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 120_000 });

// Fim da semana explícito: “Encerrar semana” sempre à vista com o resumo do que falta, e a pergunta das horas sobrando
// uma vez por semana, com “Não perguntar de novo” (por jogador humano; no solo, guardado no salvamento).

const meals = balance.weekEnd.mealsRequired;
const dialogName = /Antes de encerrar a semana/;
const weekButton = () => screen.getByRole("button", { name: "Encerrar semana" });
const todo = () => document.getElementById("end-week-todo")?.textContent ?? "";
const hoursLeft = () => weekLeft();
/** Semana alimentada e com lazer: o único motivo para o aviso abrir é a pergunta das horas. */
const fed = (state: GameState, index = state.turn) => patch(state, { mealsThisWeek: meals, leisureThisWeek: 1 }, index);
const skipBox = () => screen.queryByRole("checkbox", { name: "Não perguntar de novo" });

async function rest(user: UserEvent) {
  await user.click(await screen.findByRole("button", { name: /^Menu de / }, { timeout: 10_000 }));
  await user.click(screen.getByRole("button", { name: /^Descansar, / }));
}

/** Dispensa o resumo da semana e responde o evento da semana seguinte (partida solo). */
async function nextWeek(user: UserEvent) {
  await passWeekEffects(user);
  await user.click(await screen.findByRole("button", { name: "Continuar" }));
  await chooseFirstEvent(user);
}

describe("botão Encerrar semana com o resumo do que falta", () => {
  it("fica à vista no mapa com o resumo e continua lá depois de descansar; o descanso não encerra nada", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} animate={false} initialState={patch(fresh(1), { mealsThisWeek: meals - 1, leisureThisWeek: 0 })} />);
    expect(weekButton().getAttribute("aria-describedby")).toBe("end-week-todo");
    expect(todo()).toBe("falta 1 refeição, sem lazer, tempo sobrando");

    await rest(user);
    // O menu do lugar segue aberto: o botão está no rodapé dele, com o resumo já atualizado.
    const menu = screen.getByRole("dialog", { name: /Apartamento|Casa/ });
    expect(within(menu).getByRole("button", { name: "Encerrar semana" })).toBeTruthy();
    expect(todo()).toBe("falta 1 refeição, sem lazer, tempo sobrando");
    expect(hoursLeft()).toBe("28 h");
    expect(screen.queryByRole("dialog", { name: /Resumo da semana/ })).toBeNull();

    await user.click(within(menu).getByRole("button", { name: "Voltar ao mapa" }));
    expect(document.querySelector(".town-end-dock")?.contains(weekButton())).toBe(true);
  });

  it("semana em dia diz “tudo em dia”; nas vistas A e Null o mesmo botão traz o resumo", async () => {
    render(<App search="" seed={1} animate={false} initialState={fed(patch(fresh(1), { hours: 0 }))} />);
    expect(todo()).toBe("tudo em dia");
    cleanup();
    render(<App search="?view=null" seed={1} animate={false} initialState={fed(fresh(1))} />);
    expect(todo()).toBe("tempo sobrando");
    cleanup();
    render(<App search="?view=a" seed={1} animate={false} initialState={fed(fresh(1))} />);
    expect(todo()).toBe("tempo sobrando");
  });
});

describe("pergunta das horas sobrando (solo)", () => {
  it("ação, descanso e encerrar com horas: pergunta “Sobraram X h”; voltar não encerra e a pergunta não volta na mesma semana", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} animate={false} initialState={fed(fresh(1))} />);
    await rest(user);
    await user.click(screen.getByRole("button", { name: "Encerrar semana" }));
    const dialog = screen.getByRole("dialog", { name: dialogName });
    expect(within(dialog).getByText("Ainda sobra tempo nesta semana: o que sobrar vira descanso.")).toBeTruthy();
    expect(within(dialog).getByText("Encerrar mesmo assim?")).toBeTruthy();
    expect(within(dialog).getByRole("checkbox", { name: "Não perguntar de novo" })).toBeTruthy();
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Voltar e planejar" }));

    await user.click(within(dialog).getByRole("button", { name: "Voltar e planejar" }));
    expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
    expect(hoursLeft()).toBe("28 h");

    // Uma vez por semana: o segundo clique encerra direto (refeição e lazer em dia).
    await user.click(weekButton());
    expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
    expect(await screen.findByRole("dialog", { name: /Resumo da semana 1/ })).toBeTruthy();
  });

  it("sem horas sobrando não pergunta nada e encerra direto", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} animate={false} initialState={fed(patch(fresh(1), { hours: 0 }))} />);
    await user.click(weekButton());
    expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
    expect(await screen.findByRole("dialog", { name: /Resumo da semana 1/ })).toBeTruthy();
  });

  it("sem “não perguntar de novo”: encerrar mesmo assim vira a semana e a pergunta volta na semana seguinte", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} animate={false} initialState={fed(fresh(1))} />);
    await user.click(weekButton());
    await user.click(screen.getByRole("button", { name: "Encerrar mesmo assim" }));
    await nextWeek(user);
    await user.click(weekButton());
    const dialog = screen.getByRole("dialog", { name: dialogName });
    expect(within(dialog).getByText(/^Ainda sobra tempo nesta semana: o que sobrar vira descanso\.$/)).toBeTruthy();
    expect(skipBox()).toBeTruthy();
  });

  it("com “não perguntar de novo”: nunca mais pergunta das horas na partida (refeição e lazer em falta continuam avisando)", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} animate={false} initialState={fed(fresh(1))} />);
    await user.click(weekButton());
    await user.click(skipBox()!);
    expect(skipBox()?.matches(":checked")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Encerrar mesmo assim" }));
    await nextWeek(user);

    // Semana 2 começa sem refeição nem lazer: o aviso dessas pendências abre, mas sem a linha das horas.
    await user.click(weekButton());
    const dialog = screen.getByRole("dialog", { name: dialogName });
    expect(within(dialog).queryByText(/^Sobraram/)).toBeNull();
    expect(skipBox()).toBeNull();
    expect(within(dialog).getByText(/Você comeu 0 de/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Encerrar mesmo assim" }));
    await passWeekEffects(user);
    expect(await screen.findByRole("dialog", { name: /Resumo da semana 2/ })).toBeTruthy();
  });

  it("encerrar pelo rodapé do menu do lugar fecha o menu e vira a semana", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} animate={false} initialState={fed(patch(fresh(1), { hours: 0 }))} />);
    await user.click(await screen.findByRole("button", { name: /^Menu de / }, { timeout: 10_000 }));
    const menu = screen.getByRole("dialog", { name: /Apartamento|Casa/ });
    await user.click(within(menu).getByRole("button", { name: "Encerrar semana" }));
    expect(await screen.findByRole("dialog", { name: /Resumo da semana 1/ })).toBeTruthy();
    await nextWeek(user);
    expect(screen.queryByRole("dialog", { name: /Apartamento|Casa/ })).toBeNull();
    expect(weekButton()).toBeTruthy();
  });
});

describe("“não perguntar de novo” no salvamento da partida solo", () => {
  it("fica gravado e vale de novo ao continuar a partida", async () => {
    const storage = new MemoryStorage();
    const user = userEvent.setup();
    const first = render(<App search="?view=null" seed={1} animate={false} saves={createSaveStore(() => storage)} initialState={fed(fresh(1))} />);
    await user.click(weekButton());
    await user.click(skipBox()!);
    await user.click(screen.getByRole("button", { name: "Voltar e planejar" }));
    expect(JSON.parse(storage.getItem(SAVE_STORAGE_KEY)!).skipLeftover).toBe(true);
    first.unmount();

    // Outra abertura do jogo: continuar a partida salva (semana 1, ainda com horas, refeição e lazer em dia).
    render(<App search="?view=null" seed={1} animate={false} withSetup saves={createSaveStore(() => storage)} />);
    await user.click(screen.getByRole("button", { name: /Continuar partida/ }));
    await user.click(weekButton());
    expect(screen.queryByRole("heading", { name: dialogName })).toBeNull();
    expect(await screen.findByRole("heading", { name: /Resumo da semana 1/ })).toBeTruthy();
  });

  it("sem a opção marcada o salvamento não ganha campo novo", async () => {
    const storage = new MemoryStorage();
    const user = userEvent.setup();
    render(<App search="?view=null" seed={1} animate={false} saves={createSaveStore(() => storage)} initialState={fed(fresh(1))} />);
    await user.click(weekButton());
    await user.click(screen.getByRole("button", { name: "Voltar e planejar" }));
    await user.click(weekButton());
    expect("skipLeftover" in JSON.parse(storage.getItem(SAVE_STORAGE_KEY)!)).toBe(false);
  });
});

describe("hot-seat com 2 humanos: a preferência é de cada um", () => {
  const seats = seatsOfKinds(["human", "bot", "human", "bot"]);
  const open = (): GameState => {
    const game = withChosenRoles(newGame(5, seats));
    return { ...game, weather: "normal", players: game.players.map((player) => ({ ...player, pendingEvent: null, hours: 30, mealsThisWeek: meals, leisureThisWeek: 1 })) };
  };
  const confirmLeftover = (user: UserEvent) => user.click(screen.getByRole("button", { name: "Encerrar mesmo assim" }));

  it("Jogador 1 pede para não ser perguntado; Jogador 3 continua sendo perguntado, nesta e na próxima semana", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={5} animate={false} initialState={open()} />);

    // Semana 1, Jogador 1: pergunta, marca “não perguntar de novo” e encerra.
    await user.click(weekButton());
    expect(within(screen.getByRole("dialog", { name: dialogName })).getByText("Ainda sobra tempo nesta semana: o que sobrar vira descanso.")).toBeTruthy();
    await user.click(skipBox()!);
    await confirmLeftover(user);

    // Jogador 3 tem a própria pergunta.
    await acceptPass(user, "Jogador 3");
    await user.click(weekButton());
    expect(within(screen.getByRole("dialog", { name: dialogName })).getByText("Ainda sobra tempo nesta semana: o que sobrar vira descanso.")).toBeTruthy();
    expect(skipBox()?.matches(":checked")).toBe(false);
    await confirmLeftover(user);

    // Resumo público da semana 1. Na ordem rotativa a semana 2 começa no lugar 2 (bot) e segue no Jogador 3, que fechou
    // a semana 1: ele continua com o aparelho, sem passagem, e segue sendo perguntado.
    await user.click(await screen.findByRole("button", { name: "Continuar" }));
    expect(screen.queryByRole("dialog", { name: /Passe o aparelho/ })).toBeNull();
    await chooseFirstEvent(user);
    await user.click(weekButton());
    expect(within(screen.getByRole("dialog", { name: dialogName })).getByText(/^Ainda sobra tempo nesta semana: o que sobrar vira descanso\.$/)).toBeTruthy();
    expect(skipBox()).toBeTruthy();
    await confirmLeftover(user);

    // Jogador 1 joga por último na semana 2: o aviso abre pela refeição em falta, mas sem a pergunta das horas.
    await acceptPass(user, "Jogador 1");
    await chooseFirstEvent(user);
    await user.click(weekButton());
    const first = screen.getByRole("dialog", { name: dialogName });
    expect(within(first).queryByText(/^Sobraram/)).toBeNull();
    expect(skipBox()).toBeNull();
  });
});
