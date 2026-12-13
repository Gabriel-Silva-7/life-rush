// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { effectTextOf, headlineById, newGame, viewFor } from "../rules";
import { TownHud } from "../views/town/TownHud";
import { SummaryPanel } from "../views/flow/Flow";
import { at, endWeek as closeWeek, fresh } from "./helpers";
import { chooseFirstEvent, chooseFirstRole, endWeek, findEventDialog, weekLeft } from "./ui";

afterEach(cleanup);
vi.setConfig({ testTimeout: 60_000 });

/** A primeira semente cuja semana 1 abre com manchete. */
const seedWithNews = (() => {
  for (let seed = 1; seed < 200; seed++) if (newGame(seed).news) return seed;
  throw new Error("nenhuma semente com manchete");
})();

describe("A Gazeta do Corre na interface", () => {
  it("a manchete vira primeiro e dá lugar à escolha pessoal sem gastar tempo", async () => {
    const user = userEvent.setup();
    const news = newGame(seedWithNews).news!;
    const headline = headlineById(news)!;
    render(<App search="" seed={seedWithNews} animate={false} />);
    // no começo da partida a escolha do papel vem antes; o jornal abre a semana logo depois, ainda antes de qualquer ação
    await chooseFirstRole(user);
    const dialog = await screen.findByRole("dialog", { name: headline.headline });
    const card = within(dialog).getByRole("article", { name: headline.headline });
    expect(dialog.textContent).toContain("A Gazeta do Corre");
    expect(card.textContent).toContain(headline.text);
    expect(card.textContent).toContain(effectTextOf(headline));
    expect(dialog.querySelector(".week-card-art picture")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Escolhas" })).toBeNull();
    expect(weekLeft()).toBe("30 h");
    // o selo do HUD acompanha a semana
    expect(document.querySelector(`.ts-news [data-news="${news}"]`)).not.toBeNull();

    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Continuar" }));
    await user.keyboard("{Enter}");
    expect(await findEventDialog(user)).not.toBe(dialog);
    expect(weekLeft()).toBe("30 h");
    await chooseFirstEvent(user);
    expect(screen.queryByRole("article", { name: headline.headline })).toBeNull();
    expect(document.querySelector(`.ts-news [data-news="${news}"]`)).not.toBeNull();

    // fim da semana: o resumo avisa que voltou ao normal
    await endWeek(user);
    const summary = await screen.findByRole("dialog", { name: /Resumo da semana 1/ });
    await user.click(within(summary).getByText("Registro completo"));
    const normal = within(summary).getByLabelText(/voltou ao normal/);
    expect(normal.textContent).toContain(headline.headline);
    expect(normal.textContent).toContain("Voltou ao normal");
  });

  it("sem manchete: nem cartão nem selo", () => {
    render(<TownHud state={viewFor(at(fresh(1), "home"), 0)} outfit="a" cost={null} />);
    expect(document.querySelector(".ts-news")).toBeNull();
  });

  it("selo do HUD: nome do jornal, manchete e efeito no nome acessível", () => {
    const state = { ...at(fresh(1), "home"), news: "greve_centro" };
    render(<TownHud state={viewFor(state, 0)} outfit="a" cost={null} />);
    const badge = document.querySelector<HTMLElement>('.ts-news [data-news="greve_centro"]')!;
    expect(badge.getAttribute("aria-label")).toBe("A Gazeta do Corre: Greve no Centro. Agência fechada nesta semana.");
    expect(badge.textContent).toBe("Greve no Centro");
  });

  it("o resumo de uma semana sem manchete não mostra o aviso", () => {
    const summary = closeWeek(fresh(1)).lastSummary!;
    render(<SummaryPanel summary={{ ...summary, news: null }} />);
    expect(document.querySelector("[data-news-ended]")).toBeNull();
    cleanup();
    render(<SummaryPanel summary={{ ...summary, news: "mutirao_saude" }} />);
    expect(document.querySelector('[data-news-ended="mutirao_saude"]')?.textContent).toContain("Mutirão de saúde");
  });

  it("Greve: a candidatura na Agência mostra o motivo e não é enviada", async () => {
    const user = userEvent.setup();
    const state = { ...at(fresh(1), "agencia"), news: "greve_centro" };
    render(<App search="" seed={1} animate={false} initialState={state} />);
    await user.click(await screen.findByRole("button", { name: "Menu de Agência de empregos" }, { timeout: 10_000 }));
    const offer = document.querySelector<HTMLElement>('.pm-offer[data-action="apply_job"]')!;
    expect(offer.getAttribute("data-blocked")).toBe("place_closed");
    expect(offer.textContent).toContain("Greve no Centro");
  });
});
