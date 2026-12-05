// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UserEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { eventById, newGame, objectiveDefs, objectiveIds, seatsOfKinds } from "../rules";
import type { GameState, Seats } from "../rules";
import { chooseFirstEvent } from "./ui";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 90_000 });

const seatsFor = (humans: readonly number[]): Seats => seatsOfKinds([0, 1, 2, 3].map((slot) => (humans.includes(slot) ? "human" : "bot")));
const bodyText = () => document.body.textContent ?? "";
const objectiveLabels = objectiveIds.map((id) => objectiveDefs[id].label);
const objectiveTexts = objectiveIds.map((id) => objectiveDefs[id].text);

const passDialog = (name: string) => screen.findByRole("dialog", { name: `Passe o aparelho para ${name}` });
async function acceptPass(user: UserEvent, name: string) {
  const dialog = await passDialog(name);
  await user.click(within(dialog).getByRole("button", { name: `Sou ${name}, começar` }));
}
const endTurn = (user: UserEvent) => user.click(screen.getByRole("button", { name: "Encerrar semana" }));

/** Com a tela de passagem ativa, o DOM é só o diálogo: nada do estado de ninguém (texto, atributos, aria). */
function expectOnlyPass(name: string, state: GameState, next: number) {
  const player = state.players[next];
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  const dialog = screen.getByRole("dialog");
  expect(dialog.getAttribute("aria-modal")).toBe("true");
  expect(bodyText().replace(/\s+/g, " ").trim()).toMatch(new RegExp(`^(Início da partida|Fim da vez|Nova semana)\\s*Passe o aparelho para ${name}\\s*Sou ${name}, começar$`));
  expect(document.querySelectorAll("[aria-label]")).toHaveLength(0);
  expect(document.querySelector("[data-event],[data-objective],[data-weather],[data-player],[aria-live]")).toBeNull();
  expect(document.querySelector("table, ul, ol, dl, canvas, svg:not([aria-hidden])")).toBeNull();
  expect(screen.queryByLabelText("Mapa")).toBeNull();
  const html = document.body.innerHTML;
  for (const text of [...objectiveLabels, ...objectiveTexts, "Horas", "Dinheiro", "Saúde", "Placar", "Resumo", "Semana", "$"]) expect(html).not.toContain(text);
  expect(html).not.toContain(player.objective.id);
  if (player.pendingEvent) {
    const def = eventById(player.pendingEvent)!;
    expect(html).not.toContain(def.label);
    expect(html).not.toContain(def.id);
  }
}

