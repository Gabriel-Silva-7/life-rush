// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { at, fresh } from "./helpers";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 30_000 });

const mapButton = (label: string) => screen.findByRole("button", { name: new RegExp(`^${label}, (?:[^,]+, )?(caminhar|local atual)`) }, { timeout: 10_000 });
const hours = () => screen.getByLabelText(/Horas restantes/).textContent;
const banner = () => document.querySelector(".town-banner")?.getAttribute("data-state");
const pawnLayer = () => document.querySelector(".town-pawn")!;
const vehicle = () => document.querySelector(".town-vehicle");
const lift = () => document.querySelector(".town-lift");
const hasMenu = () => document.querySelector("[role=dialog]") !== null;
const withCar = () => at(fresh(1), "home", { transport: { car: true, ticket: false, pass: 0 } });
const reduceMotion = () => vi.stubGlobal("matchMedia", (query: string) => ({ matches: /reduce/.test(query), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));

describe("viagem de ônibus ou de carro: o boneco vira o veículo", () => {
  it("ônibus: o veículo segue a rota no lugar do boneco e o boneco volta ao chegar", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} initialState={fresh(1)} animate />);
    expect(vehicle()).toBeNull();
    await user.click(await mapButton("Terminal"));
    await user.click(within(screen.getByRole("group", { name: /^Como ir para/ })).getByRole("radio", { name: /Ônibus/ }));
    await user.click(screen.getByRole("button", { name: /^Confirmar e ir para Terminal, de ônibus/ }));
    expect(banner()).toBe("walking");
    expect(vehicle()?.getAttribute("data-vehicle")).toBe("bus");
    expect(vehicle()?.querySelector('[data-sprite="bus"]')).not.toBeNull();
    expect(pawnLayer().getAttribute("data-moving")).toBe("bus");
    expect(pawnLayer().querySelector('[data-character="boneco"]')?.parentElement?.getAttribute("data-hidden")).toBe("true");
    expect(document.querySelector(".town-banner-kicker")?.textContent).toBe("De ônibus para");
    expect(hours()).toBe("58 h"); // o custo é o das regras: 2 h de ônibus
    await waitFor(() => expect(banner()).not.toBe("walking"), { timeout: 15_000 });
    expect(vehicle()).toBeNull();
    expect(pawnLayer().querySelector("[data-hidden]")).toBeNull();
    expect(pawnLayer().getAttribute("data-moving")).toBeNull();
  });

  it("carro: aparece o carro, e não o ônibus", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} initialState={withCar()} animate />);
    await user.click(await mapButton("Terminal"));
    await user.click(within(screen.getByRole("group", { name: /^Como ir para/ })).getByRole("radio", { name: /Carro/ }));
    await user.click(screen.getByRole("button", { name: /^Ir para Terminal, de carro/ }));
    expect(vehicle()?.getAttribute("data-vehicle")).toBe("car");
    expect(vehicle()?.querySelector('[data-sprite="bus"]')).toBeNull();
    expect(hours()).toBe("59 h");
    await waitFor(() => expect(vehicle()).toBeNull(), { timeout: 15_000 });
  });

  it("a pé segue como sempre: o boneco anda e nenhum veículo aparece", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} initialState={fresh(1)} animate />);
    await user.click(await mapButton("Mercado"));
    expect(banner()).toBe("walking");
    expect(vehicle()).toBeNull();
    expect(lift()).toBeNull();
    expect(pawnLayer().querySelector("[data-hidden]")).toBeNull();
    expect(document.querySelector(".town-banner-kicker")?.textContent).toBe("Caminhando para");
  });

  it("movimento reduzido: o veículo só aparece (sem deslizar) e por pouco tempo", async () => {
    reduceMotion();
    const user = userEvent.setup();
    render(<App search="" seed={1} initialState={fresh(1)} animate />);
    await user.click(await mapButton("Terminal"));
    await user.click(within(screen.getByRole("group", { name: /^Como ir para/ })).getByRole("radio", { name: /Ônibus/ }));
    const started = Date.now();
    await user.click(screen.getByRole("button", { name: /^Confirmar e ir para Terminal, de ônibus/ }));
    const bus = vehicle()!;
    expect(bus).not.toBeNull();
    // Parado na chegada: a posição é a da porta do Terminal, sem inclinação.
    expect(bus.getAttribute("transform")).toBe("translate(1150.00 294.00)");
    expect(bus.firstElementChild?.getAttribute("transform")).toBe("rotate(0.00) scale(1 1)");
    await waitFor(() => expect(vehicle()).toBeNull(), { timeout: 5_000 });
    expect(Date.now() - started).toBeLessThan(3_000);
  });
});

describe("mesmo prédio: subir e descer, sem rua", () => {
  it("apartamento → cobertura: cabine curta na torre, 0 h, sem veículo nem caminhada pela rua", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} initialState={fresh(1)} animate />);
    const hit = await mapButton("Cobertura");
    expect(hit.getAttribute("aria-label")).toMatch(/mesmo prédio/);
    await user.click(hit);
    expect(lift()).not.toBeNull();
    expect(vehicle()).toBeNull();
    expect(pawnLayer().getAttribute("data-moving")).toBe("lift");
    expect(document.querySelector(".town-banner-kicker")?.textContent).toBe("No elevador para");
    expect(hours()).toBe("60 h");
    await waitFor(() => expect(lift()).toBeNull(), { timeout: 5_000 });
    expect(document.querySelector(".town")?.getAttribute("data-place")).toBe("cobertura");
    // Sem selo de custo ("−0 h") depois de subir.
    expect(document.querySelector(".proto-cost")).toBeNull();
  });

  it("não aparece a escolha de ônibus ou carro dentro do prédio, mesmo com carro", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} initialState={withCar()} animate={false} />);
    await user.click(await mapButton("Cobertura"));
    expect(screen.queryByRole("group", { name: /^Como ir para/ })).toBeNull();
    expect(hours()).toBe("60 h");
  });
});

describe("sem andar à toa", () => {
  it("clicar no lugar onde já está só abre o menu: nada de caminhada, nem custo", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} initialState={fresh(1)} animate />);
    await user.click(await mapButton("Apartamento"));
    expect(banner()).not.toBe("walking");
    expect(hasMenu()).toBe(true);
    expect(hours()).toBe("60 h");
    expect(vehicle()).toBeNull();
    expect(lift()).toBeNull();
  });

  it("no toque, tocar no lugar onde já está também abre o menu (não fica só selecionado)", async () => {
    render(<App search="" seed={1} initialState={fresh(1)} animate />);
    const hit = await mapButton("Apartamento");
    fireEvent.pointerDown(hit, { pointerType: "touch" });
    fireEvent.click(hit);
    expect(hasMenu()).toBe(true);
    expect(banner()).not.toBe("walking");
    expect(hours()).toBe("60 h");
  });

  it("fazer uma ação no lugar onde já está não anda nem muda de lugar", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} initialState={fresh(1)} animate />);
    await user.click(await mapButton("Apartamento"));
    const rest = within(document.querySelector<HTMLElement>("[role=dialog]")!).getAllByRole("button").find((b) => /Descansar/.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
    expect(rest).toBeTruthy();
    await user.click(rest!);
    expect(banner()).not.toBe("walking");
    expect(vehicle()).toBeNull();
    expect(document.querySelector(".town")?.getAttribute("data-place")).toBe("home");
  });
});
