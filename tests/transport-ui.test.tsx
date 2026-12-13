// @vitest-environment jsdom

import { weekLeft } from "./ui";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { mapButton, renderTown } from "./town-ui";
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
const hours = () => weekLeft();
const money = () => hud(/^Mão:/);
const chooser = () => screen.queryByRole("group", { name: /^Como ir para/ });
const open = () => renderTown(<App search="" seed={1} initialState={fresh(1)} animate={false} />);
const place = (id: string) => places.find((p) => p.id === id)!;

/** Projeção do humano (`viewFor`) com o jogador num lugar, com campos e horas opcionais. */
function game(placeId: string, patch: Partial<PlayerState> = {}, hoursLeft?: number): GameView {
  return viewFor(at(fresh(1), placeId, patch, hoursLeft ?? 60), 0);
}

describe("escolha de viagem na cidade padrão", () => {
  it("começa a pé: Padaria (1 h) e Mercado (2 h) seguem o atalho direto, sem escolha nem custo extra", async () => {
    const user = userEvent.setup({ delay: null });
    await open();
    expect(money()).toBe("120");
    await user.click(mapButton("Mercado"));
    expect(chooser()).toBeNull();
    expect(hours()).toBe("29 h");
    expect(money()).toBe("120");
  });

  it("trecho longo: selecionar e trocar de modo nunca cobram; mostra modo, tempo e tarifa antes da confirmação", async () => {
    const user = userEvent.setup({ delay: null });
    await open();
    await user.click(mapButton("Terminal"));
    const box = chooser()!;
    expect(box).toBeTruthy();
    // nada foi cobrado só por selecionar
    expect(hours()).toBe("30 h");
    expect(money()).toBe("120");
    expect(document.querySelector(".town")?.getAttribute("data-place")).toBe("home");

    // três modos à vista, a pé marcado por padrão; o carro (que não existe) fica inativo com o motivo em texto
    const radios = within(box).getAllByRole("radio") as HTMLInputElement[];
    expect(radios.map((r) => [r.value, r.checked, r.disabled])).toEqual([
      ["foot", true, false],
      ["bus", false, false],
      ["car", false, true],
    ]);
    expect(within(box).getByText("grátis")).toBeTruthy();
    expect(within(box).getByText("encurta o caminho · $8")).toBeTruthy();
    expect(within(box).getByText("Você ainda não tem carro: compre na Revenda de carros.")).toBeTruthy();
    expect(within(box).getByText("o ônibus encurta o caminho")).toBeTruthy();
    expect(within(box).getByRole("button", { name: "Ir para Terminal" }).textContent).toBe("Ir a pé");

    // trocar para ônibus: o botão passa a dizer preço e tempo; continua sem cobrar
    await user.click(within(box).getByRole("radio", { name: /Ônibus/ }));
    const pay = within(box).getByRole("button", { name: /^Confirmar e ir para Terminal, de ônibus, 8 moedas, encurta o caminho/ });
    expect(pay.textContent).toBe("Pagar $8 e ir de ônibus");
    expect(hours()).toBe("30 h");
    expect(money()).toBe("120");
    // voltar a pé e trocar de novo também não cobra
    await user.click(within(box).getByRole("radio", { name: /A pé/ }));
    await user.click(within(box).getByRole("radio", { name: /Ônibus/ }));
    expect(hours()).toBe("30 h");
    expect(money()).toBe("120");

    // só a confirmação cobra, uma vez, exatamente o que foi mostrado
    await user.click(pay);
    expect(hours()).toBe("29 h");
    expect(money()).toBe("112");
    expect(chooser()).toBeNull();
    expect(document.querySelector(".town")?.getAttribute("data-place")).toBe("terminal");
    expect(screen.getByRole("dialog").textContent).toMatch(/Terminal/);
  });

  it("cancelar (botão ou Escape) não cobra e devolve o foco ao destino", async () => {
    const user = userEvent.setup({ delay: null });
    await open();
    const hit = mapButton("Terminal");
    await user.click(hit);
    await user.click(within(chooser()!).getByRole("button", { name: "Cancelar" }));
    expect(chooser()).toBeNull();
    expect(hours()).toBe("30 h");
    expect(money()).toBe("120");
    expect(document.activeElement).toBe(hit);

    await user.click(hit);
    expect(chooser()).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(chooser()).toBeNull();
    expect(hours()).toBe("30 h");
    expect(money()).toBe("120");
  });

  it("teclado: Enter no destino abre a escolha com o foco na confirmação; Enter de novo vai a pé (padrão)", async () => {
    const user = userEvent.setup({ delay: null });
    await open();
    const hit = mapButton("Terminal");
    act(() => hit.focus());
    await user.keyboard("{Enter}");
    const go = within(chooser()!).getByRole("button", { name: "Ir para Terminal" });
    expect(document.activeElement).toBe(go);
    expect(hours()).toBe("30 h");
    await user.keyboard("{Enter}");
    expect(hours()).toBe("28 h");
    expect(money()).toBe("120");
  });

  it("toque: o primeiro toque seleciona e abre a escolha; nada é cobrado até confirmar", async () => {
    await open();
    const hit = mapButton("Terminal");
    fireEvent.pointerDown(hit, { pointerType: "touch" });
    fireEvent.click(hit);
    expect(chooser()).toBeTruthy();
    expect(document.querySelector(".town-banner h2")?.textContent).toBe("Terminal");
    expect(hours()).toBe("30 h");
    fireEvent.pointerDown(hit, { pointerType: "touch" });
    fireEvent.click(hit); // segundo toque no mesmo prédio não caminha
    expect(hours()).toBe("30 h");
    fireEvent.click(screen.getByRole("radio", { name: /Ônibus/ }));
    expect(money()).toBe("120");
    fireEvent.click(screen.getByRole("button", { name: /^Confirmar e ir para Terminal/ }));
    expect(hours()).toBe("29 h");
    expect(money()).toBe("112");
  });

  it("lista de Destinos: trecho longo seleciona o destino no mapa (sem cobrar); trecho curto caminha direto", async () => {
    const user = userEvent.setup({ delay: null });
    await open();
    mapButton("Apartamento");
    await user.click(screen.getByRole("button", { name: "Destinos" }));
    await user.click(within(screen.getByRole("dialog", { name: "Destinos" })).getByRole("button", { name: /^Terminal/ }));
    expect(screen.queryByRole("dialog", { name: "Destinos" })).toBeNull();
    expect(chooser()).toBeTruthy();
    expect(hours()).toBe("30 h");
    expect(money()).toBe("120");
    await user.click(within(chooser()!).getByRole("button", { name: "Cancelar" }));

    await user.click(screen.getByRole("button", { name: "Destinos" }));
    await user.click(within(screen.getByRole("dialog", { name: "Destinos" })).getByRole("button", { name: /^Mercado/ }));
    expect(chooser()).toBeNull();
    expect(hours()).toBe("29 h");
  });

  it.each([
    ["rain", null, "evita a demora da chuva a pé"],
    ["normal", "mare_vento", "evita o atraso a pé anunciado na Gazeta"],
  ] as const)("explica por que o carro aparece no trecho curto (%s, %s)", async (weather, news, reason) => {
    const user = userEvent.setup({ delay: null });
    const game = at({ ...fresh(1), weather, news }, "home", { transport: { car: true, ticket: false, pass: 0 } });
    await renderTown(<App search="" seed={1} initialState={game} animate={false} />);
    await user.click(mapButton("Mercado"));
    const car = within(chooser()!).getByRole<HTMLInputElement>("radio", { name: /^Carro/ });
    expect(car.disabled).toBe(false);
    expect(document.getElementById(car.getAttribute("aria-describedby")!)?.textContent)
      .toBe(`Trecho curto. O carro não encurta o caminho, mas ${reason}.`);
  });

  it("comprar o bilhete no Terminal (mesmo valor), usá-lo uma vez e depois pagar ao confirmar", async () => {
    const user = userEvent.setup({ delay: null });
    await open();
    await user.click(mapButton("Terminal"));
    await user.click(within(chooser()!).getByRole("button", { name: "Ir para Terminal" })); // a pé: 3 h
    const dialog = screen.getByRole("dialog");
    const buy = within(dialog).getByRole("button", { name: "Bilhete unitário de ônibus, $8" });
    await user.click(buy);
    expect(money()).toBe("112");
    expect(hours()).toBe("28 h"); // o bilhete não gasta horas
    expect(screen.getByLabelText("Bilhete de ônibus guardado para a próxima viagem")).toBeTruthy();
    // um por vez: o botão fica como “guardado” e comprar de novo não cobra
    await user.click(within(dialog).getByRole("button", { name: /bilhete já guardado/ }));
    expect(money()).toBe("112");
    await user.click(within(dialog).getByRole("button", { name: "Voltar ao mapa" }));

    await user.click(mapButton("Apartamento")); // 2 h a pé; com o bilhete o ônibus custa 1 h e nada de dinheiro
    const box = chooser()!;
    expect(within(box).getByText("encurta o caminho · bilhete pré-pago")).toBeTruthy();
    await user.click(within(box).getByRole("radio", { name: /Ônibus/ }));
    expect(within(box).getByRole("button", { name: /^Confirmar e ir para Apartamento, de ônibus, com o bilhete pendente, encurta o caminho$/ }).textContent).toBe("Ir de ônibus · bilhete");
    expect(money()).toBe("112");
    await user.click(within(box).getByRole("button", { name: /^Confirmar e ir para Apartamento, de ônibus/ }));
    expect(money()).toBe("112"); // o bilhete pagou: nenhuma tarifa
    expect(hours()).toBe("27 h");
    expect(screen.queryByLabelText("Bilhete de ônibus guardado para a próxima viagem")).toBeNull();

    // sem bilhete, a próxima viagem longa paga a tarifa ao confirmar
    await user.keyboard("{Escape}");
    await user.click(mapButton("Terminal"));
    expect(within(chooser()!).getByText("encurta o caminho · $8")).toBeTruthy();
  });
});