describe("tela de configuração", () => {
  it("abre com o padrão solo (1 humano + Bot Grana + Bot Zen + Bot Estudo), 4 lugares, nomes Jogador N e os nomes dos bots", () => {
    render(<App search="" seed={3} animate={false} withSetup />);
    expect(screen.getByRole("heading", { name: "Quem joga?" })).toBeTruthy();
    const seats = screen.getAllByRole("group").filter((el) => el.tagName === "FIELDSET");
    expect(seats).toHaveLength(4);
    const state = seats.map((seat) => ({
      kind: (within(seat).getByRole("radio", { name: "Humano" }) as HTMLInputElement).checked ? "human" : "bot",
      name: (within(seat).getByRole("textbox") as HTMLInputElement).value,
    }));
    expect(state).toEqual([{ kind: "human", name: "Jogador 1" }, { kind: "bot", name: "Bot Grana" }, { kind: "bot", name: "Bot Zen" }, { kind: "bot", name: "Bot Estudo" }]);
    expect(screen.getByRole("button", { name: "Começar a partida" }).hasAttribute("disabled")).toBe(false);
    expect(bodyText()).toMatch(/1 humano contra 3 bots: a partida solo, sem passar o aparelho/);
    expect(bodyText()).toMatch(/4 lugares, nenhum vago/);
  });

  it("exige ao menos 1 humano: sem humano o botão fica desligado e o motivo aparece", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={3} animate={false} withSetup />);
    await user.click(screen.getAllByRole("radio", { name: "Bot" })[0]);
    expect(screen.getByRole("button", { name: "Começar a partida" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("status").textContent).toBe("Escolha ao menos 1 humano.");
    await user.click(screen.getAllByRole("radio", { name: "Humano" })[2]);
    expect(screen.getByRole("button", { name: "Começar a partida" }).hasAttribute("disabled")).toBe(false);
    expect(screen.getByRole("status").textContent).toMatch(/1 humano/);
  });

  it("nomes duplicados desligam o botão; nome vazio vira o padrão do lugar; trocar o tipo troca o nome-padrão", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={3} animate={false} withSetup />);
    const names = () => screen.getAllByRole("textbox") as HTMLInputElement[];
    await user.clear(names()[1]);
    await user.type(names()[1], "jogador 1");
    expect(screen.getByRole("status").textContent).toMatch(/mesmo nome/);
    expect(screen.getByRole("button", { name: "Começar a partida" }).hasAttribute("disabled")).toBe(true);
    await user.clear(names()[1]);
    expect(screen.getByRole("button", { name: "Começar a partida" }).hasAttribute("disabled")).toBe(false); // vazio = padrão
    await user.click(screen.getAllByRole("radio", { name: "Humano" })[1]);
    expect(names()[1].value).toBe("Jogador 2");
    await user.clear(names()[1]);
    await user.type(names()[1], "Ana");
    await user.click(screen.getAllByRole("radio", { name: "Bot" })[1]);
    expect(names()[1].value).toBe("Ana"); // nome digitado fica
    expect(names()[1].maxLength).toBe(16);
  });

  it("as 4 combinações pela tela: 4, 3, 2 e 1 humano valem; os bots seguem a ordem dos perfis e acompanham os nomes-padrão", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={3} animate={false} withSetup />);
    const names = () => (screen.getAllByRole("textbox") as HTMLInputElement[]).map((input) => input.value);
    const start = screen.getByRole("button", { name: "Começar a partida" });
    for (const slot of [1, 2, 3]) await user.click(screen.getAllByRole("radio", { name: "Humano" })[slot]);
    expect(names()).toEqual(["Jogador 1", "Jogador 2", "Jogador 3", "Jogador 4"]);
    expect(screen.getByRole("status").textContent).toBe("4 humanos, sem bots: o aparelho passa de um para outro.");
    expect(start.hasAttribute("disabled")).toBe(false);
    await user.click(screen.getAllByRole("radio", { name: "Bot" })[3]);
    expect(names()).toEqual(["Jogador 1", "Jogador 2", "Jogador 3", "Bot Grana"]);
    expect(screen.getByRole("status").textContent).toMatch(/3 humanos e 1 bot/);
    await user.click(screen.getAllByRole("radio", { name: "Bot" })[1]); // bot nos lugares 2 e 4: perfis na ordem (grana, zen)
    expect(names()).toEqual(["Jogador 1", "Bot Grana", "Jogador 3", "Bot Zen"]);
    expect(screen.getByRole("status").textContent).toMatch(/2 humanos e 2 bots/);
    await user.click(screen.getAllByRole("radio", { name: "Bot" })[2]);
    expect(names()).toEqual(["Jogador 1", "Bot Grana", "Bot Zen", "Bot Estudo"]);
    expect(screen.getByRole("status").textContent).toMatch(/1 humano contra 3 bots/);
    await user.click(screen.getAllByRole("radio", { name: "Bot" })[0]); // 0 humanos: recusado
    expect(screen.getByRole("status").textContent).toBe("Escolha ao menos 1 humano.");
    expect(start.hasAttribute("disabled")).toBe(true);
    expect(document.querySelectorAll("fieldset")).toHaveLength(4);
  });

  it("começar sem mexer em nada: partida solo, sem tela de passagem, o nome do humano é Jogador 1", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={3} animate={false} withSetup />);
    await user.click(screen.getByRole("button", { name: "Começar a partida" }));
    await screen.findByRole("dialog", { name: /O que vai ser/ });
    expect(screen.queryByRole("dialog", { name: /Passe o aparelho/ })).toBeNull();
    expect(screen.queryByText(/Vez de/)).toBeNull(); // sem 2+ humanos não há "vez de"
    await chooseFirstEvent(user);
    await endTurn(user);
    await user.click(await screen.findByRole("button", { name: "Continuar" })); // resumo (o fluxo solo de sempre)
    await chooseFirstEvent(user);
    expect(screen.queryByRole("dialog", { name: /Passe o aparelho/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Placar" }));
    const board = await screen.findByRole("dialog", { name: "Placar" });
    expect(within(board).getByText("Jogador 1")).toBeTruthy();
  });
});

