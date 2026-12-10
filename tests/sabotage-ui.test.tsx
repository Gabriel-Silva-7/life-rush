// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyPrank, prankDefs, step, viewFor } from "../rules";
import type { Action, GameEvent, GameState, PlayerState, PrankHit, PrankState } from "../rules";
import { FlowDialogs } from "../views/flow/Flow";
import type { FlowDialogsProps } from "../views/flow/Flow";
import { PlaceMenu } from "../views/town/PlaceMenu";
import { at, fresh, patch } from "./helpers";

afterEach(cleanup);
vi.setConfig({ testTimeout: 30_000 });

const prank = (fields: Partial<PrankState> = {}): PrankState => ({ ...emptyPrank(), ...fields });
const hit = (fields: Partial<PrankHit> = {}): PrankHit => ({ week: 4, from: 1, to: 0, effect: "trote", placeId: null, price: 15, blocked: false, leader: false, ...fields });

function game(placeId: string, fields: Partial<PlayerState> = {}, week = 4): GameState {
  let state = at({ ...fresh(1), week }, placeId, { cash: 400, ...fields });
  state = patch(state, { education: 60, cash: 150 }, 1);
  state = patch(state, { education: 60, cash: 10 }, 2);
  return state;
}

function menu(state: GameState, dispatch: (action: Action) => void = vi.fn(), events: readonly GameEvent[] = []) {
  render(<PlaceMenu state={viewFor(state, 0)} events={events} dispatch={dispatch} onClose={vi.fn()} />);
  return screen.getByRole("dialog");
}

const dialogs = (state: GameState, extra: Partial<FlowDialogsProps> = {}) =>
  render(<FlowDialogs view={viewFor(state, 0)} dispatch={vi.fn()} summaryDue={false} onAckSummary={vi.fn()} onNewGame={vi.fn()} scoreboardOpen={false} onCloseScoreboard={vi.fn()} {...extra} />);

