// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { viewFor } from "../rules";
import type { Action, GameView, PlayerState } from "../rules";
import { PlaceMenu } from "../views/town/PlaceMenu";
import { at, fresh, housing } from "./helpers";
import { devText } from "./dev-text";

afterEach(cleanup);
vi.setConfig({ testTimeout: 30_000 });

const view = (placeId: string, fields: Partial<PlayerState> = {}): GameView => viewFor(at(fresh(1), placeId, fields, 60), 0);
const homeless = { debt: 88, housing: housing("couch", 2, { rentLast: "late", rentArrears: 88, evicted: true, homeless: true }) };

function menu(state: GameView, dispatch: (action: Action) => void = vi.fn()) {
  render(<PlaceMenu state={state} events={[]} dispatch={dispatch} onClose={vi.fn()} />);
  return screen.getByRole("dialog");
}

describe("rede de segurança nos menus", () => {
  it("Praça: “Descansar na praça” grátis, 4 h", async () => {
    const dispatch = vi.fn();
    const dialog = menu(view("parque", homeless), dispatch);
    const button = within(dialog).getByRole("button", { name: /^Descansar na praça, 4 h, grátis/ });
    await userEvent.setup().click(button);
    expect(dispatch).toHaveBeenCalledWith({ type: "DoAction", placeId: "parque", actionId: "rest_park" });
  });

  it("Mercado: “Bico na feira” aparece e, depois de feito, fica indisponível até a semana seguinte", () => {
    const free = menu(view("mercado"));
    expect(within(free).getByRole("button", { name: /^Bico na feira, 3 h, paga \$15/ }).getAttribute("aria-disabled")).not.toBe("true");
    cleanup();
    const used = menu(view("mercado", { gigsThisWeek: 1 }));
    expect(within(used).getByRole("button", { name: /^Bico na feira, 3 h/ }).getAttribute("aria-disabled")).toBe("true");
    expect(used.textContent).toContain("vale uma vez por semana");
  });

  it("Banco: “Renegociar dívida” junto das operações; sem dívida ou já usada, diz por quê", () => {
    const owing = menu(view("banco", { debt: 88 }));
    expect(within(owing).getByRole("list", { name: "Operações do banco" })).toBeTruthy();
    expect(within(owing).getByRole("button", { name: /^Renegociar dívida, 2 h/ }).getAttribute("aria-disabled")).not.toBe("true");
    cleanup();
    expect(menu(view("banco")).textContent).toContain("Você não tem dívida para renegociar.");
    cleanup();
    expect(menu(view("banco", { debt: 50, renegotiations: 1 })).textContent).toContain("Você já renegociou a dívida nesta partida");
  });

  it("Casa do sem-teto: sem descanso e com o caminho de volta escrito", () => {
    const dialog = menu(view("home", homeless));
    expect(within(dialog).queryByRole("button", { name: /^Descansar/ })).toBeNull();
    expect(dialog.textContent).toMatch(/sem-teto/);
    expect(dialog.textContent).toMatch(/\$88/);
    expect(dialog.textContent).not.toMatch(devText);
  });
});
