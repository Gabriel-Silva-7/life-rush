// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { petById, petIds, step, viewFor } from "../rules";
import type { Action, GameState, PetState, PlayerState } from "../rules";
import { FlowDialogs } from "../views/flow/Flow";
import type { FlowDialogsProps } from "../views/flow/Flow";
import { PlaceMenu } from "../views/town/PlaceMenu";
import { at, endWeek, fresh } from "./helpers";

afterEach(cleanup);
vi.setConfig({ testTimeout: 30_000 });

const pet = (fields: Partial<PetState> = {}): PetState => ({ id: null, mood: 0, boughtWeek: 0, cared: false, footWalked: false, points: 0, gone: [], ...fields });
const state = (placeId: string, fields: Partial<PlayerState> = {}, week = 3): GameState => at({ ...fresh(1), week }, placeId, { cash: 400, ...fields });

function menu(game: GameState, dispatch: (action: Action) => void = vi.fn()) {
  render(<PlaceMenu state={viewFor(game, 0)} events={[]} dispatch={dispatch} onClose={vi.fn()} />);
  return screen.getByRole("dialog");
}

const dialogs = (game: GameState, extra: Partial<FlowDialogsProps> = {}) =>
  render(<FlowDialogs view={viewFor(game, 0)} dispatch={vi.fn()} summaryDue={false} onAckSummary={vi.fn()} onNewGame={vi.fn()} scoreboardOpen={false} onCloseScoreboard={vi.fn()} {...extra} />);

