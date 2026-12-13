// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { App } from "../src/App";
import { seatsOfKinds, viewFor } from "../rules";
import type { GameState } from "../rules";
import { hoursPreview } from "../viewkit/hours";
import { HudDock } from "../views/town/hud/HudDock";
import { at, fresh } from "./helpers";
import { chooseFirstEvent, endWeek, weekLeft } from "./ui";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 30_000 });
beforeAll(async () => { await import("../views/town/TownView"); }, 60_000);

const hours = () => weekLeft();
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
  it("mostra a semana numa barra sem número, com texto alternativo em palavras", () => {
    open();
    expect(document.querySelector(".town-hours-bar")).toBeNull();
    expect(hudFace().getAttribute("aria-label")).toBe("A semana está começando.");
    // a semana cheia é toda de tempo que sobra
    expect(sliceHours(hudClock(), "left")).toBe(30);
    expect(slice(hudClock(), "spent")).toBeNull();
    // nenhum número à vista
    expect(hours()).toBe("30 h");
    expect(hudClock().textContent).toBe("");
    expect(hudClock().querySelector(".wc-num")).toBeNull();
  });

  it("o tempo gasto e o que sobra seguem o estado", () => {
    open(at(fresh(1), "home", {}, 21));
    expect(hudFace().getAttribute("aria-label")).toBe("Ainda há bastante tempo nesta semana.");
    expect(sliceHours(hudClock(), "spent")).toBe(9);
    expect(sliceHours(hudClock(), "left")).toBe(21);
    expect(hours()).toBe("21 h");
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
    expect(hours()).toBe("30 h");
  });
});

describe("prévia ao passar o mouse, focar ou tocar num destino", () => {
  it("mouse: a fatia da caminhada aparece no relógio e some ao sair", async () => {
    const user = userEvent.setup();
    open();
    const uni = await mapButton("Universidade");
    await user.hover(uni);
    expect(hudClock().getAttribute("data-preview")).toBe("trip");
    expect(sliceHours(hudClock(), "walk")).toBe(2);
    expect(sliceHours(hudClock(), "left")).toBe(28);
    expect(hudFace().getAttribute("aria-label")).toBe("A semana está começando. Prévia de Ir para Universidade: médio.");
    expect(note()).toBe("médio");
    // o número continua sendo as horas que restam: a prévia não o altera
    expect(hours()).toBe("30 h");

    await user.unhover(uni);
    expect(slice(hudClock(), "walk")).toBeNull();
    expect(note()).toBeNull();
    expect(hudFace().getAttribute("aria-label")).toBe("A semana está começando.");
  });

  it("a prévia começa onde as horas gastas acabam", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "home", {}, 20));
    await user.hover(await mapButton("Universidade"));
    const kinds = [...hudClock().querySelectorAll("[data-slice]")].map((el) => [el.getAttribute("data-slice"), el.getAttribute("data-hours")]);
    expect(kinds).toEqual([
      ["spent", "10"],
      ["walk", "2"],
      ["left", "18"],
    ]);
  });

  it("teclado: focar o destino mostra a prévia, e tirar o foco a apaga", async () => {
    open();
    const uni = await mapButton("Universidade");
    act(() => uni.focus());
    expect(sliceHours(hudClock(), "walk")).toBe(2);
    expect(hudFace().getAttribute("aria-label")).toContain("Prévia de Ir para Universidade");
    act(() => uni.blur());
    expect(slice(hudClock(), "walk")).toBeNull();
  });

  it("toque: o primeiro toque seleciona o destino e a prévia fica no relógio até caminhar; nada é cobrado", async () => {
    open();
    const uni = await mapButton("Universidade");
    touch(uni);
    expect(hours()).toBe("30 h");
    expect(sliceHours(hudClock(), "walk")).toBe(2);
    expect(note()).toBe("médio");
    fireEvent.click(screen.getByRole("button", { name: "Ir para Universidade" }));
    expect(hours()).toBe("28 h");
  });

  it("a prévia usa a cotação do motor: chuva e bônus de sono entram na conta", async () => {
    const user = userEvent.setup();
    const rain: GameState = { ...at(fresh(1), "home", { restBonus: { level: "simple", charges: 2 } }), weather: "rain" };
    open(rain);
    await user.hover(await mapButton("Universidade"));
    // 2 h de base + 1 h de chuva − 1 h do sono = 2 h
    expect(sliceHours(hudClock(), "walk")).toBe(2);
    const real = hoursPreview(viewFor(rain, 0), { kind: "trip", to: "universidade" });
    expect(real?.total).toBe(2);
  });
});