describe("escolha de viagem: motivos em texto e vantagem", () => {
  const from = place("home");
  const to = place("terminal");

  const renderChooser = (state: GameView, sleepActive = false) =>
    render(
      <TripChooser
        placeName="Terminal"
        trip={tripOptions(state, from, to)}
        mode="foot"
        onMode={vi.fn()}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        sleepActive={sleepActive}
        sheet={false}
      />,
    );

  it("saldo insuficiente: o ônibus fica inativo com o motivo e a pé continua disponível", () => {
    const state = game("home", { cash: 6 });
    const trip = tripOptions(state, from, to);
    expect(trip.alternatives).toBe(false); // só a pé é útil: vale o atalho de sempre
    renderChooser(state);
    const bus = screen.getByRole("radio", { name: /Ônibus/ }) as HTMLInputElement;
    expect(bus.disabled).toBe(true);
    expect(screen.getByText("Falta dinheiro em mão: faltam $2 para a tarifa ($8).")).toBeTruthy();
    expect((screen.getByRole("radio", { name: /A pé/ }) as HTMLInputElement).disabled).toBe(false);
  });

  it("ausência de vantagem: o carro numa viagem de 1 h fica inativo com o motivo; o ônibus numa de 1 h também", () => {
    const state = game("home", { transport: { car: true, ticket: false, pass: 0 } });
    const padaria = tripOptions(state, from, place("padaria"));
    expect(padaria.alternatives).toBe(false);
    expect(padaria.options.find((o) => o.mode === "car")).toMatchObject({ actionable: false, reason: "Trecho curto. O carro não poupa tempo aqui." });
    const mercado = tripOptions(state, from, place("mercado"));
    expect(mercado.options.find((o) => o.mode === "bus")).toMatchObject({ actionable: false, reason: "O ônibus não serve este trecho." });
    expect(mercado.options.find((o) => o.mode === "car")).toMatchObject({ actionable: false });
    expect(mercado.alternatives).toBe(false);
    // no trecho de 2 h (Terminal), ônibus e carro valem
    const terminal = tripOptions(state, from, to);
    expect(terminal.options.find((o) => o.mode === "bus")).toMatchObject({ actionable: true });
    expect(terminal.alternatives).toBe(true);
  });

  it("com carro: a pé 2 h, ônibus 1 h, carro 1 h sem tarifa; o carro empata em horas e não paga tarifa", () => {
    const state = game("home", { transport: { car: true, ticket: false, pass: 0 } });
    const { options } = tripOptions(state, from, to);
    expect(options.map((o) => [o.mode, o.quote.hours, o.quote.fare, o.actionable])).toEqual([
      ["foot", 2, 0, true],
      ["bus", 1, 8, true],
      ["car", 1, 0, true],
    ]);
    renderChooser(state);
    expect(screen.getByText("encurta o caminho · grátis")).toBeTruthy();
    expect(screen.getByText("o carro encurta o caminho")).toBeTruthy();
  });

  it("com sono: mostra a regra e a economia de carga (Terminal: carro mantém a carga que a pé gastaria)", () => {
    const state = game("home", { restBonus: { level: "simple", charges: 2 }, transport: { car: true, ticket: false, pass: 0 } });
    const terminal = tripOptions(state, from, to);
    const [foot, , car] = terminal.options;
    expect([foot.quote.hours, foot.quote.sleepSaved, car.quote.hours, car.quote.sleepSaved]).toEqual([1, 1, 1, 0]);
    expect(car.perk).toBe("poupa a carga do sono");
    renderChooser(state, true);
    expect(screen.getByText(/Regra do sono: depois de dormir numa cama, o sono encurta algumas viagens/)).toBeTruthy();
  });
});

