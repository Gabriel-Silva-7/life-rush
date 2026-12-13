// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { devText } from "./dev-text";
import { fresh } from "./helpers";

vi.mock("../views/c/CView", () => ({ default: () => <div data-testid="c-stub" /> }));
vi.setConfig({ testTimeout: 20_000 });

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

const emptyIds = ["cinema", "clinica", "padaria", "cafe", "barbearia", "floricultura", "livraria", "lavanderia"];

async function openList() {
  const user = userEvent.setup();
  render(<App search="" seed={1} initialState={fresh(1)} animate={false} />);
  await user.click(await screen.findByRole("button", { name: "Destinos" }));
  return { user, list: screen.getByRole("dialog", { name: "Destinos" }) };
}

describe("lista de Destinos", () => {
  it("cada lugar mostra o que oferece logo abaixo do nome", async () => {
    const { list } = await openList();
    const text = (id: string) => list.querySelector(`button[data-place="${id}"] em`)?.textContent;
    expect(text("agencia")).toBe("Trabalho");
    expect(text("fastfood")).toBe("Trabalho · comida");
    expect(text("universidade")).toBe("Trabalho · estudo");
    expect(text("parque")).toBe("Lazer · saúde");
    expect(text("shopping")).toBe("Compras");
    expect(text("terminal")).toBe("Transporte");
    expect(text("home")).toBe("Moradia");
  });

  it("os lugares sem ação aparecem esmaecidos com texto neutro, e só eles", async () => {
    const { list } = await openList();
    const quiet = [...list.querySelectorAll("button[data-empty]")].map((button) => button.getAttribute("data-place"));
    expect(quiet.sort()).toEqual([...emptyIds].sort());
    for (const id of emptyIds) {
      expect(list.querySelector(`button[data-place="${id}"] em`)?.textContent).toBe("Sem serviços");
    }
  });

  it("segue completa (21 destinos) e sem texto de rascunho", async () => {
    const { list } = await openList();
    expect(within(list).getAllByRole("button").filter((b) => b.hasAttribute("data-place"))).toHaveLength(21);
    expect(list.textContent).not.toMatch(devText);
  });

  it("avisa que o segundo toque no destino confirma a viagem", async () => {
    const { user, list } = await openList();
    const mercado = within(list).getByRole("button", { name: /^Mercado/ });
    const touch = () => user.pointer([{ keys: "[TouchA>]", target: mercado }, { keys: "[/TouchA]", target: mercado }]);

    await touch();
    expect(within(mercado).getByText("Toque de novo")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Mercado" })).toBeNull();

    await touch();
    expect(await screen.findByRole("dialog", { name: "Mercado" })).toBeTruthy();
  });

  it("um lugar vazio continua levando até lá e abre um menu com o motivo", async () => {
    const { user, list } = await openList();
    await user.click(list.querySelector('button[data-place="padaria"]')!);
    const menu = await screen.findByRole("dialog", { name: /Padaria/ });
    expect(menu.textContent).not.toMatch(devText);
    expect(within(menu).queryAllByRole("button").some((b) => /,\s*\d+ h,\s*\$/.test(b.getAttribute("aria-label") ?? ""))).toBe(false);
  });
});