describe("Banca do Zoeiro na interface", () => {
  it("o Terminal tem o balcão com alvo, as 6 pegadinhas com o preço final e o seguro", async () => {
    const user = userEvent.setup();
    const dispatch = vi.fn();
    const dialog = menu(game("terminal"), dispatch);
    const counter = within(dialog).getByRole("group", { name: "Balcão Banca do Zoeiro" });
    const targets = within(counter).getAllByRole("radio");
    expect(targets.map((button) => button.textContent)).toEqual([expect.stringContaining("Bot"), expect.stringContaining("Bot"), expect.stringContaining("Bot")]);
    for (const def of prankDefs) {
      const row = counter.querySelector<HTMLElement>(`[data-prank="${def.id}"]`)!;
      expect(row.textContent).toContain(def.label);
      expect(row.textContent).not.toMatch(/\d h\b/);
      expect(row.textContent).toContain(`$${def.price}`);
    }
    expect(counter.querySelector('[data-prank="insurance"]')?.textContent).toContain("$40");
    await user.click(within(counter.querySelector<HTMLElement>('[data-prank="trote"]')!).getByRole("button"));
    expect(dispatch).toHaveBeenCalledWith({ type: "Prank", effect: "trote", target: 1, by: 0 });
  });

  it("item indisponível fica desabilitado com o motivo na linha; Fechar lugar escolhe o lugar", async () => {
    const user = userEvent.setup();
    const dispatch = vi.fn();
    const dialog = menu(game("terminal"), dispatch);
    const counter = within(dialog).getByRole("group", { name: "Balcão Banca do Zoeiro" });
    await user.click(within(counter).getAllByRole("radio")[1]);
    const theft = counter.querySelector<HTMLElement>('[data-prank="mao_leve"]')!;
    expect(theft.dataset.blocked).toBe("target_broke");
    expect(theft.textContent).toContain("menos de $20 em mão");
    expect(within(theft).getByRole("button").getAttribute("aria-disabled")).toBe("true");
    const close = counter.querySelector<HTMLElement>('[data-prank="fechar"]')!;
    const select = within(close).getByRole("combobox");
    expect([...select.querySelectorAll("option")].map((option) => option.value)).not.toContain("home");
    await user.selectOptions(select, "academia");
    await user.click(within(close).getByRole("button"));
    expect(dispatch).toHaveBeenCalledWith({ type: "Prank", effect: "fechar", target: 2, placeId: "academia", by: 0 });
  });

  it("semana final: tudo desabilitado com o motivo", () => {
    const dialog = menu(game("terminal", {}, 12));
    const counter = within(dialog).getByRole("group", { name: "Balcão Banca do Zoeiro" });
    expect(counter.querySelector('[data-prank="trote"]')?.textContent).toContain("não vende nada na última semana");
    expect(counter.querySelector<HTMLElement>('[data-prank="insurance"]')?.dataset.blocked).toBe("shop_closed");
  });

  it("quando o seguro barra, quem mandou vê a mensagem", () => {
    const state = patch(game("terminal"), { prank: prank({ insured: true }) }, 1);
    const result = step(state, { type: "Prank", effect: "trote", target: 1 });
    const dialog = menu(result.state, vi.fn(), result.events);
    expect(dialog.querySelector(".pm-feedback")?.textContent).toContain(`Bloqueada pelo seguro de ${state.players[1].name}`);
  });

  it("o alvo vê a carta no começo do turno com quem mandou e o que perdeu", () => {
    const state = patch(game("home", {}, 5), { stress: 28, prank: prank({ notices: [{ hit: hit(), lost: { money: 0, hours: 0, stress: 8 } }] }) });
    dialogs(state);
    const dialog = screen.getByRole("dialog", { name: "Recado da Banca do Zoeiro" });
    const card = within(dialog).getByRole("note", { name: "Você caiu numa pegadinha!" });
    expect(card.textContent).toContain(state.players[1].name);
    expect(card.textContent).toContain("Trote no celular");
    expect(card.textContent).toContain("Estresse +8");
  });

  it("a Multa-surpresa pede a decisão: pagar ou contestar", async () => {
    const user = userEvent.setup();
    const dispatch = vi.fn();
    const state = patch(game("home", {}, 5), { prank: prank({ fineDue: true, notices: [{ hit: hit({ effect: "multa" }), lost: { money: 0, hours: 0, stress: 0 } }] }) });
    dialogs(state, { dispatch });
    const dialog = screen.getByRole("dialog", { name: "Multa-surpresa!" });
    await user.click(within(dialog).getByRole("button", { name: "Contestar (perde parte da semana)" }));
    expect(dispatch).toHaveBeenCalledWith({ type: "ResolveFine", pay: false, by: 0 });
    await user.click(within(dialog).getByRole("button", { name: "Pagar $25" }));
    expect(dispatch).toHaveBeenCalledWith({ type: "ResolveFine", pay: true, by: 0 });
  });

  it("o placar mostra o estado do seguro", () => {
    dialogs(game("home", { prank: prank({ insured: true }) }), { scoreboardOpen: true });
    const card = screen.getByRole("dialog", { name: "Placar" }).querySelector<HTMLElement>(".pk-card")!;
    expect(card.dataset.insured).toBe("true");
    expect(card.textContent).toContain("seguro ativo");
  });

  it("lugar fechado: o alvo vê o motivo e as ações ficam indisponíveis", () => {
    const active = { effect: "fechar" as const, from: 1, placeId: "academia", tripsLeft: 0, hoursLeft: 0 };
    const dialog = menu(game("academia", { prank: prank({ active }) }, 5));
    expect(dialog.querySelector('[data-closed="true"]')?.textContent).toContain("Fechado para você nesta semana");
    const train = dialog.querySelector<HTMLElement>('.pm-offer[data-action="train"]')!;
    expect(train.dataset.blocked).toBe("place_closed");
    expect(train.textContent).toContain("Fechado para você nesta semana (Academia)");
  });
});
