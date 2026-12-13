// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { createPlaytimeClock, readPlaytime, recordPlaytime } from "../viewkit/playtime";
import { chooseFirstEvent, chooseFirstRole, endWeek } from "./ui";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

it("marca as partidas longas como experimentais e avisa antes de começar e ao passar o aparelho", async () => {
  const user = userEvent.setup();
  render(<App search="?view=null" seed={7} animate={false} withSetup />);
  const duration = screen.getByRole<HTMLSelectElement>("combobox", { name: "Duração da partida" });
  expect(duration.value).toBe("12");
  expect(within(duration).getAllByRole("option").map((option) => option.textContent)).toEqual([
    "12 semanas (padrão)", "24 semanas (experimental)", "36 semanas (experimental)",
    "48 semanas (experimental)", "60 semanas (experimental)",
  ]);
  await user.selectOptions(duration, "60");
  await user.click(screen.getAllByRole("radio", { name: "Humano" })[1]);
  expect(screen.getByText(/a partida não é salva/i).textContent).toContain("120 a 180 min");
  await user.click(screen.getByRole("button", { name: "Começar a partida" }));
  const pass = screen.getByRole("dialog", { name: /Passe o aparelho/ });
  expect(within(pass).getByText(/a partida não é salva/i)).toBeTruthy();
  expect(pass.querySelector("[data-objective]")).toBeNull();
});

it("mede um turno local e exclui o tempo em que a aba está oculta", async () => {
  let now = 100;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const user = userEvent.setup();
  render(<App search="?view=cidade" seed={7} animate={false} withSetup />);
  await user.selectOptions(screen.getByRole("combobox"), "24");
  await user.click(screen.getByRole("button", { name: "Começar a partida" }));
  await chooseFirstRole(user);
  await chooseFirstEvent(user);
  now = 10_100;
  hidden.mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  now = 70_100;
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  now = 75_100;
  await endWeek(user);
  expect(readPlaytime()).toEqual([15]);
}, 60_000);

it("limita o histórico e tolera armazenamento indisponível", () => {
  for (let i = 0; i < 201; i++) recordPlaytime(i + 1);
  expect(readPlaytime()).toHaveLength(200);
  expect(readPlaytime()[0]).toBe(2);
  expect(recordPlaytime(1801)).toEqual(readPlaytime());
  vi.spyOn(window.Storage.prototype, "getItem").mockImplementation(() => { throw new Error(); });
  vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(() => { throw new Error(); });
  expect(recordPlaytime(10)).toEqual([]);
});

it("zera o turno ao encerrar e pode medir o próximo", () => {
  let now = 0;
  const clock = createPlaytimeClock(() => now);
  clock.visible(true);
  now = 5_000;
  expect(clock.finish()).toBe(5);
  clock.visible(true);
  now = 8_000;
  expect(clock.finish()).toBe(3);
});
