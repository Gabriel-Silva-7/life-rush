// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { onlineConfig, PROTOCOL_VERSION } from "../rules/online";
import type { LiveClient } from "../viewkit/live";
import { FakeLiveServer } from "./live-doubles";
import { chooseFirstRole, closeRentNotice } from "./ui";
import type { UserEvent } from "@testing-library/user-event";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
vi.setConfig({ testTimeout: 120_000 });

// Queda e volta na tela: "Reconectando…" com a espera crescente (o relógio e as esperas do aparelho são falsos), a volta
// ao mesmo lugar redesenhando com o que o servidor manda, o selo "caiu" e o "(automático)" no placar, "Sair da
// partida" com confirmação, outra aba e versão diferente. O servidor é o núcleo de verdade (tests/live-doubles.ts): com
// a semente da sala de teste, Bia (outro aparelho) joga primeiro no lugar 1 e Ana (este navegador) fica no lugar 2.

const reduceMotion = () =>
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: /reduce/.test(query), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));

function openApp(live: LiveClient) {
  render(<App search="" seed={7} animate={false} withSetup withMenu nextSeed={() => 99} live={live} />);
  return userEvent.setup();
}

const onlineButton = () => screen.getByRole("button", { name: /Convidar amigos \(online\)/ }) as HTMLButtonElement;
const seatOf = (server: FakeLiveServer, member: string) => server.room!.members.find((candidate) => candidate.id === member)!.seat!;

async function startMatch(server: FakeLiveServer) {
  reduceMotion();
  const user = openApp(server.client());
  await waitFor(() => expect(onlineButton().disabled).toBe(false));
  await user.click(onlineButton());
  const field = screen.getByLabelText("Seu nome");
  await user.clear(field);
  await user.type(field, "Ana");
  await user.click(screen.getByRole("button", { name: "Criar sala" }));
  await screen.findByRole("heading", { name: "Saguão" });
  const bia = await server.guest("Bia");
  const start = screen.getByRole("button", { name: "Começar a partida" }) as HTMLButtonElement;
  await waitFor(() => expect(start.disabled).toBe(false));
  await user.click(start);
  await waitFor(() => expect(server.room!.phase).toBe("playing"));
  expect(seatOf(server, bia)).toBe(0);
  await screen.findByRole("region", { name: "Placar" });
  return { user, ana: server.browserMember!, bia };
}

/** O começo da vez deste navegador: fecha o que abre sozinho (resumo dos outros, papel, evento, cartas) e fica no mapa. */
async function prelude(user: UserEvent): Promise<void> {
  for (let guard = 0; guard < 12; guard++) {
    const catchUp = screen.queryByRole("button", { name: "Começar a minha vez" });
    if (catchUp) await user.click(catchUp);
    else if (screen.queryByRole("dialog", { name: "Escolha seu papel" })) await chooseFirstRole(user);
    else if (screen.queryByRole("dialog", { name: /O que vai ser/ })) await user.click(document.querySelector<HTMLElement>('.fl-choice:not([aria-disabled="true"])')!);
    else if (document.querySelector('[data-dialog="eviction"], [data-dialog="rent"]')) await closeRentNotice(user);
    else if (document.querySelector('[data-dialog="prank"]')) await user.click(document.querySelector<HTMLElement>('[data-dialog="prank"] .pm-foot button')!);
    else return;
  }
}

const scoreRow = (name: string) => within(screen.getByRole("region", { name: "Placar" })).getByRole("rowheader", { name: new RegExp(`^${name}`) });