describe("prévia ao passar o mouse, focar ou tocar numa ação", () => {
  it("passar o mouse numa ação mostra a fatia dela no relógio do menu e no HUD; sair apaga", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 20));
    const menu = await openMenu(user);
    const study = within(menu).getByRole("button", { name: /, \$10$/ });
    await user.hover(study);
    const menuClock = menu.querySelector<HTMLElement>(".week-clock")!;
    expect(sliceHours(menuClock, "action")).toBe(3);
    expect(sliceHours(menuClock, "walk")).toBe(0);
    expect(sliceHours(menuClock, "left")).toBe(17);
    expect(menu.querySelector(".pm-hours-note")?.textContent).toBe("médio");
    expect(sliceHours(hudClock(), "action")).toBe(3);
    expect(within(menuClock).getByRole("img").getAttribute("aria-label")).toMatch(/^Ainda há bastante tempo nesta semana\. Prévia de .+: médio\.$/);

    await user.unhover(study);
    expect(slice(menuClock, "action")).toBeNull();
    expect(menu.querySelector(".wc-note")).toBeNull();
    expect(menu.querySelector(".pm-hours-note")?.textContent).toBe("Ainda há bastante tempo nesta semana.");
  });

  it("foco por teclado também mostra a prévia da ação", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 20));
    const menu = await openMenu(user);
    const study = within(menu).getByRole("button", { name: /, \$10$/ });
    act(() => study.focus());
    expect(sliceHours(menu.querySelector<HTMLElement>(".week-clock")!, "action")).toBe(3);
    act(() => study.blur());
    expect(slice(menu.querySelector<HTMLElement>(".week-clock")!, "action")).toBeNull();
  });

  it("a prévia acompanha o estado: depois de fazer a ação, a próxima vez já vem com as horas novas", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 20));
    const menu = await openMenu(user);
    const study = within(menu).getByRole("button", { name: /, \$10$/ });
    await user.click(study); // o mouse continua em cima do botão
    expect(hours()).toBe("17 h");
    expect(hudFace().getAttribute("aria-label")).toMatch(/^Ainda há bastante tempo nesta semana\. Prévia de .+: médio\.$/);
    expect(hours()).toBe("17 h");
  });

  it("toque: o primeiro toque só mostra a prévia (e arma o botão); o segundo confirma", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 20));
    const menu = await openMenu(user);
    const study = within(menu).getByRole("button", { name: /, \$10$/ });
    touch(study);
    expect(hours()).toBe("20 h");
    expect(sliceHours(menu.querySelector<HTMLElement>(".week-clock")!, "action")).toBe(3);
    const armed = within(menu).getByRole("button", { name: /^Confirmar: .*, \$10$/ });
    expect(armed.getAttribute("data-armed")).toBe("true");
    expect(armed.querySelector("strong")?.textContent).toBe("Confirmar");

    touch(armed);
    expect(hours()).toBe("17 h");
    expect(within(menu).queryByRole("button", { name: /^Confirmar:/ })).toBeNull();
  });

  it("toque: tocar fora dos botões desarma a confirmação pendente", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 20));
    const menu = await openMenu(user);
    touch(within(menu).getByRole("button", { name: /, \$10$/ }));
    expect(within(menu).getByRole("button", { name: /^Confirmar:/ })).toBeTruthy();
    fireEvent.pointerDown(menu.querySelector(".pm-wallet")!, { pointerType: "touch" });
    expect(within(menu).queryByRole("button", { name: /^Confirmar:/ })).toBeNull();
    expect(hours()).toBe("20 h");
  });

  it("mouse e teclado confirmam de uma vez (não precisam do segundo passo)", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 20));
    const menu = await openMenu(user);
    const study = within(menu).getByRole("button", { name: /, \$10$/ });
    act(() => study.focus());
    await user.keyboard("{Enter}");
    expect(hours()).toBe("17 h");
  });
});

