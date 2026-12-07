// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { App } from "../src/App";
import { seatsOfKinds, viewFor } from "../rules";
import type { GameState } from "../rules";
import { hoursPreview } from "../viewkit/hours";
import { HudDock } from "../views/town/hud/HudDock";
import { at, fresh } from "./helpers";
import { chooseFirstEvent, endWeek } from "./ui";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 30_000 });

const hours = () => screen.getByLabelText("Horas restantes").textContent;
// O relógio da semana fica no canto de baixo, à direita (doca do “Encerrar semana”).
const hudClock = () => document.querySelector<HTMLElement>(".town-end-dock .week-clock")!;
const hudFace = () => within(hudClock()).getByRole("img");
const slice = (root: ParentNode, kind: string) => root.querySelector<SVGPathElement>(`[data-slice="${kind}"]`);
const sliceHours = (root: ParentNode, kind: string) => Number(slice(root, kind)?.getAttribute("data-hours") ?? 0);
const note = () => document.querySelector(".town-end-dock .wc-note")?.textContent ?? null;
const mapButton = (label: string) => screen.findByRole("button", { name: new RegExp(`^${label}, (?:[^,]+, )?(caminhar|local atual)`) }, { timeout: 10_000 });
const dialog = () => screen.getByRole("dialog");
const open = (state: GameState = fresh(1)) => render(<App search="" seed={1} initialState={state} animate={false} />);
const touch = (el: Element) => {
  fireEvent.pointerDown(el, { pointerType: "touch" });
  fireEvent.click(el);
};

/** Abre o menu do lugar atual (o jogador já começa nele). */
async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /^Menu de / }));
  return dialog();
}

describe("relógio da semana no HUD", () => {
  it("troca o número de horas por um relógio, com texto alternativo das horas restantes", () => {
    open();
    expect(document.querySelector(".town-hours-bar")).toBeNull();
    expect(hudFace().getAttribute("aria-label")).toBe("Restam 60 de 60 horas da semana.");
    // a semana cheia é toda de horas que restam
    expect(sliceHours(hudClock(), "left")).toBe(60);
    expect(slice(hudClock(), "spent")).toBeNull();
    // o número fica só no miolo do relógio
    expect(hours()).toBe("60 h");
    expect(hudClock().querySelector(".wc-num")?.textContent).toBe("60 h");
  });

  it("as horas gastas e as que restam seguem o estado", () => {
    open(at(fresh(1), "home", {}, 41));
    expect(hudFace().getAttribute("aria-label")).toBe("Restam 41 de 60 horas da semana.");
    expect(sliceHours(hudClock(), "spent")).toBe(19);
    expect(sliceHours(hudClock(), "left")).toBe(41);
    expect(hours()).toBe("41 h");
  });

  it("sem prévia não há etiqueta nem fatias de prévia", () => {
    open();
    expect(note()).toBeNull();
    expect(slice(hudClock(), "walk")).toBeNull();
    expect(slice(hudClock(), "action")).toBeNull();
    expect(hudClock().getAttribute("data-preview")).toBeNull();
  });

  it("o relógio é só leitura: nada nele despacha jogada", async () => {
    const user = userEvent.setup();
    open();
    await user.click(hudFace());
    expect(hours()).toBe("60 h");
  });
});

