// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import balance from "../content/balance.json";
import scoring from "../content/scoring.json";
import { newGame, runBots, scoreOf, standingsOf } from "../rules";
import type { GameState } from "../rules";
import { App } from "../src/App";
import { chanceLines, finalWeekBanner } from "../viewkit/lastChance";
import { endWeek, fresh } from "./helpers";
import { closeRentNotice, endWeek as endWeekUi, findEventDialog, passWeekEffects } from "./ui";

afterEach(cleanup);
vi.setConfig({ testTimeout: 60_000 });

/** Partida solo na abertura da semana `week`, já com os bots que vêm antes do humano jogados. */
function soloAt(week: number, seed = 1): GameState {
  let state = fresh(seed);
  while (state.week < week) state = endWeek(state, false);
  return runBots(state).state;
}

const lastChanceDialog = () => screen.queryByRole("dialog", { name: "Última chance" });

/** Retomar uma partida mostra antes o resumo da semana anterior ainda não visto: fecha-o. */
async function skipSummary(user: ReturnType<typeof userEvent.setup>, week: number) {
  await passWeekEffects(user);
  const summary = await screen.findByRole("dialog", { name: `Resumo da semana ${week}` });
  expect(lastChanceDialog()).toBeNull();
  await user.click(within(summary).getByRole("button", { name: "Continuar" }));
  // 11 semanas sem pagar o aluguel abrem as cartas do aluguel e do despejo (se a "Última chance" não vier antes)
  await closeRentNotice(user);
}

