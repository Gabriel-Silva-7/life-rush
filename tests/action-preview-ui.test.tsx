// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { actionPreview, findOffer, places, viewFor } from "../rules";
import type { GameView, PlayerState } from "../rules";
import { ActionPreview } from "../views/town/ActionPreview";
import { PlaceMenu } from "../views/town/PlaceMenu";
import { at, fresh, housing, patch } from "./helpers";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const view = (placeId: string, fields: Partial<PlayerState> = {}, hours = 60): GameView => viewFor(at(fresh(1), placeId, fields, hours), 0);

function menu(state: GameView) {
  const dispatch = vi.fn();
  render(<PlaceMenu state={state} events={[]} dispatch={dispatch} onClose={vi.fn()} />);
  return { dialog: screen.getByRole("dialog"), dispatch };
}

const card = (dialog: HTMLElement, actionId: string, job?: string) =>
  dialog.querySelector<HTMLElement>(`.pm-offer[data-action="${actionId}"]${job ? `[data-job="${job}"]` : ""}`)!;
const doButton = (row: HTMLElement) => row.querySelector<HTMLElement>(".pm-do")!;
const infoButton = (row: HTMLElement) => within(row).getByRole("button", { name: /^Prévia:/ });

describe("componente ActionPreview (snapshot)", () => {
  it("ação com requisito em falta (❌), vindo de outro lugar; o tempo nunca vira requisito à vista", () => {
    const state = view("home", { cash: 5 }, 30);
    const offer = findOffer("universidade", "study")!;
    const preview = actionPreview(state.player, state.weather, offer);
    const { container } = render(<ActionPreview id="ap-study" preview={preview} offer={offer} state={state} label="Estudar" />);
    const marks = [...container.querySelectorAll(".ap-req-mark")].map((node) => node.textContent);
    expect(marks).toEqual(["❌"]);
    expect(container.querySelector('[data-req="hours"]')).toBeNull();
    expect(container.firstElementChild).toMatchSnapshot();
  });

  it("vaga sem exigência, tudo cumprido", () => {
    const state = view("agencia");
    const offer = findOffer("agencia", "apply_job", "atendente")!;
    const preview = actionPreview(state.player, state.weather, offer);
    const { container } = render(<ActionPreview id="ap-job" preview={preview} offer={offer} state={state} label="Atendente" />);
    expect([...container.querySelectorAll(".ap-req")].every((node) => node.getAttribute("data-ok") === "true")).toBe(true);
    expect(container.firstElementChild).toMatchSnapshot();
  });

  it("todo ícone vem com texto: nenhuma linha de requisito ou efeito é só símbolo", () => {
    const state = view("mercado", { cash: 0 });
    const offer = findOffer("mercado", "buy_food_big")!;
    render(<ActionPreview preview={actionPreview(state.player, state.weather, offer)} offer={offer} state={state} label="Cesta cheia" />);
    for (const row of document.querySelectorAll(".ap-req, .ap-effect")) {
      const text = (row.textContent ?? "").replace(/[✅❌▲▼]/gu, "").trim();
      expect(text.length).toBeGreaterThan(3);
    }
    expect(screen.getByRole("region", { name: "Prévia: Cesta cheia" })).toBeTruthy();
  });
});

