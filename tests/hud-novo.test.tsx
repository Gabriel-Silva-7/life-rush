// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import { viewFor } from "../rules";
import { pendingItems, rivalsOf } from "../viewkit/hudCorners";
import { hudScoreFromView } from "../viewkit/scoreHud";
import { playerColor } from "../viewkit/town";
import { TownHud } from "../views/town/TownHud";
import { HudDock } from "../views/town/hud/HudDock";
import { HudRivals } from "../views/town/hud/HudRivals";
import { at, fresh, patch } from "./helpers";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("pendências da semana (pílulas)", () => {
  it("só aparece o que está pendente: refeições, lazer e geladeira no começo; resolvido, some", () => {
    const start = viewFor(fresh(1), 0);
    expect(pendingItems(start).map((p) => p.id)).toEqual(["meals", "leisure", "fridge"]);
    expect(pendingItems(start).find((p) => p.id === "meals")?.pill).toBe("Refeições 0/3");
    const done = viewFor(patch(fresh(1), { mealsThisWeek: 3, leisureThisWeek: 1, equipment: { ...fresh(1).players[0].equipment, fridge: true } }, 0), 0);
    expect(pendingItems(done)).toEqual([]);
  });

  it("a doca mostra as pílulas, o número no botão e o aviso “Antes de encerrar a semana” com o custo", () => {
    const view = viewFor(fresh(1), 0);
    render(<HudDock state={view} preview={null} endWeek={<button type="button">Encerrar semana</button>} />);
    const pills = screen.getByRole("list", { name: "Pendências da semana" });
    expect(within(pills).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Refeições 0/3", "Lazer 0", "Sem geladeira"]);
    expect(document.querySelector(".hud-end-badge")?.textContent).toBe("3");
    const tip = screen.getByRole("tooltip");
    expect(tip.textContent).toContain("Antes de encerrar a semana");
    expect(tip.textContent).toContain("−Saúde, +Estresse");
    expect(tip.textContent).toContain("−Felicidade");
    expect(tip.textContent).toContain("Você pode encerrar mesmo assim.");
    expect(screen.getByLabelText("Horas restantes")).toBeTruthy();
    expect(document.querySelector(".hud-week")?.textContent).toContain("de 12 · 60 h sobrando");
  });

  it("sem pendência, sem pílula e sem número no botão", () => {
    const done = viewFor(patch(fresh(1), { mealsThisWeek: 3, leisureThisWeek: 1, equipment: { ...fresh(1).players[0].equipment, fridge: true } }, 0), 0);
    render(<HudDock state={done} preview={null} endWeek={<button type="button">Encerrar semana</button>} />);
    expect(screen.queryByRole("list", { name: "Pendências da semana" })).toBeNull();
    expect(document.querySelector(".hud-end-badge")).toBeNull();
  });
});

describe("cartão do jogador", () => {
  it("fechado: retrato com selo de posição, nome, dinheiro e quatro mini-barras com ícone, sem números à vista", () => {
    const view = viewFor(fresh(1), 0);
    render(<TownHud state={view} outfit="a" cost={null} score={hudScoreFromView(view)} />);
    const card = document.querySelector(".hud-card")!;
    expect(card.querySelector(".hud-name")?.textContent).toBe(view.players[0].name);
    expect(card.querySelector(".hud-rank")?.textContent).toBe(`${hudScoreFromView(view).standing.rank}º`);
    expect(screen.getByRole("button", { name: `Dinheiro na mão: ${view.player.cash}` })).toBeTruthy();
    const bars = within(screen.getByRole("list", { name: "Atributos" })).getAllByRole("button");
    expect(bars.map((b) => b.getAttribute("aria-label"))).toEqual([`Saúde ${view.player.health}`, `Educação ${view.player.education}`, `Felicidade ${view.player.happiness}`, `Estresse ${view.player.stress}`]);
    // cada barra tem ícone; o número só está no detalhe (tooltip)
    for (const bar of bars) {
      expect(bar.querySelector(".hud-icon")).not.toBeNull();
      expect(bar.querySelector(".hud-bar-track")?.textContent).toBe("");
    }
    expect((document.querySelector(".hud-root") as HTMLElement).style.getPropertyValue("--player-color")).toBe(playerColor(0));
  });

  it("a ficha abre no clique/toque e no teclado, e fecha no ✕, fora dela e com Esc", () => {
    const view = viewFor(fresh(1), 0);
    render(<TownHud state={view} outfit="a" cost={null} score={hudScoreFromView(view)} />);
    const who = screen.getByRole("button", { name: /^Ficha de / });
    const root = document.querySelector<HTMLElement>(".hud-root")!;
    expect(root.dataset.open).toBeUndefined();
    fireEvent.click(who);
    expect(root.dataset.open).toBe("true");
    expect(who.getAttribute("aria-expanded")).toBe("true");
    // a ficha tem posição, pontos, dinheiro, emprego e o estresse
    const ficha = screen.getByRole("group", { name: `Ficha de ${view.players[0].name}` });
    for (const text of ["lugar", "pts", "Mão", "Banco", "Dívida", "Sem emprego", "Estresse"]) expect(ficha.textContent).toContain(text);
    fireEvent.keyDown(ficha, { key: "Escape" });
    expect(root.dataset.open).toBeUndefined();
    fireEvent.click(who);
    fireEvent.click(within(ficha).getByRole("button", { name: "Fechar ficha" }));
    expect(root.dataset.open).toBeUndefined();
  });

  it("hot-seat: trocar de jogador fecha a ficha e mostra o cartão do jogador da vez", () => {
    const state = fresh(1);
    const { rerender } = render(<TownHud state={viewFor(state, 0)} outfit="a" cost={null} />);
    fireEvent.click(screen.getByRole("button", { name: /^Ficha de / }));
    expect(document.querySelector<HTMLElement>(".hud-root")!.dataset.open).toBe("true");
    rerender(<TownHud state={viewFor(state, 1)} outfit="a" cost={null} />);
    const root = document.querySelector<HTMLElement>(".hud-root")!;
    expect(root.dataset.open).toBeUndefined();
    expect(root.dataset.player).toBe("1");
    expect(document.querySelector(".hud-name")?.textContent).toBe(state.players[1].name);
  });
});

describe("rivais", () => {
  it("os outros jogadores na ordem do turno, com o nome sorteado, a posição e o selo de bot", () => {
    const state = fresh(1);
    const view = viewFor(state, 0);
    const rivals = rivalsOf(view);
    expect(rivals.map((r) => r.index)).toEqual(view.order.filter((i) => i !== 0));
    expect(rivals.map((r) => r.name)).toEqual(rivals.map((r) => state.players[r.index].name));
    expect(new Set([...rivals.map((r) => r.rank), hudScoreFromView(view).standing.rank]).size).toBe(4);
    render(<HudRivals state={view} />);
    const list = screen.getByRole("list", { name: "Rivais" });
    const buttons = within(list).getAllByRole("button");
    expect(buttons).toHaveLength(3);
    for (const r of rivals) {
      const item = list.querySelector(`[data-player="${r.index}"]`)!;
      expect(item.getAttribute("data-bot")).toBe(r.bot ? "true" : null);
      expect(Boolean(item.querySelector(".hud-bot"))).toBe(r.bot);
      expect(item.querySelector("button")?.getAttribute("aria-label")).toBe(`${r.name}${r.bot ? ", bot" : ""}: ${r.rank}º lugar, ${r.score} pontos`);
    }
  });

  it("a ficha do rival só traz o que é público (nada de mão, banco ou dívida)", () => {
    const view = viewFor(fresh(1), 0);
    render(<HudRivals state={view} />);
    for (const tip of screen.getAllByRole("tooltip", { hidden: true })) {
      expect(tip.textContent).toMatch(/pts/);
      expect(tip.textContent).not.toMatch(/Mão|Banco|Dívida/);
    }
  });

  it("na tela dividida (fim do hot-seat), todos aparecem", () => {
    const view = { ...viewFor(fresh(1), 0), shared: true };
    expect(rivalsOf(view)).toHaveLength(4);
  });
});

describe("cantos na partida", () => {
  it("botões do canto só com ícone, com o nome no title e no aria-label", async () => {
    render(<App search="" seed={1} initialState={at(fresh(1), "home")} animate={false} />);
    await screen.findByRole("button", { name: /^Mercado, / }, { timeout: 10_000 });
    for (const name of ["Destinos", "Placar"]) {
      const button = screen.getByRole("button", { name });
      expect(button.getAttribute("title")).toBe(name);
      expect(button.querySelector(".hud-icon")).not.toBeNull();
      expect(button.querySelector(".hud-label")?.textContent).toBe(name);
    }
    // placa do lugar: ícone e nome; "Você está em" só para leitor de tela (texto escondido pelo CSS)
    const banner = document.querySelector(".town-banner")!;
    expect(banner.querySelector(".town-banner-pin")).not.toBeNull();
    expect(banner.querySelector(".town-banner-kicker")?.textContent).toBe("Você está em");
    // o menu ☰ do telefone abre e fecha com Esc
    const menu = screen.getByRole("button", { name: "Menu" });
    fireEvent.click(menu);
    expect(menu.getAttribute("aria-expanded")).toBe("true");
    act(() => {
      fireEvent.keyDown(menu, { key: "Escape" });
    });
    expect(menu.getAttribute("aria-expanded")).toBe("false");
  });

  it("hover só com @media (hover: hover) e nada desliza com movimento reduzido", () => {
    const css = readFileSync("views/town/hud/hud-novo.css", "utf8");
    expect(css).toMatch(/@media \(hover: hover\) \{\s*\.hud-bar:hover \.hud-tip/);
    const reduced = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    expect(reduced).toMatch(/transition: none/);
    expect(css).not.toMatch(/\bfilter:/);
  });
});