describe("prévia ao passar o mouse, focar ou tocar num destino", () => {
  it("mouse: a fatia da caminhada aparece no relógio e some ao sair", async () => {
    const user = userEvent.setup();
    open();
    const mercado = await mapButton("Mercado");
    await user.hover(mercado);
    expect(hudClock().getAttribute("data-preview")).toBe("trip");
    expect(hudClock().getAttribute("data-fit")).toBe("ok");
    expect(sliceHours(hudClock(), "walk")).toBe(2);
    expect(sliceHours(hudClock(), "left")).toBe(58);
    expect(hudFace().getAttribute("aria-label")).toBe("Restam 60 de 60 horas da semana. Prévia de Ir para Mercado: consome 2 horas; sobrariam 58 horas.");
    expect(note()).toBe("−2 h");
    // o número continua sendo as horas que restam: a prévia não o altera
    expect(hours()).toBe("60 h");

    await user.unhover(mercado);
    expect(slice(hudClock(), "walk")).toBeNull();
    expect(note()).toBeNull();
    expect(hudFace().getAttribute("aria-label")).toBe("Restam 60 de 60 horas da semana.");
  });

  it("a prévia começa onde as horas gastas acabam", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "home", {}, 40));
    await user.hover(await mapButton("Mercado"));
    const kinds = [...hudClock().querySelectorAll("[data-slice]")].map((el) => [el.getAttribute("data-slice"), el.getAttribute("data-hours")]);
    expect(kinds).toEqual([
      ["spent", "20"],
      ["walk", "2"],
      ["left", "38"],
    ]);
  });

  it("teclado: focar o destino mostra a prévia, e tirar o foco a apaga", async () => {
    open();
    const mercado = await mapButton("Mercado");
    act(() => mercado.focus());
    expect(sliceHours(hudClock(), "walk")).toBe(2);
    expect(hudFace().getAttribute("aria-label")).toContain("Prévia de Ir para Mercado");
    act(() => mercado.blur());
    expect(slice(hudClock(), "walk")).toBeNull();
  });

  it("toque: o primeiro toque seleciona o destino e a prévia fica no relógio até caminhar; nada é cobrado", async () => {
    open();
    const mercado = await mapButton("Mercado");
    touch(mercado);
    expect(hours()).toBe("60 h");
    expect(sliceHours(hudClock(), "walk")).toBe(2);
    expect(note()).toBe("−2 h");
    fireEvent.click(screen.getByRole("button", { name: "Ir para Mercado, 2 h" }));
    expect(hours()).toBe("58 h");
  });

  it("a prévia usa a cotação do motor: chuva e bônus de sono entram na conta", async () => {
    const user = userEvent.setup();
    const rain: GameState = { ...at(fresh(1), "home", { restBonus: { level: "simple", charges: 2 } }), weather: "rain" };
    open(rain);
    await user.hover(await mapButton("Universidade"));
    // 3 h de base + 1 h de chuva − 1 h do sono = 3 h
    expect(sliceHours(hudClock(), "walk")).toBe(3);
    const real = hoursPreview(viewFor(rain, 0), { kind: "trip", to: "universidade" });
    expect(real?.total).toBe(3);
  });
});

describe("prévia ao passar o mouse, focar ou tocar numa ação", () => {
  it("passar o mouse numa ação mostra a fatia dela no relógio do menu e no HUD; sair apaga", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 20));
    const menu = await openMenu(user);
    const study = within(menu).getByRole("button", { name: /, 4 h, \$20$/ });
    await user.hover(study);
    const menuClock = menu.querySelector<HTMLElement>(".week-clock")!;
    expect(sliceHours(menuClock, "action")).toBe(4);
    expect(sliceHours(menuClock, "walk")).toBe(0);
    expect(sliceHours(menuClock, "left")).toBe(16);
    expect(menu.querySelector(".pm-hours-note")?.textContent).toBe("−4 h");
    expect(sliceHours(hudClock(), "action")).toBe(4);
    expect(within(menuClock).getByRole("img").getAttribute("aria-label")).toMatch(/^Restam 20 de 60 horas da semana\. Prévia de .+: consome 4 horas; sobrariam 16 horas\.$/);

    await user.unhover(study);
    expect(slice(menuClock, "action")).toBeNull();
    expect(menu.querySelector(".wc-note")).toBeNull();
    expect(menu.querySelector(".pm-hours-note")?.textContent).toBe("Restam 20 de 60 h da semana");
  });

  it("foco por teclado também mostra a prévia da ação", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 20));
    const menu = await openMenu(user);
    const study = within(menu).getByRole("button", { name: /, 4 h, \$20$/ });
    act(() => study.focus());
    expect(sliceHours(menu.querySelector<HTMLElement>(".week-clock")!, "action")).toBe(4);
    act(() => study.blur());
    expect(slice(menu.querySelector<HTMLElement>(".week-clock")!, "action")).toBeNull();
  });

  it("a prévia acompanha o estado: depois de fazer a ação, a próxima vez já vem com as horas novas", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 20));
    const menu = await openMenu(user);
    const study = within(menu).getByRole("button", { name: /, 4 h, \$20$/ });
    await user.click(study); // o mouse continua em cima do botão
    expect(hours()).toBe("16 h");
    expect(hudFace().getAttribute("aria-label")).toMatch(/^Restam 16 de 60 horas da semana\. Prévia de .+: consome 4 horas; sobrariam 12 horas\.$/);
    expect(hours()).toBe("16 h");
  });

  it("toque: o primeiro toque só mostra a prévia (e arma o botão); o segundo confirma", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 20));
    const menu = await openMenu(user);
    const study = within(menu).getByRole("button", { name: /, 4 h, \$20$/ });
    touch(study);
    expect(hours()).toBe("20 h");
    expect(sliceHours(menu.querySelector<HTMLElement>(".week-clock")!, "action")).toBe(4);
    const armed = within(menu).getByRole("button", { name: /^Confirmar: .*, 4 h, \$20$/ });
    expect(armed.getAttribute("data-armed")).toBe("true");
    expect(armed.textContent).toBe("Confirmar");

    touch(armed);
    expect(hours()).toBe("16 h");
    expect(within(menu).queryByRole("button", { name: /^Confirmar:/ })).toBeNull();
  });

  it("toque: tocar fora dos botões desarma a confirmação pendente", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 20));
    const menu = await openMenu(user);
    touch(within(menu).getByRole("button", { name: /, 4 h, \$20$/ }));
    expect(within(menu).getByRole("button", { name: /^Confirmar:/ })).toBeTruthy();
    fireEvent.pointerDown(menu.querySelector(".pm-wallet")!, { pointerType: "touch" });
    expect(within(menu).queryByRole("button", { name: /^Confirmar:/ })).toBeNull();
    expect(hours()).toBe("20 h");
  });

  it("mouse e teclado confirmam de uma vez (não precisam do segundo passo)", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 20));
    const menu = await openMenu(user);
    const study = within(menu).getByRole("button", { name: /, 4 h, \$20$/ });
    act(() => study.focus());
    await user.keyboard("{Enter}");
    expect(hours()).toBe("16 h");
  });
});

