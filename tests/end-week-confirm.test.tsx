// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UserEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import balance from "../content/balance.json";
import { newGame, seatsOfKinds } from "../rules";
import type { GameState } from "../rules";
import { SummaryPanel } from "../views/flow/Flow";
import { App } from "../src/App";
import { endWeek as closeWeek, fresh, patch, withChosenRoles } from "./helpers";
import { passWeekEffects, acceptPass as acceptPassUi, weekLeft } from "./ui";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 90_000 });

const end = balance.weekEnd;
const dialogName = /Antes de encerrar a semana/;
const weekButton = () => screen.getByRole("button", { name: "Encerrar semana" });
// Semana em dia: refeições e lazer feitos e nenhuma hora sobrando (senão a pergunta das horas abre uma vez).
const fedAndRested = (state: GameState, index = state.turn) => patch(state, { mealsThisWeek: end.mealsRequired, leisureThisWeek: 1, hours: 0 }, index);

describe("aviso antes de encerrar a semana (cidade, solo)", () => {
  it("com refeição e lazer em falta mostra a prévia das regras, com “Voltar e planejar” em foco, e nada é encerrado", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} animate={false} initialState={patch(fresh(1), { mealsThisWeek: 1, leisureThisWeek: 0, health: 70, stress: 20 })} />);
    await user.click(weekButton());

    const dialog = await screen.findByRole("dialog", { name: dialogName });
    const lost = (end.mealsRequired - 1) * end.hungerHealthPerMissingMeal;
    const gained = (end.mealsRequired - 1) * end.hungerStressPerMissingMeal;
    expect(within(dialog).getByText(`Você comeu 1 de ${end.mealsRequired} refeições: vai perder ${lost} de Saúde e ganhar ${gained} de Estresse.`)).toBeTruthy();
    expect(within(dialog).getByText(`Você não teve lazer nesta semana: vai perder ${end.noLeisureHappiness} de Felicidade.`)).toBeTruthy();
    expect(within(dialog).getByText("Encerrar mesmo assim?")).toBeTruthy();
    expect(dialog.getAttribute("aria-describedby")).toBe("end-week-warning");

    const stay = within(dialog).getByRole("button", { name: "Voltar e planejar" });
    expect(document.activeElement).toBe(stay);
    expect(screen.queryByRole("dialog", { name: /Resumo da semana/ })).toBeNull();
    expect(weekLeft()).toBe("30 h");
  });

  it("“Voltar e planejar” fecha o aviso, devolve o foco ao botão da semana e a semana segue a mesma", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} animate={false} initialState={patch(fresh(1), { mealsThisWeek: 0 })} />);
    await user.click(weekButton());
    await user.click(screen.getByRole("button", { name: "Voltar e planejar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(weekButton());
    expect(weekLeft()).toBe("30 h");
    expect(screen.queryByRole("dialog", { name: /Resumo da semana/ })).toBeNull();
  });

  it("Esc também volta, e o teclado percorre os dois botões com Enter para confirmar", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} animate={false} initialState={patch(fresh(1), { mealsThisWeek: 0 })} />);
    await user.click(weekButton());
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(weekButton());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Voltar e planejar" }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Encerrar mesmo assim" }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Voltar e planejar" }));
    await user.tab({ shift: true });
    await user.keyboard("{Enter}");
    await passWeekEffects(user);
    expect(await screen.findByRole("dialog", { name: /Resumo da semana 1/ })).toBeTruthy();
  });

  it("“Encerrar mesmo assim” vira a semana e o resumo mostra o que a prévia disse", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} animate={false} initialState={patch(fresh(1), { mealsThisWeek: 1, leisureThisWeek: 1, health: 70 })} />);
    await user.click(weekButton());
    await user.click(screen.getByRole("button", { name: "Encerrar mesmo assim" }));
    await passWeekEffects(user);
    const summary = await screen.findByRole("dialog", { name: /Resumo da semana 1/ });
    const lost = (end.mealsRequired - 1) * end.hungerHealthPerMissingMeal;
    const gained = (end.mealsRequired - 1) * end.hungerStressPerMissingMeal;
    expect(within(summary).getAllByText(new RegExp(`Fome: faltaram ${end.mealsRequired - 1} refeições \\(Saúde −${lost}, Estresse \\+${gained}\\)`)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
  });

  it("sem pendência a semana encerra direto, sem diálogo", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} animate={false} initialState={fedAndRested(fresh(1))} />);
    await user.click(weekButton());
    expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
    expect(await screen.findByRole("dialog", { name: /Resumo da semana 1/ })).toBeTruthy();
  });

  it("o resumo da semana 1 explica a pressão da cidade com o valor do conteúdo; o da semana 2 não repete", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} animate={false} initialState={fedAndRested(fresh(1))} />);
    await user.click(weekButton());
    const summary = await screen.findByRole("dialog", { name: /Resumo da semana 1/ });
    const note = summary.querySelector('[data-note="city-pressure"]');
    expect(note?.textContent).toContain(`+${end.cityStress} de Estresse`);
    expect(note?.textContent).toMatch(/todos os jogadores/);

    const later = closeWeek(closeWeek(fresh(1)));
    const { container } = render(<SummaryPanel summary={later.lastSummary!} />);
    expect(later.lastSummary!.week).toBe(2);
    expect(container.querySelector('[data-note="city-pressure"]')).toBeNull();
  });
});

