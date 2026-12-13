// @vitest-environment jsdom

import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { viewFor } from "../rules";
import { nextObjective } from "../viewkit/flow";
import { at, fresh, patch } from "./helpers";
import { findEventDialog, passWeekEffects } from "./ui";

afterEach(cleanup);

it("a carta pessoal tem arte, prende o foco e aplica a escolha pelo teclado", async () => {
  const user = userEvent.setup();
  const state = { ...patch(fresh(1), { pendingEvent: "bonus_surpresa", cash: 100 }), news: null };
  render(<App initialState={state} search="" seed={1} animate={false} />);
  const dialog = await findEventDialog(user);
  expect(dialog.querySelector('[data-art="cartas/ganhou-um-extra"] img')).toBeTruthy();
  expect(dialog.parentElement?.parentElement?.querySelector(".proto-stage")?.hasAttribute("inert")).toBe(true);
  expect(document.activeElement).toBe(dialog);
  await user.tab();
  expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: /Guardar/ }));
  await user.keyboard("{Enter}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(await screen.findByRole("button", { name: "Dinheiro na mão: 140" })).toBeTruthy();
  expect(screen.getByText("Faça mais 3 refeições")).toBeTruthy();
});

it("a carta sem arte própria mantém o visual neutro", async () => {
  const state = { ...patch(fresh(1), { pendingEvent: "vizinho_barulhento" }), news: null };
  render(<App initialState={state} search="" seed={1} animate={false} />);
  const dialog = await findEventDialog();
  expect(dialog.querySelector(".week-card-front picture")).toBeNull();
  expect(dialog.querySelector(".week-card-front")).toBeTruthy();
  expect(within(dialog).getByRole("button", { name: /Tampões/ })).toBeTruthy();
});

it("a cobrança aparece como carta antes do resumo e o registro começa fechado", async () => {
  const user = userEvent.setup();
  render(<App initialState={at(fresh(1), "home")} search="" seed={1} animate={false} />);
  await user.click(await screen.findByRole("button", { name: "Encerrar semana" }));
  await user.click(screen.getByRole("button", { name: "Encerrar mesmo assim" }));
  const card = await screen.findByRole("dialog", { name: "Faltou comer" });
  expect(card.querySelector('[data-art="cartas/esqueceu-de-comer"] img')).toBeTruthy();
  expect(within(card).getByText(/Saúde −18, Estresse \+15/)).toBeTruthy();
  expect(screen.queryByRole("dialog", { name: "Resumo da semana 1" })).toBeNull();
  vi.useFakeTimers();
  try {
    act(() => vi.advanceTimersByTime(8000));
    expect(screen.getByRole("dialog", { name: "Faltou comer" })).toBe(card);
  } finally {
    vi.useRealTimers();
  }
  await user.keyboard("{Enter}");
  await passWeekEffects(user);
  const summary = await screen.findByRole("dialog", { name: "Resumo da semana 1" });
  const register = within(summary).getByText("Registro completo");
  expect(register.closest("details")?.open).toBe(false);
  await user.click(register);
  expect(register.closest("details")?.open).toBe(true);
  expect(within(summary).getByRole("table", { name: "Resumo da semana 1" })).toBeTruthy();
});

it("o objetivo segue as pendências e só usa a meta privada quando a projeção a revela", () => {
  const start = viewFor(fresh(1), 0);
  expect(nextObjective(start)).toBe("Faça mais 3 refeições");
  const fed = { ...start, player: { ...start.player, mealsThisWeek: 3 } };
  expect(nextObjective(fed)).toBe("Reserve um tempo para lazer");
  const done = { ...fed, player: { ...fed.player, leisureThisWeek: 1, education: 0 } };
  expect(nextObjective(done)).toBe("Avance no seu papel e no placar");
  expect(nextObjective({ ...done, objective: { id: "sage" } })).toMatch(/^Ganhe \d+ de Educação$/);
});
