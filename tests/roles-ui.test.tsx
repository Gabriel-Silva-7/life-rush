// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { newGame, roleById, seatsOfKinds } from "../rules";
import type { RoleId } from "../rules";
import { fresh, patch } from "./helpers";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 60_000 });

describe("papéis na interface", () => {
  it("a partida abre com a escolha do papel (2 cartões com nome, estrelas, pontos, teto e dica) antes do evento", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={3} animate={false} />);
    const offer = newGame(3).players[0].role.offer;
    const dialog = await screen.findByRole("dialog", { name: "Escolha seu papel" });
    const cards = dialog.querySelectorAll<HTMLElement>(".rl-option");
    expect([...cards].map((card) => card.dataset.role)).toEqual(offer);
    for (const card of cards) {
      const def = roleById(card.dataset.role)!;
      expect(card.textContent).toContain(def.label);
      expect(card.textContent).toContain(def.how);
      expect(card.textContent).toContain("Teto: 40 pontos.");
      expect(card.textContent).toContain(def.tip);
      expect(within(card).getByRole("img", { name: `${def.stars} ${def.stars === 1 ? "estrela" : "estrelas"} de complexidade` })).toBeTruthy();
    }
    expect(screen.queryByRole("dialog", { name: /O que vai ser/ })).toBeNull();

    const chosen = offer[1];
    await user.click(within(dialog).getByRole("button", { name: `Escolher ${roleById(chosen)!.label}` }));
    expect(await screen.findByRole("dialog", { name: /O que vai ser/ })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Escolha seu papel" })).toBeNull();
  });

  it("o placar mostra o cartão do próprio papel com o progresso e o papel de cada jogador no quadro", async () => {
    const user = userEvent.setup();
    const state = patch(fresh(1), { role: { id: "concurseiro", offer: ["concurseiro", "agitador"], progress: { studies: 5, calmWeeks: 0, shifts: {}, social: 0 } } }, 0);
    render(<App search="" seed={1} animate={false} initialState={state} />);
    await user.click(screen.getByRole("button", { name: "Placar" }));
    const dialog = await screen.findByRole("dialog", { name: "Placar" });
    const card = dialog.querySelector<HTMLElement>('.rl-card[data-role="concurseiro"]')!;
    expect(card.textContent).toContain("Concurseiro");
    const def = roleById("concurseiro")!;
    const expected = 5 * def.points;
    expect(card.textContent).toContain(`5 estudos, faltam ${Math.ceil(40 / def.points) - 5} para o teto: ${expected} de 40 pontos.`);
    const boards = [...dialog.querySelectorAll<HTMLElement>(".sc-board")];
    const mine = boards.find((board) => board.dataset.current)!;
    expect(mine.querySelector('[data-category="role"]')?.getAttribute("data-points")).toBe(`${expected}`);
    expect(mine.querySelector('[data-category="role"] .sc-role')?.textContent).toContain("Concurseiro");
    for (const [index, player] of state.players.entries()) {
      if (index === 0) continue;
      expect(dialog.textContent).toContain(roleById(player.role.id as RoleId)!.label);
    }
  });

  it("as opções sociais do evento levam o 🎉", async () => {
    render(<App search="" seed={1} animate={false} initialState={patch(fresh(1), { pendingEvent: "convite_festa", cash: 100 })} />);
    const dialog = await screen.findByRole("dialog", { name: /O que vai ser/ });
    const [go, refuse] = dialog.querySelectorAll<HTMLElement>(".fl-choice");
    expect(within(go).getByRole("img", { name: "opção social" }).textContent).toBe("🎉");
    expect(within(refuse).queryByRole("img", { name: "opção social" })).toBeNull();
  });

  it("hot-seat: a oferta do próximo humano só aparece depois da passagem dele, e a de outro humano nunca", async () => {
    const user = userEvent.setup();
    const seats = seatsOfKinds(["human", "bot", "human", "bot"]);
    const game = newGame(4, seats);
    render(<App search="" seed={4} animate={false} seats={seats} />);
    await user.click(within(await screen.findByRole("dialog", { name: /Passe o aparelho/ })).getByRole("button"));
    const first = await screen.findByRole("dialog", { name: "Escolha seu papel" });
    expect([...first.querySelectorAll<HTMLElement>(".rl-option")].map((card) => card.dataset.role)).toEqual(game.players[0].role.offer);
    await user.click(first.querySelector<HTMLElement>(".rl-pick")!);
    // Responde o evento e encerra a vez: a passagem vai para o Jogador 3, sem nada dele na tela.
    await user.click(document.querySelector<HTMLElement>('.fl-choice:not([aria-disabled="true"])')!);
    await user.click(screen.getByRole("button", { name: /^Encerrar semana$/ }));
    const confirm = screen.queryByRole("button", { name: "Encerrar mesmo assim" });
    if (confirm) await user.click(confirm);
    const pass = await screen.findByRole("dialog", { name: /Passe o aparelho/ });
    expect(document.querySelector(".rl-option")).toBeNull();
    await user.click(within(pass).getByRole("button"));
    const second = await screen.findByRole("dialog", { name: "Escolha seu papel" });
    expect([...second.querySelectorAll<HTMLElement>(".rl-option")].map((card) => card.dataset.role)).toEqual(game.players[2].role.offer);
  });
});
