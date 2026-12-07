// @vitest-environment jsdom

import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { bankPlaceId, eventById, step, viewFor } from "../rules";
import type { Action, GameEvent, GameView, PlayerState } from "../rules";
import { describeEvent, optionLabels } from "../viewkit/describe";
import { clockSpoken, hoursPreview } from "../viewkit/hours";
import { previewNote } from "../views/town/WeekClock";
import { walletItems } from "../viewkit/hud";
import { PlaceMenu } from "../views/town/PlaceMenu";
import { TownHud } from "../views/town/TownHud";
import { at, fresh } from "./helpers";
import { devText } from "./dev-text";

afterEach(cleanup);
vi.setConfig({ testTimeout: 30_000 });

const view = (placeId: string, fields: Partial<PlayerState> = {}, hours = 60): GameView => viewFor(at(fresh(1), placeId, fields, hours), 0);

function menu(state: GameView, dispatch: (action: Action) => void = vi.fn(), events: readonly GameEvent[] = []) {
  render(<PlaceMenu state={state} events={events} dispatch={dispatch} onClose={vi.fn()} />);
  return screen.getByRole("dialog");
}

const row = (dialog: HTMLElement, op: string) => dialog.querySelector<HTMLElement>(`.pm-offer[data-op="${op}"]`)!;

describe("HUD: mão, banco e dívida separados, com rótulo escrito", () => {
  it("mostra os três valores com o nome no texto e no nome acessível", () => {
    const state = view("home", { cash: 87, bank: 340, debt: 25 });
    render(<TownHud state={state} outfit="a" cost={null} />);
    const status = document.querySelector<HTMLElement>(".town-status")!;
    const text = (status.textContent ?? "").replace(/\s+/g, " ");
    for (const label of ["Mão", "Banco", "Dívida"]) expect(text).toContain(label);
    expect(within(status).getByLabelText("Mão: 87 moedas").textContent).toBe("87");
    expect(within(status).getByLabelText("Banco: 340 moedas").textContent).toBe("340");
    expect(within(status).getByLabelText("Dívida: 25 moedas").textContent).toBe("25");
    expect(walletItems(state.player).map((item) => [item.label, item.value])).toEqual([["Mão", 87], ["Banco", 340], ["Dívida", 25]]);
  });

  it("começa com $120 em mão, nada no banco e sem dívida", () => {
    render(<TownHud state={view("home")} outfit="a" cost={null} />);
    expect(screen.getByLabelText("Mão: 120 moedas").textContent).toBe("120");
    expect(screen.getByLabelText("Banco: 0 moedas").textContent).toBe("0");
    expect(screen.getByLabelText("Dívida: 0 moedas").textContent).toBe("0");
    expect(document.querySelector('[data-effect="debt"]')).toBeNull();
  });

  it("com dívida aparece o efeito, com o valor devido", () => {
    render(<TownHud state={view("home", { debt: 60 })} outfit="a" cost={null} />);
    const effect = document.querySelector('[data-effect="debt"]')!;
    expect(effect.textContent).toContain("Em dívida");
    expect(effect.textContent).toContain("$60");
  });
});