describe("sem horas: o botão fica inativo e diz o motivo na própria linha", () => {
  it("ação que não cabe: aria-disabled, “Faltam N h” na linha, e o clique não chega às regras", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 3));
    const menu = await openMenu(user);
    const study = within(menu).getByRole("button", { name: /, 4 h, \$20$/ });
    expect(study.getAttribute("aria-disabled")).toBe("true");
    const card = study.closest("li")!;
    expect(card.getAttribute("data-blocked")).toBe("insufficient_hours");
    const reason = within(card).getByText(/^Faltam 1 h/);
    expect(reason.textContent).toBe("Faltam 1 h: custa 4 h e restam 3 h.");
    // o leitor de tela ouve o motivo junto do botão
    expect(study.getAttribute("aria-describedby")?.split(" ")).toContain(reason.id);

    await user.click(study);
    expect(hours()).toBe("3 h");
    // sem “erro depois do clique”: nada de “Nada mudou”
    expect(within(menu).getByRole("status").textContent).toBe("");
  });

  it("passar o mouse numa ação que não cabe mostra o relógio marcado como “não cabe”", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 3));
    const menu = await openMenu(user);
    await user.hover(within(menu).getByRole("button", { name: /, 4 h, \$20$/ }));
    const clock = menu.querySelector<HTMLElement>(".week-clock")!;
    expect(clock.getAttribute("data-fit")).toBe("short");
    expect(sliceHours(clock, "action")).toBe(3); // só vai até onde há horas
    expect(menu.querySelector(".pm-hours-note")?.textContent).toBe("faltam 1 h · custa 4 h");
    expect(within(clock).getByRole("img").getAttribute("aria-label")).toContain("não cabe: faltam 1 hora.");
  });

  it("toque numa ação que não cabe só mostra a prévia; confirmar não existe", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 3));
    const menu = await openMenu(user);
    const study = within(menu).getByRole("button", { name: /, 4 h, \$20$/ });
    touch(study);
    expect(menu.querySelector<HTMLElement>(".week-clock")!.getAttribute("data-fit")).toBe("short");
    // não há o que confirmar: o botão segue com o nome de sempre e o texto da ação
    expect(within(menu).queryByRole("button", { name: /^Confirmar:/ })).toBeNull();
    expect(study.getAttribute("data-armed")).toBeNull();
    expect(study.textContent).toBe("Estudar");
    touch(study);
    expect(hours()).toBe("3 h");
  });

  it("sem dinheiro e sem horas: o motivo principal é o dinheiro e as horas vêm numa segunda linha", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", { cash: 5 }, 3));
    const menu = await openMenu(user);
    const card = within(menu).getByRole("button", { name: /, 4 h, \$20$/ }).closest("li")!;
    expect(card.getAttribute("data-blocked")).toBe("insufficient_money");
    const lines = [...card.querySelectorAll(".pm-reason")].map((el) => el.textContent);
    expect(lines).toEqual(["Falta dinheiro em mão: faltam $15.", "Faltam 1 h: custa 4 h e restam 3 h."]);
  });

  it("com horas de sobra não há linha de motivo de horas", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 4));
    const menu = await openMenu(user);
    const study = within(menu).getByRole("button", { name: /, 4 h, \$20$/ });
    expect(study.getAttribute("aria-disabled")).toBeNull();
    expect(study.closest("li")!.querySelector(".pm-reason")).toBeNull();
  });

  it("Destinos: o destino que não cabe fica inativo, com “faltam N h” na própria linha, e não caminha", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "home", {}, 1));
    await user.click(screen.getByRole("button", { name: "Destinos" }));
    const list = screen.getByRole("dialog", { name: "Destinos" });
    const uni = list.querySelector<HTMLElement>('button[data-place="universidade"]')!;
    expect(uni.getAttribute("aria-disabled")).toBe("true");
    expect(uni.querySelector(".proto-destinos-name > span")?.textContent).toBe("Universidade");
    expect(uni.querySelector("small")?.textContent).toBe("faltam 2 h");
    const mercado = list.querySelector<HTMLElement>('button[data-place="mercado"]')!;
    expect(mercado.querySelector(".proto-destinos-name > span")?.textContent).toBe("Mercado");
    expect(mercado.querySelector("small")?.textContent).toBe("faltam 1 h");
    // o que cabe segue normal
    const padaria = list.querySelector<HTMLElement>('button[data-place="padaria"]')!;
    expect(padaria.getAttribute("aria-disabled")).toBeNull();
    expect(padaria.querySelector(".proto-destinos-name > span")?.textContent).toBe("Padaria");
    expect(padaria.querySelector("small")?.textContent).toBe("1 h");

    await user.click(uni);
    expect(hours()).toBe("1 h");
    expect(document.querySelector(".town")?.getAttribute("data-place")).toBe("home");
    expect(within(screen.getByRole("dialog", { name: "Destinos" })).getByRole("button", { name: /^Universidade/ })).toBeTruthy(); // a lista segue aberta
  });

  it("Destinos: passar o mouse mostra a viagem no relógio, e a que não cabe sai como “não cabe”", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "home", {}, 1));
    await user.click(screen.getByRole("button", { name: "Destinos" }));
    const list = screen.getByRole("dialog", { name: "Destinos" });
    await user.hover(list.querySelector<HTMLElement>('button[data-place="universidade"]')!);
    expect(hudClock().getAttribute("data-fit")).toBe("short");
    expect(note()).toBe("faltam 2 h · custa 3 h");
    await user.hover(list.querySelector<HTMLElement>('button[data-place="padaria"]')!);
    expect(hudClock().getAttribute("data-fit")).toBe("ok");
    expect(sliceHours(hudClock(), "walk")).toBe(1);
  });

  it("Destinos: no toque o primeiro toque só mostra a prévia e o segundo caminha", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "home", {}, 5));
    await user.click(screen.getByRole("button", { name: "Destinos" }));
    const mercado = screen.getByRole("dialog", { name: "Destinos" }).querySelector<HTMLElement>('button[data-place="mercado"]')!;
    touch(mercado);
    expect(hours()).toBe("5 h");
    expect(sliceHours(hudClock(), "walk")).toBe(2);
    touch(mercado);
    expect(hours()).toBe("3 h");
  });

  it("mapa: o destino que não cabe fica com “faltam N h” no nome e na faixa; clicar seleciona sem caminhar", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "home", {}, 1));
    // com 1 h nem a pé nem de ônibus cabem: a pé é a única forma (a descrição não cita "outras formas de ir")
    const hit = await mapButton("Universidade");
    expect(hit.getAttribute("aria-label")).toBe("Universidade, estudo, caminhar, 3 h, faltam 2 h");
    expect(hit.getAttribute("aria-disabled")).toBe("true");

    await user.click(hit);
    expect(hours()).toBe("1 h");
    expect(document.querySelector(".town")?.getAttribute("data-place")).toBe("home");
    expect(document.querySelector(".town-banner h2")?.textContent).toBe("Universidade");
    expect(document.querySelector(".town-banner-short")?.textContent).toBe("faltam 2 h");
    const go = screen.getByRole("button", { name: "Ir para Universidade, 3 h" });
    expect(go.getAttribute("aria-disabled")).toBe("true");
    await user.click(go);
    expect(hours()).toBe("1 h");
    expect(document.querySelector(".town")?.getAttribute("data-place")).toBe("home");
    // e a prévia está no relógio
    expect(hudClock().getAttribute("data-fit")).toBe("short");
  });

  it("mapa: o destino que cabe continua caminhando num clique só", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "home", {}, 2));
    await user.click(await mapButton("Mercado"));
    expect(hours()).toBe("0 h");
    expect(document.querySelector(".town")?.getAttribute("data-place")).toBe("mercado");
  });
});