describe("aviso “ÚLTIMA SEMANA!” e tela “Última chance”", () => {
  it("não aparecem antes da última semana", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} initialState={soloAt(balance.weeks - 1)} animate={false} />);
    await skipSummary(user, balance.weeks - 2);
    await screen.findByRole("button", { name: /^Encerrar semana$/ });
    expect(lastChanceDialog()).toBeNull();
    expect(document.body.textContent).not.toContain(finalWeekBanner);
  });

  it("abrem uma vez na semana 12, com o placar provisório certo e o que ainda vale ponto; Continuar segue o jogo", async () => {
    const user = userEvent.setup();
    const state = soloAt(balance.weeks, 3);
    expect(state.turn).toBe(0);
    render(<App search="" seed={3} initialState={state} animate={false} />);
    await skipSummary(user, balance.weeks - 1);
    const dialog = await screen.findByRole("dialog", { name: "Última chance" });
    expect(within(dialog).getByText(finalWeekBanner)).toBeTruthy();
    expect(dialog.querySelector("[data-final-week]")?.getAttribute("data-final-week")).toBe(String(balance.weeks));

    // placar: do líder ao último, com a pontuação de agora
    const expected = standingsOf(state.players, state.order);
    const rows = [...dialog.querySelectorAll<HTMLElement>(".lw-standings li")];
    expect(rows.map((row) => Number(row.dataset.player))).toEqual(expected.map((row) => row.player));
    const shown = (n: number) => (n < 0 ? `−${-n}` : String(n));
    expect(rows.map((row) => row.querySelector(".lw-score")?.textContent)).toEqual(expected.map((row) => shown(row.score)));
    expect(rows.map((row) => row.querySelector(".lw-score")?.textContent)).toEqual(expected.map((row) => shown(scoreOf(state.players[row.player]).score)));
    expect(rows.find((row) => row.dataset.player === "0")?.getAttribute("aria-current")).toBe("true");

    // o que ainda vale ponto: as linhas são as do jogador que vê
    const items = [...dialog.querySelectorAll<HTMLElement>(".lw-room li")];
    expect(items.map((item) => item.dataset.category)).toEqual(scoring.order);
    const health = items.find((item) => item.dataset.category === "health")!;
    const healthPoints = scoreOf(state.players[0]).breakdown.health;
    expect(health.textContent).toContain(`${healthPoints} pontos hoje`);
    expect(dialog.querySelector(".lw-order")?.getAttribute("data-order")).toBe(state.order.join(","));

    await user.click(within(dialog).getByRole("button", { name: "Continuar" }));
    expect(lastChanceDialog()).toBeNull();
    await closeRentNotice(user);
    // não volta a abrir: o jogo segue no mapa
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: /^Encerrar semana$/ })).toBeTruthy();
  });

  it("com evento pendente, o evento da semana vem depois da “Última chance”", async () => {
    const user = userEvent.setup();
    const state = soloAt(balance.weeks, 4);
    const eventId = newGame(4).players[0].pendingEvent!;
    render(<App search="" seed={4} initialState={{ ...state, players: state.players.map((p, i) => (i === 0 ? { ...p, pendingEvent: eventId } : p)) }} animate={false} />);
    await skipSummary(user, balance.weeks - 1);
    const dialog = await screen.findByRole("dialog", { name: "Última chance" });
    expect(screen.queryByRole("dialog", { name: /O que vai ser/ })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Continuar" }));
    expect(await findEventDialog(user)).toBeTruthy();
  });

  it("na semana 12 o placar do botão Placar também mostra a “Última chance”", async () => {
    const user = userEvent.setup();
    const state = soloAt(balance.weeks, 2);
    render(<App search="" seed={2} initialState={{ ...state, players: state.players.map((p) => ({ ...p, pendingEvent: null })) }} animate={false} />);
    await skipSummary(user, balance.weeks - 1);
    await user.click(within(await screen.findByRole("dialog", { name: "Última chance" })).getByRole("button", { name: "Continuar" }));
    await closeRentNotice(user);
    await user.click(screen.getByRole("button", { name: "Placar" }));
    const board = await screen.findByRole("dialog", { name: "Placar" });
    expect(board.querySelector("[data-last-chance]")).not.toBeNull();
    expect(board.textContent).not.toContain(finalWeekBanner);
  });

  it("chega pela virada da semana 11: o resumo vem antes, depois o aviso", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} initialState={soloAt(balance.weeks - 1)} animate={false} />);
    await skipSummary(user, balance.weeks - 2);
    await endWeekUi(user);
    await passWeekEffects(user);
  const summary = await screen.findByRole("dialog", { name: `Resumo da semana ${balance.weeks - 1}` });
    expect(lastChanceDialog()).toBeNull();
    await user.click(within(summary).getByRole("button", { name: "Continuar" }));
    expect(await screen.findByRole("dialog", { name: "Última chance" })).toBeTruthy();
  });

  it("textos das linhas: Estresse devolve pontos, objetivo cumprido pede para manter", () => {
    const lines = chanceLines(
      [
        { id: "stress", points: -10, ceiling: 0, room: 10, step: { amount: 10, points: 5 } },
        { id: "missions", points: 0, ceiling: 20, room: 20, step: { amount: 1, points: 20 } },
        { id: "health", points: 110, ceiling: 110, room: 0, step: { amount: 10, points: 0 } },
      ],
      { id: "sage", current: 70, threshold: 60, met: true },
    );
    expect(lines[0].hint).toBe("−10 de Estresse devolve 5 pontos (até 10 pontos).");
    expect(lines[1].hint).toContain("Já cumprido (70 de 60)");
    expect(lines[1].hint).toContain("+20");
    expect(lines[2].hint).toBe("Já no máximo.");
    const saver = chanceLines([{ id: "missions", points: 0, ceiling: 20, room: 20, step: { amount: 1, points: 20 } }], { id: "saver", current: -40, threshold: 1300, met: false });
    expect(saver[0].hint).toContain("−$40 de $1300");
    expect(chanceLines([{ id: "health", points: -3, ceiling: 0, room: 3, step: null }], null)[0].now).toBe("−3 pontos hoje");
  });
});

describe("movimento reduzido", () => {
  it("o aviso só anima fora do prefers-reduced-motion", () => {
    const css = readFileSync("views/flow/lastweek.css", "utf8");
    const block = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    expect(block).toContain(".lw-banner");
    expect(block).toMatch(/animation:\s*none/);
    expect(css.replace(block, "")).toMatch(/animation:\s*lw-stamp/);
  });
});