describe("ação indisponível: desabilitada com o motivo na linha, e o clique nunca vira erro", () => {
  const states: [string, Partial<PlayerState>, number][] = [
    ["start", {}, 60],
    ["sem dinheiro", { cash: 0 }, 60],
    ["sem horas", {}, 0],
    ["dívida no teto", { debt: 200, cash: 50 }, 60],
    ["tudo comprado", { cash: 999, equipment: { fridge: true, bed: true, luxuryBed: true }, fridge: 14, transport: { car: true, ticket: true, pass: 2 }, housing: housing("nice", 4) }, 60],
    ["geladeira vazia", { equipment: { fridge: true, bed: false, luxuryBed: false }, fridge: 0 }, 60],
    ["empregado", { job: { jobId: "atendente", xp: 0, promoted: false } }, 60],
  ];

  it("em todos os lugares: nenhum clique em botão inativo despacha ação, e cada um tem o motivo escrito na própria linha", () => {
    let blocked = 0;
    for (const [, fields, hours] of states) {
      for (const place of places) {
        const { dialog, dispatch } = menu(view(place.id, fields, hours));
        for (const button of dialog.querySelectorAll<HTMLElement>('.pm-offer[data-action] .pm-do[aria-disabled="true"]')) {
          const row = button.closest<HTMLElement>(".pm-offer")!;
          const line = row.querySelector(".pm-reason, .pm-owned");
          expect(line?.textContent?.trim() ?? "", `${place.id}/${row.dataset.action}/${row.dataset.blocked}`).toMatch(/\S{3,}/);
          fireEvent.click(button);
          blocked++;
        }
        expect(dispatch).not.toHaveBeenCalled();
        expect(dialog.querySelector(".pm-feedback")?.textContent).toBe("");
        cleanup();
      }
    }
    expect(blocked).toBeGreaterThan(30);
  }, 180_000);

  it("o motivo da linha é o primeiro ❌ da prévia; a prévia tem a lista completa", async () => {
    const user = userEvent.setup();
    const { dialog } = menu(view("mercado", { cash: 0 }));
    const row = card(dialog, "buy_food");
    expect(row.dataset.blocked).toBe("no_fridge");
    expect(row.querySelector(".pm-reason")?.textContent).toBe("Precisa de geladeira.");
    await user.click(infoButton(row));
    const missing = [...row.querySelectorAll('.ap-req[data-ok="false"]')].map((node) => node.textContent);
    expect(missing).toEqual(["❌Falta: geladeira (Loja de móveis)", "❌Falta: $24 em mão (você tem $0, faltam $24)"]);
  });

  it("clicar no inativo abre a prévia (lista completa), sem mudar nada", async () => {
    const user = userEvent.setup();
    const { dialog, dispatch } = menu(view("universidade", { cash: 0 }));
    const row = card(dialog, "study");
    await user.click(doButton(row));
    await user.unhover(row);
    expect(dispatch).not.toHaveBeenCalled();
    expect(row.querySelector(".ap")).toBeTruthy();
    expect(infoButton(row).getAttribute("aria-expanded")).toBe("true");
  });
});