describe("Ir pra lá e hot-seat", () => {
  it("“Ir pra lá” (depois de se candidatar) mostra a viagem no relógio ao passar o mouse", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "agencia"));
    const menu = await openMenu(user);
    await user.click(within(menu).getByRole("button", { name: /^Candidatar-se: Atendente/ }));
    const go = within(menu).getByRole("button", { name: /^Ir pra lá, Lanchonete/ });
    expect(go.getAttribute("aria-disabled")).toBeNull();
    await user.hover(go);
    const cost = Number(/Ir pra lá · (\d+) h/.exec(go.textContent ?? "")?.[1]);
    expect(sliceHours(menu.querySelector<HTMLElement>(".week-clock")!, "walk")).toBe(cost);
    await user.unhover(go);
    expect(slice(menu.querySelector<HTMLElement>(".week-clock")!, "walk")).toBeNull();
  });

  it("hot-seat: a prévia de um jogador não vai para a tela de passagem nem para o próximo jogador", async () => {
    const user = userEvent.setup();
    const seats = seatsOfKinds(["human", "human", "bot", "bot"]);
    render(<App search="" seed={5} animate={false} seats={seats} />);
    await user.click(await screen.findByRole("button", { name: "Sou eu" }));
    await chooseFirstEvent(user);
    await user.hover(await mapButton("Mercado"));
    expect(slice(hudClock(), "walk")).toBeTruthy();

    await endWeek(user);
    const pass = await screen.findByRole("dialog", { name: "Passe o aparelho para Jogador 2" });
    expect(document.querySelector(".week-clock, [data-slice], .wc-note")).toBeNull();
    expect(pass.querySelector("svg:not([aria-hidden])")).toBeNull();

    await user.click(within(pass).getByRole("button", { name: "Sou eu" }));
    await chooseFirstEvent(user);
    expect(slice(hudClock(), "walk")).toBeNull();
    expect(note()).toBeNull();
    expect(hudFace().getAttribute("aria-label")).toMatch(/^Restam \d+ de 60 horas da semana\.$/);
  });
});