describe("aviso no ?view=null", () => {
  it("aparece em linha, com os mesmos botões, e voltar não encerra", async () => {
    const user = userEvent.setup();
    render(<App search="?view=null" seed={1} animate={false} initialState={patch(fresh(1), { mealsThisWeek: 0 })} />);
    await user.click(screen.getByRole("button", { name: "Encerrar semana" }));
    expect(screen.getByRole("heading", { name: /Antes de encerrar a semana/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Voltar e planejar" }));
    expect(screen.queryByRole("heading", { name: /Antes de encerrar a semana/ })).toBeNull();
    expect(screen.queryByRole("heading", { name: /Resumo da semana/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Encerrar semana" }));
    await user.click(screen.getByRole("button", { name: "Encerrar mesmo assim" }));
    expect(await screen.findByRole("heading", { name: /Resumo da semana 1/ })).toBeTruthy();
  });
});

describe("aviso no hot-seat e com bots", () => {
  const seats = seatsOfKinds(["human", "bot", "human", "bot"]);
  const open = (): GameState => ({
    ...newGame(5, seats),
    weather: "normal",
    players: withChosenRoles(newGame(5, seats)).players.map((player) => ({ ...player, pendingEvent: null, hours: 60, mealsThisWeek: 0, leisureThisWeek: 0 })),
  });
  const acceptPass = (user: UserEvent, name: string) => acceptPassUi(user, name);

  it("só o humano com o aparelho vê o aviso; ao confirmar o aparelho passa e o outro humano tem o seu próprio; os bots nunca passam por ele", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={5} animate={false} initialState={open()} />);
    await user.click(weekButton());
    expect(screen.getByRole("dialog", { name: dialogName })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Encerrar mesmo assim" }));

    // O bot do lugar 1 joga sozinho (sem aviso) e o aparelho passa ao próximo humano, sem nenhum aviso aberto.
    await acceptPass(user, "Jogador 3");
    expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
    await user.click(weekButton());
    expect(screen.getByRole("dialog", { name: dialogName })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Encerrar mesmo assim" }));
    expect(await screen.findByRole("dialog", { name: /Resumo da semana 1/ })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
  });

  it("na partida solo os bots jogam depois da confirmação sem abrir aviso algum", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} animate={false} initialState={patch(fresh(1), { mealsThisWeek: 0, leisureThisWeek: 0 })} />);
    await user.click(weekButton());
    await user.click(screen.getByRole("button", { name: "Encerrar mesmo assim" }));
    await passWeekEffects(user);
    await screen.findByRole("dialog", { name: /Resumo da semana 1/ });
    expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
  });
});

describe("cabeçalhos do resumo e do placar", () => {
  it("cada coluna de atributo tem o nome por extenso para leitor de tela e um ícone sem rótulo próprio", () => {
    const summary = closeWeek(fresh(1)).lastSummary!;
    render(<SummaryPanel summary={summary} />);
    const table = screen.getByRole("table");
    for (const name of ["Dinheiro", "Saúde", "Educação", "Felicidade", "Estresse"]) {
      const head = within(table).getByRole("columnheader", { name });
      expect(head.querySelector("svg[aria-hidden='true']")).not.toBeNull();
      expect(head.querySelector(".fl-stat-name")?.textContent).toBe(name);
    }
  });
});