describe("passagem do aparelho (2 humanos + 1 bot)", () => {
  const seats = seatsFor([0, 1]);
  const first = newGame(5, seats);

  it("a partida abre na passagem para o primeiro humano, com o diálogo modal sozinho na tela e o foco no botão", async () => {
    render(<App search="" seed={5} animate={false} seats={seats} />);
    const dialog = await passDialog("Jogador 1");
    expectOnlyPass("Jogador 1", first, 0);
    const button = within(dialog).getByRole("button", { name: "Sou Jogador 1, começar" });
    expect(document.activeElement).toBe(button);
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
    expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)!.textContent).toBe("Passe o aparelho para Jogador 1");
  });

  it("teclado e toque: Tab fica preso no botão, Esc não fecha, Enter e Espaço confirmam", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={5} animate={false} seats={seats} />);
    const dialog = await passDialog("Jogador 1");
    const button = within(dialog).getByRole("button", { name: "Sou Jogador 1, começar" });
    await user.tab();
    expect(document.activeElement).toBe(button);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(button);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: /Passe o aparelho/ })).toBeTruthy();
    await user.keyboard("{Enter}");
    await screen.findByRole("dialog", { name: /O que vai ser/ });
    expect(screen.queryByRole("dialog", { name: /Passe o aparelho/ })).toBeNull();

    // Espaço no segundo humano
    await chooseFirstEvent(user);
    await endTurn(user);
    const second = await passDialog("Jogador 2");
    expect(document.activeElement).toBe(within(second).getByRole("button"));
    await user.keyboard(" ");
    await screen.findByRole("dialog", { name: /O que vai ser/ });
    expect(screen.getByText(/Vez de/).textContent).toBe("Vez de Jogador 2");
  });

  it("ao fim do turno o aparelho passa; durante a passagem nada do próximo jogador nem do anterior fica no DOM", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={5} animate={false} seats={seats} />);
    await acceptPass(user, "Jogador 1");
    expect(screen.getByText(/Vez de/).textContent).toBe("Vez de Jogador 1");
    await chooseFirstEvent(user);
    // o HUD do jogador 1 existe agora (e some inteiro na passagem)
    expect(screen.getByLabelText("Horas restantes")).toBeTruthy();
    await endTurn(user);
    await passDialog("Jogador 2");
    expectOnlyPass("Jogador 2", game(5, seats), 1);
    expect(bodyText()).not.toContain("Jogador 1"); // nem o jogador que acabou de jogar fica na tela

    await acceptPass(user, "Jogador 2");
    // o evento dele é o PESSOAL dele
    const dialog = await screen.findByRole("dialog", { name: /O que vai ser/ });
    expect(dialog.querySelector("[data-event]")?.getAttribute("data-event")).toBe(first.players[1].pendingEvent);
    expect(screen.getByText(/Vez de/).textContent).toBe("Vez de Jogador 2");
  });

  it("fecha a semana: o resumo público vem antes da passagem para o primeiro humano da semana seguinte, que abre com o evento DELE", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={5} animate={false} seats={seats} />);
    await acceptPass(user, "Jogador 1");
    await chooseFirstEvent(user);
    await endTurn(user);
    await acceptPass(user, "Jogador 2");
    await chooseFirstEvent(user);
    await endTurn(user); // o bot do lugar 3 joga sozinho e a semana fecha

    const summary = await screen.findByRole("dialog", { name: "Resumo da semana 1" });
    expect(within(summary).getAllByRole("row")).toHaveLength(5); // cabeçalho + 4 jogadores
    expect(within(summary).getAllByText("Bot Zen").length).toBeGreaterThan(0);
    const text = summary.textContent ?? "";
    expect(text).not.toContain("(você)");
    for (const hidden of [...objectiveLabels, ...objectiveTexts, "objetivo"]) expect(text).not.toContain(hidden);
    expect(screen.queryByLabelText("Mapa")).toBeNull();
    expect(screen.queryByLabelText("Horas restantes")).toBeNull();
    await user.click(within(summary).getByRole("button", { name: "Continuar" }));

    await passDialog("Jogador 1");
    expect(bodyText()).not.toMatch(/Resumo|Horas/);
    await acceptPass(user, "Jogador 1");
    const event = await screen.findByRole("dialog", { name: /O que vai ser/ });
    expect(event.textContent).toMatch(/Semana 2/);
    expect(document.querySelector(".proto-stats dd")?.textContent).toBe("2");
  });
});