describe("reconexão automática", () => {
  it("a conexão cai: “Reconectando…” por cima da partida, espera crescente, e volta ao mesmo lugar redesenhando", async () => {
    const server = new FakeLiveServer();
    await startMatch(server);
    const first = server.browserSocket!;
    server.healthy = false;
    await server.dropBrowser();
    // A partida continua na tela, com o aviso por cima.
    expect(screen.getByText("Reconectando…")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Placar" })).toBeTruthy();
    expect(server.pendingTimers).toEqual([500]);
    // Servidor fora do ar: a espera cresce (0,5 s, 1 s, 2 s, 4 s, 8 s, depois 10 s).
    const waits: number[] = [];
    for (let attempt = 0; attempt < 7; attempt++) {
      waits.push(...server.pendingTimers);
      await server.runTimers();
      await waitFor(() => expect(server.pendingTimers).toHaveLength(1));
    }
    expect(waits).toEqual([500, 1000, 2000, 4000, 8000, 10_000, 10_000]);
    expect(screen.getByText("Reconectando…")).toBeTruthy();
    // O servidor volta: na próxima tentativa, o mesmo lugar (o cookie), e a tela vem do `welcome`.
    server.healthy = true;
    await server.runTimers();
    await waitFor(() => expect(screen.queryByText("Reconectando…")).toBeNull());
    const socket = server.browserSocket!;
    expect(socket).not.toBe(first);
    expect(socket.received.find((message) => message.type === "game")).toMatchObject({ reason: "welcome", you: 1 });
    expect(server.room!.members.find((member) => member.id === server.browserMember)!.connected).toBe(true);
    // A espera zera depois de voltar.
    await server.dropBrowser();
    expect(server.pendingTimers).toEqual([500]);
  });

  it("a aba volta a ficar visível (celular): tenta na hora, sem esperar", async () => {
    const server = new FakeLiveServer();
    await startMatch(server);
    server.healthy = false;
    await server.dropBrowser();
    await server.runTimers();
    await waitFor(() => expect(server.pendingTimers).toEqual([1000]));
    server.healthy = true;
    await server.resume();
    await waitFor(() => expect(screen.queryByText("Reconectando…")).toBeNull());
    expect(server.browserSocket!.received.some((message) => message.type === "game" && message.reason === "welcome")).toBe(true);
  });

  it("depois de 10 min tentando, desiste e oferece “Reconectar”", async () => {
    const server = new FakeLiveServer();
    await startMatch(server);
    server.healthy = false;
    await server.dropBrowser();
    const startedAt = server.now;
    for (let guard = 0; guard < 200 && !screen.queryByText("A conexão com a sala caiu."); guard++) {
      await server.runTimers();
      await waitFor(() => expect(server.pendingTimers.length + (screen.queryByText("A conexão com a sala caiu.") ? 1 : 0)).toBe(1));
    }
    expect(server.now - startedAt).toBeGreaterThanOrEqual(onlineConfig.reconnect.giveUpMs);
    expect(server.pendingTimers).toEqual([]);
    expect(screen.queryByText("Reconectando…")).toBeNull();
    server.healthy = true;
    await userEvent.setup().click(screen.getByRole("button", { name: "Reconectar" }));
    await waitFor(() => expect(screen.queryByText("A conexão com a sala caiu.")).toBeNull());
    await waitFor(() => expect(server.room!.members.find((member) => member.id === server.browserMember)!.connected).toBe(true));
  });
});

describe("quem caiu, para todos", () => {
  it("selo “caiu” no placar; depois de 90 s, “Bia (automático)” no placar e nas jogadas", async () => {
    const server = new FakeLiveServer();
    const { bia } = await startMatch(server);
    await server.input({ type: "disconnect", member: bia });
    await waitFor(() => expect(within(scoreRow("Bia")).getByText("caiu")).toBeTruthy());
    expect(screen.getByRole("list", { name: "Quem está fora" }).textContent).toMatch(/Bia caiu · esperando voltar/);
    // 90 s fora, na vez dela: o automático assume a vez inteira.
    server.now += onlineConfig.autoAfterMs;
    await server.input({ type: "tick" });
    expect(server.room!.game!.turn).toBe(1);
    expect(server.room!.autoTurns).toContainEqual({ player: 0, week: 1 });
    // Na própria vez de Ana: a faixa de quem está fora e o placar também mostram o automático.
    await screen.findByText("Sua vez", undefined, { timeout: 5_000 });
    expect(screen.getByRole("list", { name: "Quem está fora" }).textContent).toMatch(/Bia \(automático\)/);
    const user = userEvent.setup();
    await prelude(user);
    await user.click(screen.getByRole("button", { name: "Placar" }));
    const board = await screen.findByRole("dialog", { name: "Placar" });
    expect(within(board).getByRole("rowheader", { name: /^Bia/ }).textContent).toMatch(/Bia \(automático\)/);
    await user.click(within(board).getByRole("button", { name: "Voltar ao mapa" }));
    // Ela volta: o selo some para todos.
    await server.input({ type: "connect", member: bia });
    await waitFor(() => expect(screen.queryByRole("list", { name: "Quem está fora" })).toBeNull());
  });

  it("as jogadas que o automático fez aparecem como “(automático)” na lista ao vivo", async () => {
    const server = new FakeLiveServer();
    const { bia } = await startMatch(server);
    await server.input({ type: "disconnect", member: bia });
    server.now += onlineConfig.autoAfterMs;
    await server.input({ type: "tick" });
    const steps = server.browserReceived.filter((message) => message.type === "steps" && message.player === 0);
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.every((message) => message.type === "steps" && message.auto)).toBe(true);
    await screen.findByText("Sua vez", undefined, { timeout: 5_000 });
    const user = userEvent.setup();
    await prelude(user);
    await user.click(screen.getByRole("button", { name: "Placar" }));
    const feed = await screen.findByRole("region", { name: "Últimas jogadas" });
    expect(feed.textContent).toMatch(/Bia \(automático\)/);
  });
});