describe("ficha do banco", () => {
  it("o menu do banco mostra a ficha com mão, banco e dívida e as quatro operações, com horas e sem taxa", () => {
    const dialog = menu(view(bankPlaceId, { cash: 50, bank: 70, debt: 30 }));
    expect(dialog.getAttribute("data-kind")).toBe("bank");
    expect(within(dialog).getByRole("heading", { name: "Banco" })).toBeTruthy();
    const wallet = within(dialog).getByLabelText("Seus recursos");
    const text = (wallet.textContent ?? "").replace(/\s+/g, " ");
    expect(text).toContain("Mão$50");
    expect(text).toContain("Banco$70");
    expect(text).toContain("Dívida$30");
    for (const op of ["deposit", "withdraw", "borrow", "repay"]) {
      const card = row(dialog, op);
      expect(card, op).toBeTruthy();
      expect(card.textContent).toContain("1 h");
      expect(card.textContent).toContain("sem taxa");
      expect(card.textContent).toContain("qualquer valor");
    }
    expect(dialog.textContent).toContain("limite de $200");
    expect(dialog.textContent).toContain("3% por semana");
  });

  it("nenhum texto de desenvolvimento chega ao jogador", () => {
    const dialog = menu(view(bankPlaceId, { cash: 50 }));
    expect(devText.test(dialog.textContent ?? "")).toBe(false);
  });

  it("depositar manda a ação com o valor digitado; o campo limpa depois de uma operação aceita", async () => {
    const user = userEvent.setup();
    const dispatch = vi.fn();
    const dialog = menu(view(bankPlaceId, { cash: 120 }), dispatch);
    const card = row(dialog, "deposit");
    await user.type(within(card).getByLabelText("Valor ($)"), "45");
    await user.click(within(card).getByRole("button", { name: /^Depositar \$45, 1 h$/ }));
    expect(dispatch).toHaveBeenCalledWith({ type: "Bank", op: "deposit", amount: 45 });
    expect((within(card).getByLabelText("Valor ($)") as HTMLInputElement).value).toBe("");
  });

  it("o botão Máx. preenche o maior valor de cada operação", async () => {
    const user = userEvent.setup();
    const dialog = menu(view(bankPlaceId, { cash: 80, bank: 300, debt: 50 }));
    const value = (op: string) => (within(row(dialog, op)).getByLabelText("Valor ($)") as HTMLInputElement).value;
    await user.click(within(row(dialog, "deposit")).getByRole("button", { name: /valor máximo, \$80/ }));
    expect(value("deposit")).toBe("80");
    await user.click(within(row(dialog, "withdraw")).getByRole("button", { name: /valor máximo, \$300/ }));
    expect(value("withdraw")).toBe("300");
    await user.click(within(row(dialog, "borrow")).getByRole("button", { name: /valor máximo, \$150/ }));
    expect(value("borrow")).toBe("150");
    await user.click(within(row(dialog, "repay")).getByRole("button", { name: /valor máximo, \$50/ }));
    expect(value("repay")).toBe("50"); // o que deve, e a mão cobre
  });

  it("valor que as regras recusam fica marcado com o motivo em texto, mas o clique chega às regras", async () => {
    const user = userEvent.setup();
    const dispatch = vi.fn();
    const dialog = menu(view(bankPlaceId, { cash: 40, bank: 10 }), dispatch);
    const deposit = row(dialog, "deposit");
    await user.type(within(deposit).getByLabelText("Valor ($)"), "41");
    expect(deposit.textContent).toContain("Falta dinheiro em mão: você tem $40.");
    const button = within(deposit).getByRole("button", { name: /Depositar \$41/ });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    await user.click(button);
    expect(dispatch).toHaveBeenCalledWith({ type: "Bank", op: "deposit", amount: 41 });
    const withdraw = row(dialog, "withdraw");
    await user.type(within(withdraw).getByLabelText("Valor ($)"), "11");
    expect(withdraw.textContent).toContain("Falta dinheiro no banco: você tem $10 guardados.");
    const borrow = row(dialog, "borrow");
    await user.type(within(borrow).getByLabelText("Valor ($)"), "201");
    expect(borrow.textContent).toContain("Esse valor passa do limite da dívida: ainda dá para pedir $200.");
    const repay = row(dialog, "repay");
    await user.type(within(repay).getByLabelText("Valor ($)"), "5");
    expect(repay.textContent).toContain("Você não tem dívida.");
  });

  it("com a dívida no limite, o painel e o motivo dizem que só dá para comprar comida e pagar a dívida", async () => {
    const user = userEvent.setup();
    const dialog = menu(view(bankPlaceId, { cash: 0, debt: 200 }));
    const borrow = row(dialog, "borrow");
    await user.type(within(borrow).getByLabelText("Valor ($)"), "1");
    expect(borrow.textContent).toContain("só dá para comprar comida e pagar a dívida no banco");
  });

  it("depois de uma operação, o menu descreve o que mudou com mão, banco e dívida", () => {
    const state = step(at(fresh(1), bankPlaceId, { cash: 120 }), { type: "Bank", op: "deposit", amount: 70 });
    const dialog = menu(viewFor(state.state, 0), vi.fn(), state.events);
    expect(within(dialog).getByRole("status").textContent).toBe("Você depositou $70 em Banco. −1 h. Mão $50, banco $70, dívida $0.");
  });
});