describe("como abrir a prévia", () => {
  it("botão “i”: abre e fecha, com aria-expanded e aria-controls", async () => {
    const user = userEvent.setup();
    const { dialog } = menu(view("academia"));
    const row = card(dialog, "train");
    const info = infoButton(row);
    expect(info.getAttribute("aria-expanded")).toBe("false");
    await user.click(info);
    await user.unhover(row);
    expect(info.getAttribute("aria-expanded")).toBe("true");
    const panel = document.getElementById(info.getAttribute("aria-controls")!)!;
    expect(within(panel).getByText("Tempo")).toBeTruthy();
    expect(panel.textContent).toMatch(/▲ \+2 Saúde \(reduzido\)/);
    await user.click(info);
    await user.unhover(row);
    expect(row.querySelector(".ap")).toBeNull();
  });

  it("mouse: passar sobre a linha mostra a prévia, sair esconde", async () => {
    const user = userEvent.setup();
    const { dialog } = menu(view("academia"));
    const row = card(dialog, "train");
    expect(row.querySelector(".ap")).toBeNull();
    await user.hover(doButton(row));
    expect(row.querySelector(".ap")).toBeTruthy();
    await user.unhover(row);
    expect(row.querySelector(".ap")).toBeNull();
  });

  it("teclado: o foco por Tab mostra a prévia; o foco por clique de mouse não a prende aberta", async () => {
    const user = userEvent.setup();
    const { dialog } = menu(view("academia", {}, 1));
    const row = card(dialog, "train");
    act(() => {
      fireEvent.keyDown(dialog, { key: "Tab" });
      doButton(row).focus();
    });
    expect(row.querySelector(".ap")).toBeTruthy();
    act(() => doButton(row).blur());
    expect(row.querySelector(".ap")).toBeNull();
    fireEvent.pointerDown(doButton(row), { pointerType: "mouse" });
    act(() => doButton(row).focus());
    await user.unhover(row);
    expect(row.querySelector(".ap")).toBeNull();
  });

  it("toque longo abre a prévia e não confirma a ação; toque curto segue armando o botão", () => {
    vi.useFakeTimers();
    const { dialog, dispatch } = menu(view("academia"));
    const row = card(dialog, "train");
    const button = doButton(row);
    fireEvent.pointerDown(button, { pointerType: "touch" });
    act(() => vi.advanceTimersByTime(600));
    fireEvent.pointerUp(button, { pointerType: "touch" });
    fireEvent.click(button);
    expect(dispatch).not.toHaveBeenCalled();
    expect(row.querySelector(".ap")).toBeTruthy();
    expect(infoButton(row).getAttribute("aria-expanded")).toBe("true");
    // toque curto: o primeiro só arma (prévia), o segundo confirma
    fireEvent.pointerDown(button, { pointerType: "touch" });
    fireEvent.pointerUp(button, { pointerType: "touch" });
    fireEvent.click(button);
    expect(dispatch).not.toHaveBeenCalled();
    expect(button.getAttribute("data-armed")).toBe("true");
    fireEvent.pointerDown(button, { pointerType: "touch" });
    fireEvent.pointerUp(button, { pointerType: "touch" });
    fireEvent.click(button);
    expect(dispatch).toHaveBeenCalledWith({ type: "DoAction", placeId: "academia", actionId: "train" });
  });

  it("leitor de tela: o botão descreve o motivo e a prévia inteira (o mesmo conteúdo)", () => {
    const { dialog } = menu(view("universidade", { cash: 5 }));
    const button = doButton(card(dialog, "study"));
    const ids = (button.getAttribute("aria-describedby") ?? "").split(" ");
    const spoken = ids.map((id) => document.getElementById(id)?.textContent ?? "");
    expect(spoken[0]).toBe("Falta dinheiro em mão: faltam $5.");
    expect(spoken[1]).toBe(
      "Duração: médio. Dinheiro: paga $10. Efeitos: Educação sobe 4, Estresse sobe 4. " +
        "Requisitos: não cumprido: $10 em mão (você tem $5, faltam $5).",
    );
  });
});

describe("hot-seat: a prévia é sempre do jogador da vez", () => {
  it("na vez do segundo jogador, os números e requisitos são os dele", async () => {
    const user = userEvent.setup();
    const base = at(fresh(1), "universidade", { cash: 0 });
    const second = patch({ ...base, turn: 1 }, { placeId: "universidade", cash: 200, education: 30 }, 1);
    const state = viewFor(second, 1);
    expect(state.canAct).toBe(true);
    const { dialog } = menu(state);
    const row = card(dialog, "study");
    expect(row.dataset.blocked).toBeUndefined();
    await user.click(infoButton(row));
    expect(row.querySelector('.ap-req[data-req="money"]')?.textContent).toContain("você tem $200");
  });
});

