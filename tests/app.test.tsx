// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import { fresh } from "./helpers";
import { weekLeft } from "./ui";
import { selectView } from "../viewkit";

afterEach(cleanup);

describe("vista Null", () => {
  it("seleciona uma vista registrada e usa Null como padrão", () => {
    const views = new Map([["null", "Null"], ["teste", "Vista de teste"]]);
    expect(selectView("?view=teste", views, "Null")).toBe("Vista de teste");
    expect(selectView("?view=inexistente", views, "Null")).toBe("Null");
    expect(selectView("", views, "Null")).toBe("Null");
  });

  it("desconta as horas ao clicar em um destino elegível", async () => {
    const user = userEvent.setup();
    render(<App search="?view=null" seed={1} initialState={fresh(1)} />);
    expect(weekLeft()).toBe("30 h");

    await user.click(screen.getByRole("button", { name: /^Universidade.*aminhar/ }));
    expect(weekLeft()).toBe("28 h");
    expect(screen.getByRole("button", { name: /Universidade.*Local atual/ })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Caminhada concluída");
  });

  it("quando as horas acabam, a semana encerra sozinha e a próxima começa cheia", async () => {
    const user = userEvent.setup();
    render(<App search="?view=null" seed={1} initialState={fresh(1)} />);
    // 2 h por trecho: 7 idas e voltas gastam 28 h; a última ida zera as horas na Universidade
    for (let trip = 0; trip < 7; trip++) {
      await user.click(screen.getByRole("button", { name: /^Universidade/ }));
      await user.click(screen.getByRole("button", { name: /^Casa/ }));
    }
    // a última ida gasta as horas que restam: a semana encerra sozinha (semana cheia), sem precisar do botão
    await user.click(screen.getByRole("button", { name: /^Universidade/ }));
    expect(weekLeft()).toBe("30 h");
    expect(screen.getByRole("button", { name: /Universidade.*Local atual/ })).toBeTruthy();
  }, 20_000); // 20 cliques com userEvent: sob carga do host passam dos 5 s padrão
});