describe("bots no meio da fila e o fim de jogo", () => {
  it("bot no lugar do meio não pede passagem: do Jogador 1 direto para o Jogador 3", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={5} animate={false} seats={seatsFor([0, 2])} />);
    await acceptPass(user, "Jogador 1");
    await chooseFirstEvent(user);
    await endTurn(user);
    expect(await passDialog("Jogador 3")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: /Bot Grana/ })).toBeNull();
    expect(bodyText()).not.toContain("Bot Grana");
  });

  it("4 humanos até o placar final: 12 semanas, passagem para o 4º, resultado de 4 para todos, só diz SE cada um cumpriu o objetivo", async () => {
    const user = userEvent.setup();
    const seats = seatsFor([0, 1, 2, 3]);
    let passedToFourth = 0;
    render(<App search="" seed={9} animate={false} seats={seats} />);
    for (let guard = 0; ; guard++) {
      if (guard > 250) throw new Error("a partida não terminou");
      const dialog = screen.queryByRole("dialog");
      const name = dialog?.getAttribute("data-dialog");
      if (name === "result") break;
      if (name === "pass") {
        if (/Jogador 4/.test(dialog!.textContent ?? "")) {
          passedToFourth++;
          expectOnlyPass("Jogador 4", newGame(9, seats), 3);
        }
        await user.click(within(dialog!).getByRole("button"));
      }
      else if (name === "summary") await user.click(within(dialog!).getByRole("button", { name: "Continuar" }));
      else if (name === "event") await chooseFirstEvent(user);
      else await endTurn(user);
    }
    const result = screen.getByRole("dialog", { name: "Fim de jogo" });
    const ranking = within(result).getByRole("list", { name: "Classificação final" });
    expect(within(ranking).getAllByText(/Estresse (0|−\d+)/)).toHaveLength(4);
    const scoreboard = within(result).getByRole("table", { name: "Placar da partida" });
    expect(within(scoreboard).getAllByText("Desconto de estresse")).toHaveLength(4);
    expect(within(result).getByRole("list", { name: "Classificação final" }).querySelectorAll("li")).toHaveLength(4);
    expect(passedToFourth).toBe(12); // o 4º humano recebeu o aparelho uma vez por semana
    const text = result.textContent ?? "";
    expect(text).not.toContain("(você)");
    expect(text).not.toContain("Você venceu");
    expect(text).toMatch(/venceu\./);
    for (const hidden of [...objectiveLabels, ...objectiveTexts, "Seu objetivo"]) expect(text).not.toContain(hidden);
    expect(text).toMatch(/Objetivo (\+\d+|não cumprido)/);
    expect(text).toMatch(/Empate: objetivo cumprido, mais dinheiro, mais Saúde/);
    expect(document.querySelector("[data-objective]")).toBeNull();
    expect(screen.queryByLabelText("Mapa")).toBeNull();
    expect(screen.queryByRole("dialog", { name: /Passe o aparelho/ })).toBeNull();
  });

  it("Novo jogo volta à configuração mantendo a escolha de lugares e os nomes; a mesma semente repete a partida", async () => {
    const user = userEvent.setup();
    const seats = seatsOfKinds(["human", "human", "bot", "human"], ["Ana", "Beto", undefined, "Cris"]);
    const ended = endedGame(seats);
    const { unmount } = render(<App search="" seed={7} animate={false} initialState={ended} nextSeed={() => 42} withSetup />);
    // jogo retomado na semana 12: encerrar a vez de cada humano fecha a partida
    await endTurn(user);
    await acceptPass(user, "Beto");
    await endTurn(user);
    await acceptPass(user, "Cris");
    await endTurn(user);
    await screen.findByRole("dialog", { name: "Fim de jogo" });
    await user.click(screen.getByRole("button", { name: "Novo jogo" }));
    expect(screen.getByRole("heading", { name: "Quem joga?" })).toBeTruthy();
    const kinds = screen.getAllByRole("group").filter((el) => el.tagName === "FIELDSET").map((seat) => (within(seat).getByRole("radio", { name: "Humano" }) as HTMLInputElement).checked);
    expect(kinds).toEqual([true, true, false, true]);
    expect((screen.getAllByRole("textbox") as HTMLInputElement[]).map((input) => input.value)).toEqual(["Ana", "Beto", "Bot Grana", "Cris"]);
    await user.click(screen.getByRole("button", { name: "Começar a partida" }));
    await passDialog("Ana");
    unmount();

    // mesma semente e mesmos lugares: a partida se repete (o mesmo evento da semana 1 para cada humano)
    const events: string[] = [];
    for (let run = 0; run < 2; run++) {
      const view = render(<App search="" seed={42} animate={false} seats={seats} />);
      await acceptPass(user, "Ana");
      const dialog = await screen.findByRole("dialog", { name: /O que vai ser/ });
      events.push(dialog.querySelector("[data-event]")!.getAttribute("data-event")!);
      view.unmount();
    }
    expect(events[0]).toBe(events[1]);
    expect(events[0]).toBe(newGame(42, seats).players[0].pendingEvent);
  });
});