describe("sair da partida", () => {
  it("pede confirmação; confirmar manda sair, volta ao menu e o lugar fica no automático com o nome", async () => {
    const server = new FakeLiveServer();
    const { user, ana } = await startMatch(server);
    await user.click(screen.getByRole("button", { name: "Sair da partida" }));
    const dialog = screen.getByRole("dialog", { name: "Sair da partida?" });
    expect(dialog.textContent).toMatch(/Um bot joga no seu lugar até o fim/);
    expect(dialog.textContent).toMatch(/Ana \(automático\)/);
    await user.click(within(dialog).getByRole("button", { name: "Continuar jogando" }));
    expect(screen.queryByRole("dialog", { name: "Sair da partida?" })).toBeNull();
    expect(server.room!.members.find((member) => member.id === ana)!.left).toBe(false);
    await user.click(screen.getByRole("button", { name: "Sair da partida" }));
    await user.click(within(screen.getByRole("dialog", { name: "Sair da partida?" })).getByRole("button", { name: "Sair da partida" }));
    expect(screen.getByRole("navigation", { name: "Menu do jogo" })).toBeTruthy();
    const member = server.room!.members.find((candidate) => candidate.id === ana)!;
    expect(member.left).toBe(true);
    expect(server.room!.seats![member.seat!].name).toBe("Ana");
    expect(server.pendingTimers).toEqual([]);
  });
});

describe("outra aba e outra versão", () => {
  it("`replaced`: avisa que a sala está em outra aba e NÃO reconecta (senão as abas brigariam pelo lugar)", async () => {
    const server = new FakeLiveServer();
    await startMatch(server);
    const socket = server.browserSocket!;
    await act(async () => {
      socket.deliver({ v: PROTOCOL_VERSION, type: "replaced" });
      socket.serverClose(4001, "replaced");
    });
    expect(screen.getByRole("heading", { name: "Sala aberta em outra aba" })).toBeTruthy();
    expect(screen.getByText(/Continue por lá/)).toBeTruthy();
    expect(server.pendingTimers).toEqual([]);
    await server.resume();
    expect(server.sockets.filter((candidate) => candidate.readyState === 1)).toHaveLength(0);
  });

  it("só o fechamento 4001 (a mensagem se perdeu): mesma coisa", async () => {
    const server = new FakeLiveServer();
    await startMatch(server);
    await act(async () => server.browserSocket!.serverClose(4001, "replaced"));
    expect(screen.getByRole("heading", { name: "Sala aberta em outra aba" })).toBeTruthy();
    expect(server.pendingTimers).toEqual([]);
  });

  it("`outdated` no meio da partida: “Atualize a página”, com o botão que recarrega", async () => {
    const server = new FakeLiveServer();
    const { user } = await startMatch(server);
    await act(async () => server.browserSocket!.deliver({ v: PROTOCOL_VERSION, type: "outdated" }));
    expect(screen.getByRole("heading", { name: "Atualize a página" })).toBeTruthy();
    expect(screen.getByText(/o seu lugar continua guardado/)).toBeTruthy();
    expect(server.pendingTimers).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Atualizar a página" }));
    expect(server.reloads).toBe(1);
  });

  it("só o fechamento 4002: “Atualize a página” também", async () => {
    const server = new FakeLiveServer();
    await startMatch(server);
    await act(async () => server.browserSocket!.serverClose(4002, "outdated"));
    expect(screen.getByRole("heading", { name: "Atualize a página" })).toBeTruthy();
  });
});