describe("pets na interface", () => {
  it("o Shopping tem o balcão Only Patinhas com os 4 pets: preço, ração, perk e o aviso de pontos", async () => {
    const user = userEvent.setup();
    const dispatch = vi.fn();
    const dialog = menu(state("shopping"), dispatch);
    const counter = within(dialog).getByRole("group", { name: "Balcão Only Patinhas" });
    expect(counter.textContent).toContain("Pet bem cuidado rende 2 pontos por semana. Teto: 30.");
    for (const id of petIds) {
      const def = petById(id)!;
      const card = counter.querySelector<HTMLElement>(`.pm-offer[data-action="buy_pet_${id}"]`)!;
      expect(card.textContent).toContain(def.label);
      expect(card.textContent).toContain(`$${def.price}`);
      await user.click(within(card).getByRole("button", { name: `Prévia: ${def.label}` }));
      expect(card.querySelector(".pm-preview")?.textContent).toContain(`ração $${def.food}/semana`);
      expect(card.querySelector(".pm-preview")?.textContent).toContain(def.perkText.replace(/\.$/, ""));
      expect(card.textContent).not.toMatch(/\d h\b/);
    }
    expect(within(dialog).getByRole("group", { name: "Móveis" })).toBeTruthy();
    const adopt = counter.querySelector<HTMLElement>('.pm-offer[data-action="buy_pet_gato"] .pm-do')!;
    expect(adopt.querySelector(".pm-action-label strong")?.textContent).toBe("Gato");
    expect(adopt.getAttribute("aria-label")).toBe(`Gato, $${petById("gato")!.price}`);
    await user.click(adopt);
    expect(dispatch).toHaveBeenCalledWith({ type: "DoAction", placeId: "shopping", actionId: "buy_pet_gato" });
  });

  it("com pet, as outras adoções dizem que é um por vez; depois da semana 10, dizem que acabou", () => {
    const owner = menu(state("shopping", { pet: pet({ id: "gato", mood: 3, boughtWeek: 2 }) }));
    expect(owner.querySelector('.pm-offer[data-action="buy_pet_gato"]')?.textContent).toContain("É o seu pet.");
    expect(owner.querySelector('.pm-offer[data-action="buy_pet_tartaruga"]')?.textContent).toContain("Um pet por vez");
    cleanup();
    const late = menu(state("shopping", {}, 11));
    expect(late.querySelector('.pm-offer[data-action="buy_pet_gato"]')?.getAttribute("data-blocked")).toBe("pet_closed");
    expect(late.querySelector('.pm-offer[data-action="buy_pet_gato"]')?.textContent).toContain("até a semana 10");
  });

  it("em casa aparece Cuidar do pet com a ração do pet (sem horas); sem pet, não aparece", () => {
    const home = menu(state("home", { pet: pet({ id: "cachorro", mood: 2, boughtWeek: 2 }) }));
    const card = home.querySelector<HTMLElement>('.pm-offer[data-action="care_pet"]')!;
    expect(card.textContent).toContain("Cuidar do pet");
    expect(card.textContent).not.toMatch(/\d h\b/);
    expect(card.textContent).toContain("$6");
    expect(card.querySelector(".pm-do")?.getAttribute("aria-label")).toContain("Cuidar do pet, $6");
    cleanup();
    expect(menu(state("home")).querySelector('.pm-offer[data-action="care_pet"]')).toBeNull();
  });

  it("o placar indica a Loja de móveis quando o jogador ainda não tem pet", () => {
    dialogs(state("home"), { scoreboardOpen: true });
    const dashboard = screen.getByRole("dialog", { name: "Placar" });
    expect(within(dashboard).getByText(/Only Patinhas, na Loja de móveis/)).toBeTruthy();
  });

  it("o placar mostra o cartão do pet (tipo e humor) e o selo no quadro de cada jogador", () => {
    const game = state("home", { pet: pet({ id: "gato", mood: 2, boughtWeek: 2, points: 7 }) });
    dialogs(game, { scoreboardOpen: true });
    const dialog = screen.getByRole("dialog", { name: "Placar" });
    const card = dialog.querySelector<HTMLElement>('.pt-card[data-pet="gato"]')!;
    expect(card.textContent).toContain("Gato");
    expect(card.textContent).toContain("humor 2 de 3");
    expect(card.textContent).toContain("Pontos de Pet: 7 de 30.");
    const mine = [...dialog.querySelectorAll<HTMLElement>(".sc-board")].find((board) => board.dataset.current)!;
    const row = mine.querySelector<HTMLElement>('[data-category="pet"]')!;
    expect(row.dataset.points).toBe("7");
    expect(row.querySelector('[data-pet="gato"]')?.getAttribute("aria-label")).toBe("Gato, humor 2 de 3");
  });

  it("quando o pet vai embora, o resumo abre com a carta da vizinha e o placar explica", () => {
    let game = step(state("shopping"), { type: "DoAction", placeId: "shopping", actionId: "buy_pet_tartaruga" }).state;
    // Estresse baixo a cada virada: com o esgotamento voltando a 90, o +5 da vizinha bateria no teto de 100.
    for (let week = 0; week < 4; week++) game = endWeek({ ...game, players: game.players.map((player, i) => (i === 0 ? { ...player, stress: 20 } : player)) });
    dialogs(game, { summaryDue: true });
    const summary = screen.getByRole("dialog", { name: /Resumo da semana/ });
    const letter = within(summary).getByRole("note", { name: "Seu pet foi morar com a vizinha" });
    expect(letter.textContent).toContain("tartaruga");
    expect(letter.textContent).toContain("Estresse +5");
    expect(summary.textContent).toContain("foi morar com a vizinha: Estresse +5.");
    cleanup();
    dialogs(game, { scoreboardOpen: true });
    const board = [...screen.getByRole("dialog", { name: "Placar" }).querySelectorAll<HTMLElement>(".sc-board")].find((item) => item.dataset.current)!;
    expect(board.querySelector('[data-category="pet"]')?.textContent).toContain("foi morar com a vizinha");
    // Semana da compra com humor 3 (2 pontos) e a seguinte com humor 2 (1 ponto); depois, nada.
    expect(board.querySelector<HTMLElement>('[data-category="pet"]')?.dataset.points).toBe("3");
  });
});
