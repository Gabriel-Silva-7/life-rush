// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import { fresh } from "./helpers";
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
    expect(screen.getByText("60 h")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /Universidade.*3 h/ }));
    expect(screen.getByText("57 h")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Universidade.*Local atual/ })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Caminhada concluída");
  });

  it("recusa o clique sem horas e permite encerrar a semana", async () => {
    const user = userEvent.setup();
    render(<App search="?view=null" seed={1} initialState={fresh(1)} />);
    for (let trip = 0; trip < 10; trip++) {
      await user.click(screen.getByRole("button", { name: /^Universidade/ }));
      await user.click(screen.getByRole("button", { name: /^Casa/ }));
    }
    expect(screen.getByText("0 h")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /^Universidade/ }));
    expect(screen.getByRole("status").textContent).toContain("Horas insuficientes");
    expect(screen.getByText("0 h")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Casa.*Local atual/ })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Encerrar semana" }));
    expect(screen.getByRole("status").textContent).toBe("Semana 2 iniciada.");
    expect(screen.getByText("60 h")).toBeTruthy();
  }, 20_000); // 20 cliques com userEvent: sob carga do host passam dos 5 s padrão
});
