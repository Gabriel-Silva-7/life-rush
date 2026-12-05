// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { places, viewFor } from "../rules";
import type { GameView, PlayerState } from "../rules";
import { at, fresh } from "./helpers";
import { tripOptions } from "../viewkit/travel";
import { PlaceMenu } from "../views/town/PlaceMenu";
import { TownHud } from "../views/town/TownHud";
import { TripChooser } from "../views/town/TripChooser";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 30_000 });

const hud = (label: RegExp) => screen.getByLabelText(label).textContent;
const hours = () => hud(/Horas restantes/);
const money = () => hud(/Dinheiro/);
const week = () => document.querySelector(".town-status .proto-stats dd")?.textContent;
const mapButton = (label: string) => screen.findByRole("button", { name: new RegExp(`^${label}, (caminhar|local atual)`) }, { timeout: 10_000 });
const chooser = () => screen.queryByRole("group", { name: /^Como ir para/ });
const open = () => render(<App search="" seed={1} initialState={fresh(1)} animate={false} />);
const place = (id: string) => places.find((p) => p.id === id)!;

function game(placeId: string, patch: Partial<PlayerState> = {}): GameView {
  return viewFor(at(fresh(1), placeId, patch), 0);
}
const transport = (pass: number, extra: Partial<PlayerState["transport"]> = {}) => ({ car: false, ticket: false, pass, ...extra });