describe("objetivo secreto na interface", () => {
  const seats = seatsFor([0, 1, 2, 3]);
  const base = newGame(3, seats);
  const mine = (index: number) => objectiveDefs[base.players[index].objective.id];
  // O 4º lugar repete um dos três tipos: quem tem o mesmo tipo do jogador da vez não é "objetivo alheio".
  const others = (index: number) => base.players.filter((_, i) => i !== index).map((p) => objectiveDefs[p.objective.id]).filter((def) => def.label !== mine(index).label);
  const open = (week: number, turn: number): GameState => ({
    ...base,
    week,
    turn,
    players: base.players.map((player) => ({ ...player, pendingEvent: null, objective: { ...player.objective, revealed: week >= 4 } })),
  });

  it.each([0, 1, 2, 3])("semana 4: o jogador %i vê SÓ o próprio objetivo (no placar), nunca o dos outros", async (index) => {
    const user = userEvent.setup();
    render(<App search="" seed={3} animate={false} initialState={open(4, index)} />);
    await user.click(screen.getByRole("button", { name: "Placar" }));
    const board = await screen.findByRole("dialog", { name: "Placar" });
    const text = board.textContent ?? "";
    expect(text).toContain(`Seu objetivo secreto: ${mine(index).label}`);
    for (const other of others(index)) {
      expect(text).not.toContain(other.text);
      expect(text).not.toContain(other.label);
    }
    for (const other of others(index)) expect(bodyText()).not.toContain(other.text);
  });

  it.each([1, 2, 3])("semana %i: nem o próprio objetivo aparece antes da semana 4", async (week) => {
    const user = userEvent.setup();
    render(<App search="" seed={3} animate={false} initialState={open(week, 0)} />);
    await user.click(screen.getByRole("button", { name: "Placar" }));
    const board = await screen.findByRole("dialog", { name: "Placar" });
    expect(board.textContent).toMatch(/será revelado a você na semana 4/);
    for (const label of objectiveLabels) expect(bodyText()).not.toContain(label);
  });
});

describe("vista Null respeita a mesma passagem", () => {
  it("2 humanos em ?view=null: a passagem cobre o diagnóstico e nada vaza", async () => {
    const user = userEvent.setup();
    const seats = seatsFor([0, 1]);
    render(<App search="?view=null" seed={5} animate={false} seats={seats} />);
    expectOnlyPass("Jogador 1", game(5, seats), 0);
    expect(screen.queryByRole("heading", { name: "Placar" })).toBeNull();
    await acceptPass(user, "Jogador 1");
    expect(screen.getByRole("heading", { name: "Placar" })).toBeTruthy();
    expect(screen.getByText(/Vez de/).textContent).toBe("Vez de Jogador 1");
    await user.click(document.querySelector<HTMLElement>('.fl-choice:not([aria-disabled="true"])')!); // a vista Null mostra o evento em linha
    await endTurn(user);
    expectOnlyPass("Jogador 2", game(5, seats), 1);
    expect(screen.queryByRole("heading", { name: "Placar" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Encerrar semana/ })).toBeNull();
  });
});

/** Estado inicial do jogo com os lugares dados (sem tocar nas regras). */
function game(seed: number, seats: Seats): GameState {
  return newGame(seed, seats);
}

/** Semana 12, vez do lugar 0, sem evento pendente: o próximo EndWeek de cada humano fecha a partida. */
function endedGame(seats: Seats): GameState {
  const state = newGame(8, seats);
  return { ...state, week: 12, players: state.players.map((player) => ({ ...player, pendingEvent: null })) };
}
