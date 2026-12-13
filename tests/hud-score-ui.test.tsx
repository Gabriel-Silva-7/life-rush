// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { newGame, seatsOfKinds, viewFor } from "../rules";
import type { GameState, PlayerState } from "../rules";
import { hudScoreOf } from "../viewkit/scoreHud";
import { TownHud } from "../views/town/TownHud";
import { fresh, patch, withChosenRoles } from "./helpers";
import { acceptPass, endWeek } from "./ui";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
vi.setConfig({ testTimeout: 30_000 });

/** Largura da tela: o `matchMedia` do jsdom não existe; aqui responde ao corte do telefone (640 px). */
function screenWidth(width: number) {
  vi.stubGlobal("innerWidth", width);
  vi.stubGlobal("matchMedia", (query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query);
    const max = /max-width:\s*(\d+)px/.exec(query);
    const matches = (!min || width >= Number(min[1])) && (!max || width <= Number(max[1]));
    return { matches, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false };
  });
}

/** Partida com o jogador 0 atrás (2º lugar), empregado, em dívida e com estresse alto. */
function behind(): GameState {
  let state = fresh(1);
  state = patch(state, { health: 64, education: 30, happiness: 55, cash: 200, debt: 20, stress: 30, job: { jobId: "atendente", xp: 2, promoted: false } }, 0);
  state = patch(state, { health: 80, education: 40, happiness: 70, cash: 600 }, 1);
  return state;
}

