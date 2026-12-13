// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { renderTown } from "./town-ui";
import scoring from "../content/scoring.json";
import { newGame, objectiveDefs, possibleScore, scoreOf, setupSession, soloSeats, startSession, viewFor } from "../rules";
import type { ObjectiveId } from "../rules";
import { chooseFirstEvent, findEventDialog, endWeek, nextWeek, weekLeft } from "./ui";
import { ScoreTable } from "../views/flow/Flow";
import { fresh, patch } from "./helpers";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 60_000 });

const hud = (label: RegExp) => screen.getByLabelText(label).textContent;
const objectiveTexts = (ids: readonly ObjectiveId[]) => ids.map((id) => objectiveDefs[id].text);

it("o placar identifica a dívida em aberto mesmo com dinheiro líquido positivo", () => {
  const game = patch(fresh(), { cash: 120, bank: 21, debt: 20 });
  render(<ScoreTable view={viewFor(game, 0)} />);
  const row = screen.getByRole("rowheader", { name: /dívida em aberto/ }).closest("tr")!;
  expect(within(row).getByRole("cell", { name: "$121" })).toBeTruthy();
  expect(screen.getAllByText(/dívida em aberto/)).toHaveLength(1);
});

describe("fluxo da partida solo (cidade)", () => {
  it("abre com o evento da semana, que bloqueia a cidade até a resposta, e a resposta vale", async () => {
    const user = userEvent.setup({ delay: null });
    await renderTown(<App search="" seed={3} animate={false} />);
    const dialog = await findEventDialog();
    expect(within(dialog).getAllByRole("button").length).toBeGreaterThanOrEqual(2);
    expect(within(dialog).getByText(/Semana 1/)).toBeTruthy();
    const before = weekLeft();
    expect(before).toBe("30 h");
    await chooseFirstEvent(user);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getAllByRole("status").some((el) => /:/.test(el.textContent ?? ""))).toBe(true); // texto do que o evento fez
  });

  it("encerrar a semana: bots jogam, resumo da semana, evento da seguinte e 60 h (ou 48/30)", async () => {
    const user = userEvent.setup({ delay: null });
    await renderTown(<App search="" seed={3} animate={false} />);
    await chooseFirstEvent(user);
    await endWeek(user);
    const summary = await screen.findByRole("dialog", { name: /Resumo da semana 1/ });
    expect(within(within(summary).getByRole("list", { name: "Destaques da semana" })).getAllByRole("listitem")).toHaveLength(3);
    const log = within(summary).getByText("Registro completo");
    expect(log.closest("details")?.open).toBe(false);
    await user.click(log);
    expect(log.closest("details")?.open).toBe(true);
    const table = within(summary).getByRole("table", { name: /Resumo da semana 1/ });
    expect(within(table).getAllByRole("row")).toHaveLength(5); // cabeçalho + 4 jogadores
    // os bots aparecem com o nome sorteado e o selo "bot", nunca com o nome do perfil
    const bots = startSession(setupSession(soloSeats(), 3)).session.game!.players.slice(1).map((player) => player.name);
    for (const name of bots) expect(within(summary).getAllByText(name).length).toBeGreaterThan(0);
    expect(within(table).getAllByText("bot", { selector: ".fl-bot-tag" })).toHaveLength(3);
    expect(summary.textContent).not.toMatch(/Bot (Grana|Zen|Estudo)/);
    expect(within(summary).getAllByText(/Desgaste/).length).toBe(4);
    await user.click(within(summary).getByRole("button", { name: "Continuar" }));
    await findEventDialog();
    expect(weekLeft()).toMatch(/^(60|48|30) h$/);
    expect(document.querySelector(".proto-stats dd")?.textContent).toBe("2");
  });

  it("o objetivo secreto só aparece para o dono a partir da semana 4 e nunca o dos outros", async () => {
    const user = userEvent.setup({ delay: null });
    const seed = 3;
    const start = newGame(seed);
    const mine = start.players[0].objective.id;
    const others = start.players.slice(1).map((p) => p.objective.id);
    await renderTown(<App search="" seed={seed} animate={false} />);
    await chooseFirstEvent(user);
    const sees = () => document.body.textContent ?? "";
    for (const week of [1, 2, 3]) {
      await user.click(screen.getByRole("button", { name: "Placar" }));
      const board = await screen.findByRole("dialog", { name: "Placar" });
      expect(within(board).getByText(/será revelado a você na semana 4/)).toBeTruthy();
      expect(sees()).not.toContain("objetivo secreto:");
      await user.click(within(board).getByRole("button", { name: "Voltar ao mapa" }));
      if (week < 3) await nextWeek(user);
    }
    // Fim da semana 3: o resumo já abre a semana 4 com o objetivo revelado, só o do dono.
    await endWeek(user);
    const summary = await screen.findByRole("dialog", { name: /Resumo da semana 3/ });
    expect(within(summary).getByText(new RegExp(`Seu objetivo secreto: ${objectiveDefs[mine].label}`))).toBeTruthy();
    for (const text of objectiveTexts(others)) if (text !== objectiveDefs[mine].text) expect(sees()).not.toContain(text);
    for (const id of others) if (id !== mine) expect(sees()).not.toContain(objectiveDefs[id].label);
    await user.click(within(summary).getByRole("button", { name: "Continuar" }));
    await chooseFirstEvent(user);
    await user.click(screen.getByRole("button", { name: "Placar" }));
    expect(within(await screen.findByRole("dialog", { name: "Placar" })).getByText(/Seu objetivo secreto/)).toBeTruthy();
  });

  it("o placar mostra o total de agora, o quadro por categoria e a tela Como se ganha", async () => {
    const user = userEvent.setup({ delay: null });
    await renderTown(<App search="" seed={5} animate={false} />);
    await chooseFirstEvent(user);
    await user.click(screen.getByRole("button", { name: "Placar" }));
    const dialog = await screen.findByRole("dialog", { name: "Placar" });
    const table = within(dialog).getByRole("table", { name: "Placar da partida" });
    expect(within(table).getByRole("columnheader", { name: "Pontos" })).toBeTruthy();
    const totals = [...table.querySelectorAll<HTMLElement>("td[data-score]")].map((cell) => Number(cell.dataset.score));
    expect(totals).toHaveLength(4);
    const live = viewFor(newGame(5), 0).players.map((player) => player.score);
    expect(totals[1]).toBe(live[1]); // um bot ainda não jogou: o total dele é o do começo da partida
    expect(live[1]).toBe(scoreOf(newGame(5).players[1]).score);
    const boards = dialog.querySelectorAll(".sc-board");
    expect(boards).toHaveLength(4);
    expect(boards[0].textContent).toContain(`de ${possibleScore} pontos`);
    expect(boards[0].querySelector('[data-category="pet"]')?.textContent).toContain("0 de 30");
    // O papel de cada jogador é público no quadro (o nome e os pontos), depois da escolha.
    for (const board of boards) expect(board.querySelector('[data-category="role"] .sc-role')).toBeTruthy();
    expect(boards[0].querySelector('[data-category="missions"]')?.textContent).toContain("+30 em breve");

    await user.click(within(dialog).getByRole("button", { name: "Como se ganha" }));
    const how = within(dialog).getByRole("region", { name: "Como se ganha" });
    for (const id of scoring.order as (keyof typeof scoring.categories)[]) {
      const def = scoring.categories[id];
      expect(within(how).getByText(def.how)).toBeTruthy();
    }
    expect(how.textContent).toContain(`Teto da partida: ${possibleScore} pontos`);
    expect(how.textContent).toContain("antes da penalidade de Estresse");
    expect(within(how).getByText(/menor número de lugar/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Voltar aos pontos" }));
    expect(dialog.querySelectorAll(".sc-board")).toHaveLength(4);
  });

  it("joga até o resultado com três bots em 12 semanas exatas; Novo jogo recomeça do zero", async () => {
    const user = userEvent.setup({ delay: null });
    await renderTown(<App search="" seed={5} animate={false} nextSeed={() => 9} />);
    await chooseFirstEvent(user);
    for (let week = 1; week < 12; week++) await nextWeek(user);
    expect(document.querySelector(".proto-stats dd")?.textContent).toBe("12");
    await endWeek(user);
    const result = await screen.findByRole("dialog", { name: "Fim de jogo" });
    expect(within(result).getByText(/menor número de lugar/)).toBeTruthy();
    const ranking = within(result).getByRole("list", { name: "Classificação final" });
    expect(within(ranking).getAllByText(/^Objetivo (não )?cumprido$/)).toHaveLength(4);
    const scoreboard = within(result).getByRole("table", { name: "Placar da partida" });
    expect(within(scoreboard).getByRole("columnheader", { name: "Pontos" })).toBeTruthy();
    // Um quadro por jogador, com todas as categorias (as que ainda não existem aparecem como "em breve").
    const boards = result.querySelectorAll(".sc-board");
    expect(boards).toHaveLength(4);
    for (const board of boards) {
      expect(board.querySelectorAll(".sc-row")).toHaveLength(11);
      expect(board.querySelector('[data-category="stress"]')?.textContent).toMatch(/^Estresse(0|−\d+) de −30$/);
      // Pet: os pontos do pet de cada um, com o selo do pet (ou nada) junto do nome da categoria.
      expect(board.querySelector('[data-category="pet"]')?.textContent).toMatch(/^Pet.* de 30$/);
    }
    expect(within(result).getAllByRole("listitem").filter((li) => li.hasAttribute("data-rank"))).toHaveLength(4);
    expect(within(result).getByText(/venceu/)).toBeTruthy();
    expect(document.querySelector(".proto-stats dd")?.textContent).toBe("12"); // nunca a semana 13
    // Depois do fim nada mais anda.
    expect(screen.queryByRole("button", { name: "Continuar" })).toBeNull();

    await user.click(within(result).getByRole("button", { name: "Novo jogo" }));
    await findEventDialog();
    expect(document.querySelector(".proto-stats dd")?.textContent).toBe("1");
    expect(hud(/^Mão:/)).toBe("120");
    expect(weekLeft()).toBe("30 h");
  }, 180_000);

  it("a mesma semente e as mesmas entradas repetem o resultado", async () => {
    async function play() {
      const user = userEvent.setup({ delay: null });
      const { unmount } = await renderTown(<App search="" seed={21} animate={false} />);
      await chooseFirstEvent(user);
      for (let week = 1; week < 12; week++) await nextWeek(user);
      await endWeek(user);
      const text = (await screen.findByRole("dialog", { name: "Fim de jogo" })).textContent;
      unmount();
      return text;
    }
    expect(await play()).toBe(await play());
  }, 240_000);
});

describe("fluxo da partida solo (vista Null)", () => {
  it("resolve o evento, encerra a semana, vê o resumo e o placar, e chega ao resultado", async () => {
    const user = userEvent.setup({ delay: null });
    render(<App search="?view=null" seed={3} animate={false} />);
    const event = screen.getByRole("region", { name: "Evento da semana" });
    expect(within(screen.getByRole("region", { name: "Placar" })).getByText(/será revelado a você na semana 4/)).toBeTruthy();
    await user.click(within(event).getAllByRole("button").find((b) => b.getAttribute("aria-disabled") !== "true")!);
    expect(screen.queryByRole("region", { name: "Evento da semana" })).toBeNull();

    await endWeek(user);
    expect(screen.getByRole("region", { name: "Resumo da semana 1" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Continuar" }));
    expect(screen.queryByRole("region", { name: /Resumo/ })).toBeNull();
    expect(screen.getByRole("region", { name: "Evento da semana" })).toBeTruthy();

    for (let week = 2; week <= 12; week++) {
      const choice = within(screen.getByRole("region", { name: "Evento da semana" })).getAllByRole("button").find((b) => b.getAttribute("aria-disabled") !== "true")!;
      await user.click(choice);
      await endWeek(user);
      if (week < 12) await user.click(screen.getByRole("button", { name: "Continuar" }));
    }
    const result = screen.getByRole("region", { name: "Fim de jogo" });
    expect(within(result).getAllByRole("listitem").filter((li) => li.hasAttribute("data-rank"))).toHaveLength(4);
    await user.click(within(result).getByRole("button", { name: "Novo jogo" }));
    expect(screen.getByRole("region", { name: "Evento da semana" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Fim de jogo" })).toBeNull();
  });
});
