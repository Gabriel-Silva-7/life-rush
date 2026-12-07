// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { botNamePool, decodeSave, defaultSeats, setupSession, soloSeats, startSession, viewFor } from "../rules";
import { ScoreTable } from "../views/flow/Flow";
import { chooseFirstEvent } from "./ui";
import v2 from "./fixtures/saves/v2-meio-da-semana.json";

afterEach(cleanup);
vi.setConfig({ testTimeout: 90_000 });

const textboxes = () => screen.getAllByRole("textbox") as HTMLInputElement[];
const names = () => textboxes().map((input) => input.value);
const legacy = /Bot (Grana|Zen|Estudo)/;

describe("nomes dos bots na tela \"Quem joga?\"", () => {
  it("o campo de nome do bot já vem com o nome sorteado pela semente, editável, com a dica do estilo embaixo", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={12} animate={false} withSetup />);
    expect(names()).toEqual(defaultSeats(12).map((seat) => seat.name));
    expect(document.body.textContent).not.toMatch(legacy);
    expect(document.body.textContent).not.toMatch(/perfil/);
    expect([...document.querySelectorAll(".hs-profile")].map((node) => node.textContent)).toEqual(["Joga pelo dinheiro", "Joga com calma", "Joga pelos estudos"]);
    await user.clear(textboxes()[2]);
    await user.type(textboxes()[2], "Tia Neide");
    expect(names()[2]).toBe("Tia Neide");
  });

  it("a mesma semente dá os mesmos nomes; outra semente, outros", () => {
    const first = render(<App search="" seed={12} animate={false} withSetup />);
    const a = names();
    first.unmount();
    const second = render(<App search="" seed={12} animate={false} withSetup />);
    expect(names()).toEqual(a);
    second.unmount();
    render(<App search="" seed={13} animate={false} withSetup />);
    expect(names()).toEqual(defaultSeats(13).map((seat) => seat.name));
  });

  it("trocar um lugar de Humano para Bot sorteia um nome livre; de Bot para Humano volta a Jogador N", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={12} animate={false} withSetup />);
    await user.click(screen.getAllByRole("radio", { name: "Humano" })[2]);
    expect(names()[2]).toBe("Jogador 3");
    await user.click(screen.getAllByRole("radio", { name: "Bot" })[2]);
    const now = names();
    expect(botNamePool).toContain(now[2]);
    expect(new Set(now.map((name) => name.toLowerCase())).size).toBe(4);
    expect(screen.getByRole("button", { name: "Começar a partida" }).hasAttribute("disabled")).toBe(false);
  });

  it("um humano que digita o nome de um bot não colide: o bot recebe outro nome", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={12} animate={false} withSetup />);
    const botName = names()[1];
    await user.clear(textboxes()[0]);
    await user.type(textboxes()[0], botName);
    expect(names()[0]).toBe(botName);
    expect(names()[1]).not.toBe(botName);
    expect(botNamePool).toContain(names()[1]);
    expect(screen.getByRole("status").textContent).not.toMatch(/mesmo nome/);
  });
});

describe("nomes dos bots na partida", () => {
  it("o placar mostra o nome sorteado com o selo \"bot\", nunca o nome do perfil", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={12} animate={false} />);
    await chooseFirstEvent(user);
    await user.click(screen.getByRole("button", { name: "Placar" }));
    const board = screen.getByRole("dialog", { name: "Placar" });
    const table = within(board).getByRole("table", { name: "Placar da partida" });
    const bots = startSession(setupSession(soloSeats(), 12)).session.game!.players.slice(1).map((player) => player.name);
    for (const name of bots) {
      const row = within(table).getByRole("rowheader", { name: new RegExp(name) });
      expect(within(row).getByText("bot").className).toBe("fl-bot-tag");
    }
    expect(within(table).getByRole("rowheader", { name: /Você/ }).querySelector(".fl-bot-tag")).toBeNull();
    expect(document.body.textContent).not.toMatch(legacy);
  });

  it("uma partida salva antiga com Bot Grana/Zen/Estudo abre com os nomes antigos", () => {
    const opened = decodeSave(JSON.stringify(v2));
    if (!opened.ok) throw new Error(opened.refusal);
    render(<ScoreTable view={viewFor(opened.session.game!, 0)} />);
    for (const name of ["Bot Grana", "Bot Zen", "Bot Estudo"]) expect(screen.getByRole("rowheader", { name: new RegExp(name) })).toBeTruthy();
  });
});