describe("sem tempo: a ação segue tocável e a recusa diz que não dá mais tempo", () => {
  it("ação que não cabe: nada a denuncia antes do toque; o toque responde e nada é gasto", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 2));
    const menu = await openMenu(user);
    const study = within(menu).getByRole("button", { name: /, \$10$/ });
    expect(study.getAttribute("aria-disabled")).toBeNull();
    const card = study.closest("li")!;
    expect(card.getAttribute("data-blocked")).toBeNull();
    expect(card.querySelector(".pm-reason")).toBeNull();
    await user.click(study);
    expect(hours()).toBe("2 h");
    expect(within(menu).getByRole("status").textContent).toContain("Não dá mais tempo esta semana.");
  });

  it("passar o mouse numa ação que não cabe mostra a prévia só até o fim da barra, sem dizer que não cabe", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 2));
    const menu = await openMenu(user);
    await user.hover(within(menu).getByRole("button", { name: /, \$10$/ }));
    const clock = menu.querySelector<HTMLElement>(".week-clock")!;
    expect(clock.getAttribute("data-fit")).toBeNull();
    expect(sliceHours(clock, "action")).toBe(2); // só vai até o fim da barra
    expect(menu.querySelector(".pm-hours-note")?.textContent).toBe("médio");
    expect(within(clock).getByRole("img").getAttribute("aria-label")).not.toMatch(/cabe|falta|\d/);
  });

  it("toque numa ação que não cabe arma o botão como qualquer outra; confirmar recusa sem gastar", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", {}, 2));
    const menu = await openMenu(user);
    const study = within(menu).getByRole("button", { name: /, \$10$/ });
    touch(study);
    const armed = within(menu).getByRole("button", { name: /^Confirmar:/ });
    touch(armed);
    expect(hours()).toBe("2 h");
    expect(within(menu).getByRole("status").textContent).toContain("Não dá mais tempo esta semana.");
  });

  it("sem dinheiro e sem tempo: só o dinheiro aparece como motivo", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "universidade", { cash: 5 }, 2));
    const menu = await openMenu(user);
    const card = within(menu).getByRole("button", { name: /, \$10$/ }).closest("li")!;
    expect(card.getAttribute("data-blocked")).toBe("insufficient_money");
    const lines = [...card.querySelectorAll(".pm-reason")].map((el) => el.textContent);
    expect(lines).toEqual(["Falta dinheiro em mão: faltam $5."]);
  });

  it("Destinos: o destino que não cabe segue tocável, sem horas na linha; tocar não anda", async () => {
    const user = userEvent.setup();
    // sem dinheiro para o ônibus, a Universidade (longe a pé) não cabe no que resta
    open(at(fresh(1), "home", { cash: 0 }, 1));
    await user.click(screen.getByRole("button", { name: "Destinos" }));
    const list = screen.getByRole("dialog", { name: "Destinos" });
    const uni = list.querySelector<HTMLElement>('button[data-place="universidade"]')!;
    expect(uni.getAttribute("aria-disabled")).toBeNull();
    expect(uni.querySelector(".proto-destinos-name > span")?.textContent).toBe("Universidade");
    expect(uni.querySelector("small")).toBeNull(); // sem pista de distância nem de tempo

    await user.click(uni);
    expect(hours()).toBe("1 h");
    expect(document.querySelector(".town")?.getAttribute("data-place")).toBe("home");
  });

  it("Destinos: passar o mouse mostra a viagem na barra, sem marcar se cabe", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "home", { cash: 0 }, 1));
    await user.click(screen.getByRole("button", { name: "Destinos" }));
    const list = screen.getByRole("dialog", { name: "Destinos" });
    await user.hover(list.querySelector<HTMLElement>('button[data-place="universidade"]')!);
    expect(hudClock().getAttribute("data-fit")).toBeNull();
    expect(note()).toBe("médio");
    await user.hover(list.querySelector<HTMLElement>('button[data-place="padaria"]')!);
    expect(sliceHours(hudClock(), "walk")).toBe(1);
  });

  it("Destinos: no toque o primeiro toque só mostra a prévia e o segundo caminha", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "home", {}, 5));
    await user.click(screen.getByRole("button", { name: "Destinos" }));
    const mercado = screen.getByRole("dialog", { name: "Destinos" }).querySelector<HTMLElement>('button[data-place="mercado"]')!;
    touch(mercado);
    expect(hours()).toBe("5 h");
    expect(sliceHours(hudClock(), "walk")).toBe(1);
    touch(mercado);
    expect(hours()).toBe("4 h");
  });

  it("mapa: o destino que não cabe segue tocável e sem horas no nome; clicar tenta andar e as regras recusam", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "home", { cash: 0 }, 1));
    const hit = await mapButton("Universidade");
    expect(hit.getAttribute("aria-label")).toBe("Universidade, estudo, caminhar");
    expect(hit.getAttribute("aria-disabled")).toBeNull();
    await user.click(hit);
    expect(hours()).toBe("1 h");
    expect(document.querySelector(".town")?.getAttribute("data-place")).toBe("home");
    expect(document.body.textContent).toContain("Não dá mais tempo esta semana.");
  });

  it("mapa: o destino que cabe continua caminhando num clique só", async () => {
    const user = userEvent.setup();
    open(at(fresh(1), "home", {}, 1));
    await user.click(await mapButton("Mercado"));
    // a caminhada gasta a última hora: a semana encerra sozinha (semana cheia) e a próxima começa cheia
    expect(document.querySelector(".town")?.getAttribute("data-place")).toBe("mercado");
    expect(document.body.textContent).toContain("Semana cheia");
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
    expect(sliceHours(menu.querySelector<HTMLElement>(".week-clock")!, "walk")).toBeGreaterThan(0);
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
    expect(hudFace().getAttribute("aria-label")).not.toMatch(/\d/);
  });
});

describe("relógio da doca sozinho", () => {
  it("sem prévia (prop ausente) desenha só as horas que restam", () => {
    render(<HudDock state={viewFor(at(fresh(1), "home", {}, 12), 0)} preview={null} endWeek={null} />);
    expect(hudFace().getAttribute("aria-label")).toBe("Já passou mais da metade da semana.");
    expect(hours()).toBe("12 h");
  });

  it("com prévia (prop) mostra a fatia e a etiqueta", () => {
    const state = viewFor(at(fresh(1), "home", {}, 12), 0);
    const preview = hoursPreview(state, { kind: "action", placeId: "universidade", actionId: "study" });
    render(<HudDock state={state} preview={preview} endWeek={null} />);
    expect(sliceHours(hudClock(), "walk")).toBe(2);
    expect(sliceHours(hudClock(), "action")).toBe(3);
    expect(note()).toBe("longo · caminhada + ação");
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