describe("o banco no mapa (partida completa)", () => {
  it("chegar ao banco abre a ficha, e depositar e sacar mudam o HUD pelas regras", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} animate={false} initialState={{ ...fresh(1), players: fresh(1).players.map((p, i) => (i === 0 ? { ...p, placeId: bankPlaceId } : p)) }} />);
    const open = await screen.findByRole("button", { name: "Menu de Banco" });
    await user.click(open);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Banco" })).toBeTruthy();
    await user.type(within(row(dialog, "deposit")).getByLabelText("Valor ($)"), "100");
    await act(async () => {
      await user.click(within(row(dialog, "deposit")).getByRole("button", { name: /^Depositar \$100/ }));
    });
    expect(screen.getByLabelText("Mão: 20 moedas").textContent).toBe("20");
    expect(screen.getByLabelText("Banco: 100 moedas").textContent).toBe("100");
    expect(screen.getByLabelText("Horas restantes").textContent).toBe("59 h");
    await user.type(within(row(screen.getByRole("dialog"), "withdraw")).getByLabelText("Valor ($)"), "30");
    await act(async () => {
      await user.click(within(row(screen.getByRole("dialog"), "withdraw")).getByRole("button", { name: /^Sacar \$30/ }));
    });
    expect(screen.getByLabelText("Mão: 50 moedas").textContent).toBe("50");
    expect(screen.getByLabelText("Banco: 70 moedas").textContent).toBe("70");
  });
});

describe("custo por visita na interface", () => {
  const chip = (dialog: HTMLElement, op: string) => row(dialog, op).querySelector(".pm-chip.is-time")!.textContent;

  it("antes da 1ª operação toda linha mostra 1 h; depois, grátis nesta visita", () => {
    const first = menu(view(bankPlaceId, { cash: 200, bank: 50, debt: 20 }));
    for (const op of ["deposit", "withdraw", "borrow", "repay"]) expect(chip(first, op)).toBe("1 h");
    expect(first.textContent).toContain("A primeira operação de cada visita custa 1 h");
    expect(first.textContent).toContain("Quanto mais dinheiro na mão, maior a chance de assalto");
    cleanup();
    const paid = menu(view(bankPlaceId, { cash: 200, bank: 50, debt: 20, bankVisitPaid: true }));
    for (const op of ["deposit", "withdraw", "borrow", "repay"]) expect(chip(paid, op)).toBe("grátis nesta visita");
    expect(within(row(paid, "deposit")).getByRole("button", { name: /Depositar, grátis nesta visita/ })).toBeTruthy();
  });

  it("a prévia do relógio segue o mesmo custo: 1 h na 1ª operação, grátis depois, e a caminhada de fora do banco", () => {
    const first = hoursPreview(view(bankPlaceId), { kind: "bank", op: "deposit" })!;
    expect(first).toMatchObject({ walk: 0, action: 1, total: 1, label: "Depositar" });
    const paid = hoursPreview(view(bankPlaceId, { bankVisitPaid: true }), { kind: "bank", op: "deposit" })!;
    expect(paid).toMatchObject({ walk: 0, action: 0, total: 0, fits: true });
    expect(previewNote(paid)).toBe("grátis nesta visita");
    expect(clockSpoken(60, paid)).toContain("grátis nesta visita");
    // de fora do banco a visita é nova, mesmo com a marca (que a caminhada zera)
    const away = hoursPreview(view("home", { bankVisitPaid: true }), { kind: "bank", op: "deposit" })!;
    expect(away.walk).toBeGreaterThan(0);
    expect(away.action).toBe(1);
  });

  it("o resultado da 2ª operação diz que foi grátis", () => {
    const state = at(fresh(1), bankPlaceId, { cash: 200 });
    const once = step(state, { type: "Bank", op: "deposit", amount: 50 });
    const twice = step(once.state, { type: "Bank", op: "deposit", amount: 50 });
    expect(describeEvent(once.events[0], viewFor(once.state, 0))).toContain("−1 h");
    expect(describeEvent(twice.events[0], viewFor(twice.state, 0))).toContain("Grátis nesta visita");
  });
});

describe("assalto na interface", () => {
  it("a opção diz a perda proporcional da mão e o resultado descreve o que saiu", () => {
    const def = eventById("assalto")!;
    expect(def.label).toBe("Assalto");
    expect(optionLabels(def.options[0])).toContain("−40% da mão (até $200)");
    const state = { ...fresh(1), players: fresh(1).players.map((p, i) => (i === 0 ? { ...p, pendingEvent: "assalto", cash: 150, bank: 200 } : p)) };
    const done = step(state, { type: "ChooseEvent", eventId: "assalto", optionIndex: 0 });
    const text = describeEvent(done.events[0], viewFor(done.state, 0));
    expect(text).toContain("Assalto");
    expect(text).toContain("−$60");
    expect(viewFor(done.state, 0).player).toMatchObject({ cash: 90, bank: 200 });
  });
});