describe("relógio da doca sozinho", () => {
  it("sem prévia (prop ausente) desenha só as horas que restam", () => {
    render(<HudDock state={viewFor(at(fresh(1), "home", {}, 12), 0)} preview={null} endWeek={null} />);
    expect(hudFace().getAttribute("aria-label")).toBe("Restam 12 de 60 horas da semana.");
    expect(hours()).toBe("12 h");
  });

  it("com prévia (prop) mostra a fatia e a etiqueta", () => {
    const state = viewFor(at(fresh(1), "home", {}, 12), 0);
    const preview = hoursPreview(state, { kind: "action", placeId: "universidade", actionId: "study" });
    render(<HudDock state={state} preview={preview} endWeek={null} />);
    expect(sliceHours(hudClock(), "walk")).toBe(3);
    expect(sliceHours(hudClock(), "action")).toBe(4);
    expect(note()).toBe("−7 h · 3 h de caminhada + 4 h");
  });
});

describe("movimento reduzido", () => {
  it("a animação da prévia só existe fora do prefers-reduced-motion", () => {
    // O vitest não processa CSS importado: o arquivo é lido direto (os testes rodam na raiz do repositório).
    const clockCss = readFileSync("views/town/clock.css", "utf8");
    const block = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/.exec(clockCss)?.[1] ?? "";
    expect(block).toContain('.wc-slice[data-slice="walk"]');
    expect(block).toContain('.wc-slice[data-slice="action"]');
    expect(block).toMatch(/animation:\s*none/);
    // a animação em si existe fora do bloco
    expect(clockCss.replace(block, "")).toMatch(/animation:\s*wc-pop/);
  });
});