describe("Terminal, Revenda e HUD", () => {
  it("o Terminal vende o bilhete (sem gastar horas) e a Revenda vende o carro, inacessível com o saldo inicial", () => {
    const terminal = render(<PlaceMenu state={game("terminal")} events={[]} dispatch={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Bilhete unitário de ônibus, $8" })).toBeTruthy();
    expect(screen.queryByText("Visita sem ação.")).toBeNull();
    terminal.unmount();

    render(<PlaceMenu state={game("revenda")} events={[]} dispatch={vi.fn()} onClose={vi.fn()} />);
    const buy = screen.getByRole("button", { name: "Carro simples, $240" });
    expect(buy.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("Falta dinheiro em mão: faltam $120.")).toBeTruthy();
    expect(screen.getByText("ainda não tem")).toBeTruthy();
  });

  it("a Revenda libera a compra com saldo e mostra o carro como já comprado depois", () => {
    const rich = render(<PlaceMenu state={game("revenda", { cash: 300 })} events={[]} dispatch={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Carro simples, $240" }).getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Prévia: Carro simples" }));
    expect(screen.getByText(/Encurta as viagens longas, de graça; nas curtas, não poupa tempo/)).toBeTruthy();
    const about = document.querySelector(".pm-about")?.textContent ?? "";
    expect(about).toMatch(/encurta as viagens longas/);
    expect(about).not.toMatch(/todas as suas viagens/);
    rich.unmount();
    render(<PlaceMenu state={game("revenda", { cash: 300, transport: { car: true, ticket: false, pass: 0 } })} events={[]} dispatch={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Carro simples.*já comprado/ }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("O carro é seu. Encurta as viagens longas, de graça. Nas curtas, não poupa tempo.")).toBeTruthy();
  });

  it("o retorno visível da compra explica o que o carro faz nos trechos longos e curtos", async () => {
    const user = userEvent.setup({ delay: null });
    const initial = at(fresh(1), "revenda", { cash: 300 });
    await renderTown(<App search="" seed={1} initialState={initial} animate={false} />);
    await user.click(mapButton("Revenda de carros"));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Carro simples, $240" }));
    const feedback = within(dialog).getByText(/Você comprou o carro simples. Encurta as viagens longas, de graça. Nas curtas, não poupa tempo./);
    expect(feedback.classList.contains("sr-only")).toBe(false);
  });

  it("o HUD só mostra carro e bilhete quando o jogador os tem", () => {
    const none = render(<TownHud state={game("home")} outfit="a" cost={null} />);
    expect(screen.queryByLabelText(/Você tem um carro/)).toBeNull();
    expect(screen.queryByLabelText(/Bilhete de ônibus guardado/)).toBeNull();
    none.unmount();
    render(<TownHud state={game("home", { transport: { car: true, ticket: true, pass: 0 } })} outfit="a" cost={null} />);
    expect(screen.getByLabelText("Você tem um carro. Encurta as viagens longas, de graça. Nas curtas, não poupa tempo.")).toBeTruthy();
    expect(screen.getByText("Carro · encurta só viagens longas")).toBeTruthy();
    expect(screen.getByLabelText(/Bilhete de ônibus guardado/)).toBeTruthy();
  });
});