describe("passe de ônibus na interface", () => {
  it("o card do Terminal mostra preço, duração, equivalência em viagens e o estado", () => {
    const view = render(<PlaceMenu state={game("terminal")} events={[]} dispatch={vi.fn()} onClose={vi.fn()} />);
    const buy = screen.getByRole("button", { name: "Passe de ônibus, sem gastar horas, $48" });
    expect(buy.textContent).toBe("Comprar");
    expect(buy.getAttribute("aria-disabled")).toBeNull();
    const card = buy.closest("li")!;
    expect(within(card).getByText("$48")).toBeTruthy();
    expect(within(card).getByText("3 semanas, tarifa $0 no ônibus")).toBeTruthy();
    expect(within(card).getByText("equivale a 6 viagens de $8")).toBeTruthy();
    expect(within(card).getByText("só compensa com mais de 2 viagens por semana")).toBeTruthy();
    view.unmount();

    // ativo: semanas restantes, botão inativo com o motivo
    const active = render(<PlaceMenu state={game("terminal", { transport: transport(2) })} events={[]} dispatch={vi.fn()} onClose={vi.fn()} />);
    const on = screen.getByRole("button", { name: /Passe de ônibus.*passe ativo, 2 semanas restantes/ });
    expect(on.textContent).toBe("Passe ativo");
    expect(on.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText(/Passe ativo: 2 semanas restantes/)).toBeTruthy();
    active.unmount();

    // última semana: renovável (reinicia, não soma)
    render(<PlaceMenu state={game("terminal", { transport: transport(1) })} events={[]} dispatch={vi.fn()} onClose={vi.fn()} />);
    const renew = screen.getByRole("button", { name: "Passe de ônibus, sem gastar horas, $48" });
    expect(renew.textContent).toBe("Renovar passe");
    expect(renew.getAttribute("aria-disabled")).toBeNull();
    expect(screen.getByText(/última semana de validade. Renovar reinicia a duração para 3 semanas \(nunca soma\)/)).toBeTruthy();
  });

  it("o HUD mostra o passe com as semanas restantes só enquanto ele existe", () => {
    const none = render(<TownHud state={game("home")} outfit="a" cost={null} />);
    expect(screen.queryByLabelText(/Passe de ônibus ativo/)).toBeNull();
    none.unmount();
    render(<TownHud state={game("home", { transport: transport(2) })} outfit="a" cost={null} />);
    expect(screen.getByLabelText("Passe de ônibus ativo: tarifa $0, 2 semanas restantes")).toBeTruthy();
  });

  it("a folha de escolha mostra \"Passe ativo, $0\" e o botão de confirmação diz isso", () => {
    const state = game("home", { transport: transport(3, { ticket: true }) });
    render(
      <TripChooser
        placeName="Terminal"
        trip={tripOptions(state, place("home"), place("terminal"))}
        mode="bus"
        onMode={vi.fn()}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        sleepActive={false}
        sheet={false}
      />,
    );
    expect(screen.getByText("2 h · Passe ativo, $0")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ir para Terminal, de ônibus, com passe ativo, tarifa zero, 2 horas" }).textContent).toBe("Ir de ônibus · passe ativo, $0 · 2 h");
  });

  it("comprar o passe (uma vez), usar duas viagens sem nova cobrança e virar a semana; selecionar, trocar e cancelar não cobram", async () => {
    const user = userEvent.setup();
    open();
    // ida a pé ao Terminal (3 h) e compra explícita do passe
    await user.click(await mapButton("Terminal"));
    await user.click(within(chooser()!).getByRole("button", { name: "Ir para Terminal, 3 h" }));
    expect(hours()).toBe("57 h");
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Passe de ônibus, sem gastar horas, $48" }));
    expect(money()).toBe("72");
    expect(hours()).toBe("57 h"); // não gasta horas
    expect(screen.getByLabelText("Passe de ônibus ativo: tarifa $0, 3 semanas restantes")).toBeTruthy();
    // uma única compra por confirmação: o segundo clique é recusado, sem cobrar
    await user.click(within(dialog).getByRole("button", { name: /passe ativo, 3 semanas restantes/ }));
    expect(money()).toBe("72");
    await user.click(within(dialog).getByRole("button", { name: "Voltar ao mapa" }));

    // prévia: selecionar, trocar de modo e cancelar não cobram nada
    await user.click(await mapButton("Apartamento")); // 3 h a pé
    const box = chooser()!;
    expect(within(box).getByText("2 h · Passe ativo, $0")).toBeTruthy();
    await user.click(within(box).getByRole("radio", { name: /Ônibus/ }));
    await user.click(within(box).getByRole("radio", { name: /A pé/ }));
    await user.click(within(box).getByRole("radio", { name: /Ônibus/ }));
    expect(money()).toBe("72");
    expect(hours()).toBe("57 h");
    await user.click(within(box).getByRole("button", { name: "Cancelar" }));
    expect(money()).toBe("72");
    expect(hours()).toBe("57 h");

    // duas viagens de ônibus com o passe: $0 e −1 h cada
    await user.click(await mapButton("Apartamento"));
    await user.click(within(chooser()!).getByRole("radio", { name: /Ônibus/ }));
    await user.click(screen.getByRole("button", { name: /^Ir para Apartamento, de ônibus, com passe ativo/ }));
    expect(money()).toBe("72");
    expect(hours()).toBe("55 h");
    await user.keyboard("{Escape}");
    await user.click(await mapButton("Terminal"));
    await user.click(within(chooser()!).getByRole("radio", { name: /Ônibus/ }));
    await user.click(screen.getByRole("button", { name: /^Ir para Terminal, de ônibus, com passe ativo/ }));
    expect(money()).toBe("72");
    expect(hours()).toBe("53 h");
    expect(screen.getByLabelText("Passe de ônibus ativo: tarifa $0, 3 semanas restantes")).toBeTruthy(); // usar não gasta semana

    // virar a semana gasta uma semana de validade
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Encerrar semana" }));
    expect(week()).toBe("2");
    expect(screen.getByLabelText("Passe de ônibus ativo: tarifa $0, 2 semanas restantes")).toBeTruthy();
    expect(money()).toBe("72");
  });

  it("toque e teclado: selecionar um destino com passe ativo não cobra; só a confirmação anda", async () => {
    open();
    const hit = await mapButton("Terminal");
    fireEvent.pointerDown(hit, { pointerType: "touch" });
    fireEvent.click(hit);
    expect(chooser()).toBeTruthy();
    expect(money()).toBe("120");
    expect(hours()).toBe("60 h");
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(chooser()).toBeNull();
    expect(money()).toBe("120");
    expect(hours()).toBe("60 h");
  });
});