describe("a prévia nunca fica por cima de outra ação", () => {
  /** Tela larga: o `matchMedia` do jsdom não existe; aqui toda consulta de largura mínima responde que sim. */
  const wideScreen = () =>
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: /min-width/.test(query),
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      onchange: null,
      dispatchEvent: () => false,
    }));

  afterEach(() => vi.unstubAllGlobals());

  const produtor: Partial<PlayerState> = { job: { jobId: "produtor", xp: 5, promoted: false }, education: 60, cash: 100 };

  it.each([
    ["centro_cultural", produtor, "work_shift", "culture"],
    ["universidade", { job: { jobId: "monitor", xp: 0, promoted: false }, education: 40, cash: 100 }, "study", "work_shift"],
    ["parque", {}, "walk_park", "rest_park"],
    ["mercado", { equipment: { fridge: true, bed: false, luxuryBed: false }, cash: 100 }, "buy_food_small", "buy_food"],
  ] as const)("tela larga (%s): a prévia vai para a área própria do diálogo e o clique na ação seguinte chega às regras", async (placeId, fields, first, next) => {
    wideScreen();
    const user = userEvent.setup();
    const { dialog, dispatch } = menu(view(placeId, fields as Partial<PlayerState>));
    const row = card(dialog, first);
    await user.hover(doButton(row));
    const panel = dialog.querySelector<HTMLElement>(".ap")!;
    expect(panel).toBeTruthy();
    // Fora de toda linha e de toda lista de ações: não há botão embaixo dela.
    expect(panel.closest(".pm-offer, .pm-offers")).toBeNull();
    expect(panel.closest(".pm-preview-slot")?.closest(".pm-side")).toBeTruthy();
    expect(panel.closest(".pm-art")).toBeNull();
    // O “i” aponta para a prévia aberta, onde quer que ela esteja.
    await user.click(infoButton(row));
    const controlled = document.getElementById(infoButton(row).getAttribute("aria-controls")!)!;
    expect(controlled.classList.contains("ap")).toBe(true);
    expect(controlled.closest(".pm-preview-slot")).toBeTruthy();
    // Com a prévia aberta, a ação seguinte responde ao clique.
    const target = card(dialog, next);
    await user.click(doButton(target));
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "DoAction", placeId, actionId: next }));
  });

  it("teclado: o foco por Tab mostra a prévia na área própria; o botão segue descrito pela prévia inteira", () => {
    wideScreen();
    const { dialog } = menu(view("centro_cultural", produtor));
    const row = card(dialog, "culture");
    act(() => {
      fireEvent.keyDown(dialog, { key: "Tab" });
      doButton(row).focus();
    });
    expect(dialog.querySelector(".pm-preview-slot .ap")).toBeTruthy();
    const ids = (doButton(row).getAttribute("aria-describedby") ?? "").split(" ");
    const spoken = ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    expect(spoken).toMatch(/^Duração: (rápido|médio|longo)\./); // o tempo fica escondido: sem número de horas
    expect(spoken).not.toMatch(/\d+ h\b|\bhoras?\b/);
  });

  it("tela estreita (celular): a prévia entra no fluxo da própria linha", async () => {
    const user = userEvent.setup();
    const { dialog } = menu(view("centro_cultural", produtor));
    expect(dialog.querySelector(".pm-preview-slot")).toBeNull();
    const row = card(dialog, "work_shift");
    await user.click(infoButton(row));
    expect(row.querySelector(".pm-preview .ap")).toBeTruthy();
  });

  it("o atalho do Mercado leva o foco ao primeiro trabalho sem jogar uma ação", async () => {
    const user = userEvent.setup();
    const { dialog, dispatch } = menu(view("mercado", { job: { jobId: "repositor", xp: 0, promoted: false } }));
    const work = within(dialog).getByRole("list", { name: "Trabalho" });
    const body = dialog.querySelector<HTMLDivElement>(".pm-body")!;
    vi.spyOn(body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 375, 420));
    vi.spyOn(work, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 700, 375, 120));

    await user.click(within(dialog).getByRole("button", { name: "Ver opções de trabalho" }));

    expect(document.activeElement).toBe(within(work).getByRole("button", { name: /^Bico na feira/ }));
    expect(body.scrollTop).toBe(600);
    expect(within(work).getByRole("button", { name: /^Turno de Repositor/ })).toBeTruthy();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("CSS: nenhuma regra da prévia a tira do fluxo (sem `position: absolute` ou `fixed` sobre a lista)", () => {
    const css = ["menu.css", "place-stage.css"].map((file) => readFileSync(`views/town/${file}`, "utf8")).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
    const blocks = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const floating = blocks.filter(([, selector, body]) => /\.pm-preview(?![-\w])|\.ap(?![-\w])/.test(selector) && /position:\s*(absolute|fixed)/.test(body));
    expect(floating.map(([, selector]) => selector.trim())).toEqual([]);
  });
});