describe("HUD: o que pontua em destaque", () => {
  it("Saúde, Educação, Felicidade e Carreira com nome escrito, cada um com os pontos de scoreOf (Carreira também)", () => {
    const state = behind();
    const score = hudScoreOf(state, 0);
    render(<TownHud state={viewFor(state, 0)} outfit="a" cost={null} score={score} />);
    const list = screen.getByRole("list", { name: "O que dá pontos" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((item) => item.querySelector(".ts-meter-label")?.textContent)).toEqual(["Saúde", "Educação", "Felicidade", "Carreira"]);
    for (const [index, stat] of score.stats.entries()) {
      expect(items[index].getAttribute("aria-label")).toBe(stat.aria);
      const badge = items[index].querySelector(".ts-points");
      if (stat.points === null) expect(badge).toBeNull();
      else expect(badge?.textContent).toBe(`${stat.points} pts`);
    }
    expect(items[3].getAttribute("data-scored")).toBe("true");
    expect(items[3].querySelector(".ts-points")?.textContent).toBe(`${score.stats[3].points} pts`);
    expect(items[3].querySelector(".ts-meter-value")?.textContent).toBe("Atendente");
  });

  it("o dinheiro ganha o selo “= N pts” e o estresse mostra o desconto", () => {
    const state = behind();
    const score = hudScoreOf(state, 0);
    render(<TownHud state={viewFor(state, 0)} outfit="a" cost={null} score={score} />);
    const badge = screen.getByLabelText(score.money.aria);
    expect(badge.textContent).toBe(score.money.text);
    expect(score.stressPenalty).toBeGreaterThan(0);
    const stress = document.querySelector('.ts-meter[data-stat="stress"]')!;
    expect(stress.textContent).toContain(`−${score.stressPenalty} pts`);
    expect(stress.getAttribute("aria-label")).toBe(`Estresse: 30 de 100, tira ${score.stressPenalty} pts`);
  });

  it("chip de posição com texto visível e o mesmo conteúdo no aria-label", () => {
    const state = behind();
    const score = hudScoreOf(state, 0);
    render(<TownHud state={viewFor(state, 0)} outfit="a" cost={null} score={score} />);
    const chip = document.querySelector(".ts-standing")!;
    expect(score.standing.rank).toBe(2);
    // cabeçalho da ficha: "Nome · 2º lugar" e o resto da posição em texto menor; o total fica na pílula ao lado
    const name = viewFor(state, 0).players[0].name;
    expect(chip.textContent).toBe(`${name} · ${score.standing.text.replace(/^(\d+º lugar),/, "$1")}`);
    expect(document.querySelector(".hud-total")?.textContent).toBe(`${score.total} pts`);
    expect(chip.getAttribute("aria-label")).toBe(`Sua posição: ${score.standing.text}. Você tem ${score.total} pontos`);
    expect(chip.textContent).toMatch(/· 2º lugar \d+ pts atrás do líder$/);
  });

  it("sem os dados de pontuação, o HUD não inventa pontos", () => {
    render(<TownHud state={viewFor(behind(), 0)} outfit="a" cost={null} />);
    expect(document.querySelector(".ts-points")).toBeNull();
    expect(document.querySelector(".ts-standing")).toBeNull();
    expect(screen.getByRole("list", { name: "O que dá pontos" }).querySelectorAll("li")).toHaveLength(4);
  });
});

// O jsdom não aplica CSS: a marcação é a mesma nas duas larguras (o layout de cada uma está nas capturas).
describe("HUD na partida (snapshot)", () => {
  for (const width of [390, 1280]) {
    it(`destaques, selo do dinheiro e chip de posição em ${width} px`, () => {
      screenWidth(width);
      render(<App search="" seed={1} initialState={behind()} animate={false} />);
      const hud = document.querySelector(".town-status")!;
      expect(hud.querySelector(".ts-standing")?.textContent).toMatch(/ · 2º lugar /);
      expect(hud.querySelector(".ts-money-points")).toBeTruthy();
      expect(hud.outerHTML).toMatchSnapshot();
    });
  }
});

describe("aviso informativo", () => {
  function openNotice() {
    const game = patch(fresh(1), { pendingEvent: "bonus_surpresa" });
    render(<App search="" seed={1} initialState={{ ...game, news: null }} animate={false} />);
    return screen.getByRole("dialog", { name: /O que vai ser/ });
  }

  function choose(dialog: HTMLElement) {
    fireEvent.click(within(dialog).getByRole("button", { name: /Guardar/ }));
    return document.querySelector<HTMLElement>(".town-toast")!;
  }

  it("some após 4 s e usa uma região live sem tirar o foco", async () => {
    const dialog = openNotice();
    const status = document.querySelector('.proto > div > [role="status"][aria-atomic="true"]');
    expect(status?.textContent).toBe("");
    vi.useFakeTimers();
    act(() => vi.advanceTimersByTime(8000));
    expect(screen.getByRole("dialog", { name: /O que vai ser/ })).toBe(dialog);
    expect(document.activeElement).toBe(dialog);
    choose(dialog);

    const destinations = screen.getByRole("button", { name: "Destinos" });
    destinations.focus();
    expect(document.querySelector('.town-toast [role="status"]')).toBe(status);
    expect(status?.textContent).toMatch(/Guardar/);
    act(() => vi.advanceTimersByTime(3999));
    expect(document.querySelector(".town-toast")).toBeTruthy();
    act(() => vi.advanceTimersByTime(1));
    expect(document.querySelector(".town-toast")).toBeNull();
    expect(status?.isConnected).toBe(true);
    expect(status?.textContent).toMatch(/Guardar/);
    expect(document.activeElement).toBe(destinations);
  });

  it("continua aberto enquanto o botão Fechar tem foco", () => {
    vi.useFakeTimers();
    const toast = choose(openNotice());
    const close = within(toast).getByRole("button", { name: "Fechar aviso" });
    act(() => close.focus());
    act(() => vi.advanceTimersByTime(8000));
    expect(document.activeElement).toBe(close);
    fireEvent.click(close);
    expect(document.querySelector(".town-toast")).toBeNull();
  });

  it("fecha com Esc", () => {
    choose(openNotice());
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.querySelector(".town-toast")).toBeNull();
  });

  it("caminhar não apaga o aviso aberto", () => {
    vi.useFakeTimers();
    const toast = choose(openNotice());
    const text = toast.textContent;
    fireEvent.click(screen.getByRole("button", { name: "Destinos" }));
    const list = screen.getByRole("dialog", { name: "Destinos" });
    fireEvent.click(within(list).getByRole("button", { name: /^Cobertura/ }));
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Cobertura" }), { key: "Escape" });
    expect(document.querySelector(".town-toast")?.textContent).toBe(text);
  });
});

describe("hot-seat: o chip é sempre de quem está com o aparelho", () => {
  it("2 humanos: cada um vê a própria posição depois do “Sou eu”", async () => {
    const user = userEvent.setup();
    const base = newGame(5, seatsOfKinds(["human", "human", "bot", "bot"]));
    let game: GameState = withChosenRoles({ ...base, weather: "normal", players: base.players.map((p): PlayerState => ({ ...p, pendingEvent: null, hours: 60 })) });
    game = patch(game, { health: 90, education: 60, happiness: 80, cash: 700 }, 1);
    const first = hudScoreOf(game, 0).standing.text;
    const second = hudScoreOf(game, 1).standing.text;
    expect(second).toMatch(/^1º lugar/);
    render(<App search="" seed={5} animate={false} initialState={game} />);

    expect(document.querySelector(".ts-turn")?.textContent).toBe(`Vez de ${game.players[0].name}`);
    expect(document.querySelector(".ts-standing")?.getAttribute("aria-label")).toContain(first);

    await endWeek(user);
    expect(document.querySelector(".ts-standing")).toBeNull(); // na passagem, nada de HUD
    await acceptPass(user, game.players[1].name);
    expect(document.querySelector(".ts-turn")?.textContent).toBe(`Vez de ${game.players[1].name}`);
    expect(document.querySelector(".ts-standing")?.getAttribute("aria-label")).toContain(second);
  });
});
