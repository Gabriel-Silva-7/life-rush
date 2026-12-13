// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UserEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { legalActions, objectiveDefs } from "../rules";
import type { Action, GameState, ObjectiveId, PlayerState } from "../rules";
import type { Room, ServerMessage } from "../rules/online";
import type { LiveClient } from "../viewkit/live";
import { createSoundEngine, recipes, SoundProvider } from "../viewkit/sound";
import type { SoundEngine } from "../viewkit/sound";
import { makeEnv } from "./audio-doubles";
import { devText } from "./dev-text";
import { FakeLiveServer } from "./live-doubles";
import { chooseFirstRole, closeRentNotice, endWeek, skipLastChance } from "./ui";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
vi.setConfig({ testTimeout: 240_000 });

// A partida online no cliente: a `view` do servidor no lugar da sessão local. O servidor é o núcleo de verdade da sala
// (`roomReduce`) atrás do fetch e do WebSocket falsos (tests/live-doubles.ts). Com a semente da sala de teste, Bia
// (outro aparelho) fica no lugar 1 e joga primeiro; o navegador do teste (Ana, anfitriã) fica no lugar 2; os bots, nos
// lugares 3 e 4. A vista é a cidade, com movimento reduzido (o replay ao vivo vira lista; a vez de Ana é o jogo de sempre).

/** Movimento reduzido: a vez dos outros vira a lista em texto. */
const reduceMotion = () =>
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: /reduce/.test(query), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));

function openApp(live: LiveClient, sound?: SoundEngine) {
  const app = <App search="" seed={7} animate={false} withSetup withMenu nextSeed={() => 99} live={live} />;
  render(sound ? <SoundProvider engine={sound}>{app}</SoundProvider> : app);
  return userEvent.setup();
}

const onlineButton = () => screen.getByRole("button", { name: /Convidar amigos \(online\)/ }) as HTMLButtonElement;
const seatOf = (server: FakeLiveServer, member: string) => server.room!.members.find((candidate) => candidate.id === member)!.seat!;
const gameOf = (server: FakeLiveServer) => server.room!.game!;

/** Ana cria a sala pelo navegador, Bia entra por outro aparelho e Ana começa a partida. */
async function startMatch(server: FakeLiveServer, sound?: SoundEngine) {
  reduceMotion();
  const user = openApp(server.client(), sound);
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
  const ana = server.browserMember!;
  expect(seatOf(server, bia)).toBe(0);
  expect(seatOf(server, ana)).toBe(1);
  return { user, ana, bia };
}

/**
 * A vez de um humano de outro aparelho, jogada pelo servidor de teste: responde o que trava a vez (papel, evento, multa,
 * cartas) e, com `moves`, anda e faz uma ação antes de encerrar.
 */
async function guestTurn(server: FakeLiveServer, member: string, moves = 0, end = true): Promise<void> {
  let done = 0;
  for (let guard = 0; guard < 40; guard++) {
    server.replant();
    const room = server.room!;
    const game = room.game!;
    const seat = seatOf(server, member);
    if (room.phase !== "playing" || game.turn !== seat) return;
    const me = game.players[seat];
    const legal = legalActions(game);
    let action: Action;
    if (me.role.id === null && me.role.offer.length > 0) action = { type: "ChooseRole", roleId: me.role.offer[0] };
    else if (me.pendingEvent) action = legal[0] ?? { type: "EndWeek" };
    else if (me.prank.fineDue) action = { type: "ResolveFine", pay: true };
    else if (me.housing.evictionCard || me.housing.rentNotice) action = { type: "CloseRentNotice" };
    else if (me.prank.notices.length > 0) action = { type: "DismissPranks" };
    else if (done < moves) {
      action = (done % 2 === 0 ? legal.find((item) => item.type === "Walk") : legal.find((item) => item.type === "DoAction")) ?? { type: "EndWeek" };
      done++;
    } else if (end) action = { type: "EndWeek" };
    else return;
    await server.act(member, action as unknown as Record<string, unknown>);
  }
  throw new Error("a vez do outro humano não terminou");
}

/** A vez do navegador pela tela: fecha o que abre no começo (resumo dos outros, papel, evento, cartas) e encerra. */
async function browserTurn(user: UserEvent): Promise<void> {
  await browserPrelude(user);
  await endWeek(user);
}

/** O começo da vez do navegador: fecha o resumo dos outros, o papel, o evento e as cartas, e fica no mapa. */
async function browserPrelude(user: UserEvent): Promise<void> {
  await screen.findByText("Sua vez", undefined, { timeout: 5_000 });
  for (let guard = 0; guard < 12; guard++) {
    const catchUp = screen.queryByRole("button", { name: "Começar a minha vez" });
    if (catchUp) {
      await user.click(catchUp);
      continue;
    }
    if (screen.queryByRole("dialog", { name: "Escolha seu papel" })) {
      await chooseFirstRole(user);
      continue;
    }
    if (screen.queryByRole("dialog", { name: "Última chance" })) {
      await skipLastChance(user);
      continue;
    }
    if (screen.queryByRole("dialog", { name: /O que vai ser/ })) {
      const choice = document.querySelector<HTMLElement>('.fl-choice:not([aria-disabled="true"])');
      if (!choice) throw new Error("nenhuma escolha disponível");
      await user.click(choice);
      continue;
    }
    if (document.querySelector('[data-dialog="eviction"], [data-dialog="rent"]')) {
      await closeRentNotice(user);
      continue;
    }
    const prank = document.querySelector<HTMLElement>('[data-dialog="prank"]');
    if (prank) {
      await user.click(prank.querySelector<HTMLElement>(".pm-foot button")!);
      continue;
    }
    break;
  }
}

/** Fecha o resumo da semana, se estiver na tela. */
async function closeSummary(user: UserEvent): Promise<boolean> {
  const summary = screen.queryByRole("dialog", { name: /^Resumo da semana/ });
  if (!summary) return false;
  await user.click(within(summary).getByRole("button", { name: "Continuar" }));
  return true;
}

/** Joga até o fim: Bia pelo servidor, Ana pela tela; `check` roda depois de cada vez. */
async function playToEnd(server: FakeLiveServer, user: UserEvent, ana: string, bia: string, check: () => void = () => undefined): Promise<number> {
  let summaries = 0;
  for (let guard = 0; guard < 400; guard++) {
    if (server.room!.phase !== "playing") return summaries;
    if (await closeSummary(user)) {
      summaries++;
      continue;
    }
    const turn = gameOf(server).turn;
    if (turn === seatOf(server, bia)) await guestTurn(server, bia, 2);
    else if (turn === seatOf(server, ana)) await browserTurn(user);
    else throw new Error(`a vez parou num bot (lugar ${turn})`);
    check();
  }
  throw new Error("a partida não terminou");
}

const stepsFor = (messages: readonly ServerMessage[], player: number) =>
  messages.flatMap((message) => (message.type === "steps" && message.player === player ? message.steps : []));

describe("partida online: do começo ao fim", () => {
  it("2 humanos e 2 bots até o resultado; resumo para todos; “Jogar de novo” volta ao saguão com os mesmos lugares", async () => {
    const server = new FakeLiveServer();
    const { user, ana, bia } = await startMatch(server);
    const summaries = await playToEnd(server, user, ana, bia);
    expect(server.room!.phase).toBe("ended");
    // Um resumo por virada de semana (a última vira o resultado).
    expect(summaries).toBe(gameOf(server).week - 1);
    // Quem abriu cada semana avisou que estava pronto ao fechar o resumo.
    expect(server.browserReceived.length).toBeGreaterThan(0);
    const sent = server.sockets.flatMap((socket) => socket.sent);
    expect(sent.some((message) => message.type === "ready")).toBe(true);

    const result = await screen.findByRole("dialog", { name: "Fim de jogo" });
    const ranking = within(result).getByRole("list", { name: "Classificação final" }).querySelectorAll("li");
    expect(ranking).toHaveLength(4);
    const mine = [...ranking].find((row) => row.getAttribute("data-player") === "1")!;
    expect(mine.textContent).toContain("(você)");
    // O próprio objetivo aparece; dos outros, só se cumpriram.
    const own = gameOf(server).players[1].objective.id;
    expect(result.textContent).toContain(objectiveDefs[own].label);
    for (const row of ranking) expect(row.textContent).toMatch(/Objetivo (não )?cumprido/);
    for (const [index, player] of gameOf(server).players.entries()) {
      if (index !== 1 && player.objective.id !== own) expect(result.textContent).not.toContain(objectiveDefs[player.objective.id].label);
    }
    expect(result.querySelector(".pm-foot")?.textContent).not.toMatch(devText);

    await user.click(within(result).getByRole("button", { name: "Jogar de novo" }));
    expect(await screen.findByRole("heading", { name: "Saguão" })).toBeTruthy();
    expect(server.room!.phase).toBe("lobby");
    expect(server.room!.members.map((member) => member.name)).toEqual(["Ana", "Bia"]);
    expect(server.room!.game).toBeNull();
    const seats = within(screen.getByRole("region", { name: /Lugares/ })).getAllByRole("listitem").map((item) => item.textContent);
    expect(seats[0]).toMatch(/Ana.*anfitrião/);
    expect(seats[1]).toMatch(/Bia.*online/);
    expect(server.guestInbox.get(bia)?.at(-1)?.type).toBe("lobby");
    // E dá para começar outra partida, com outra semente.
    await user.click(screen.getByRole("button", { name: "Começar a partida" }));
    await waitFor(() => expect(server.room!.phase).toBe("playing"));
    expect(server.room!.seed).not.toBe(7);
  });

  it("quem não é anfitrião vê o resultado e “Sair” volta à tela inicial", async () => {
    reduceMotion();
    const server = new FakeLiveServer();
    const bia = server.hostedBy("Bia");
    const user = openApp(server.client());
    await waitFor(() => expect(onlineButton().disabled).toBe(false));
    await user.click(onlineButton());
    await user.type(screen.getByLabelText("Recebeu um código?"), "K7P2QX");
    await user.click(screen.getByRole("button", { name: "Entrar na sala" }));
    await user.type(await screen.findByLabelText("Seu nome"), "Ana");
    await user.click(screen.getByRole("button", { name: "Entrar" }));
    await screen.findByRole("heading", { name: "Saguão" });
    await server.message(bia, { type: "start" });
    const ana = server.browserMember!;
    // As duas vezes humanas pelo servidor: Ana só assiste.
    for (let guard = 0; guard < 200 && server.room!.phase === "playing"; guard++) {
      const turn = gameOf(server).turn;
      await guestTurn(server, turn === seatOf(server, bia) ? bia : ana);
    }
    const result = await screen.findByRole("dialog", { name: "Fim de jogo" });
    expect(within(result).queryByRole("button", { name: "Jogar de novo" })).toBeNull();
    expect(result.textContent).toMatch(/Bia \(anfitrião\) pode chamar/);
    await user.click(within(result).getByRole("button", { name: "Sair" }));
    expect(screen.getByRole("navigation", { name: "Menu do jogo" })).toBeTruthy();
    expect(server.browserSocket).toBeUndefined();
  });
});

describe("partida online: a própria vez", () => {
  it("agir na própria vez: a tela só muda com a `view` nova; “enviando…” depois de 300 ms sem resposta", async () => {
    const server = new FakeLiveServer();
    const { user, bia } = await startMatch(server);
    await guestTurn(server, bia);
    await screen.findByText("Sua vez");
    const dialog = await screen.findByRole("dialog", { name: "Escolha seu papel" });
    const pick = dialog.querySelector<HTMLElement>(".rl-pick")!;
    server.hold = true;
    await user.click(pick);
    // Sem resposta: nada muda na tela (o cliente não prevê o resultado).
    expect(screen.getByRole("dialog", { name: "Escolha seu papel" })).toBeTruthy();
    const act = server.browserSocket!.sent.at(-1)!;
    expect(act.type).toBe("act");
    expect(act.type === "act" && act.action).toEqual({ type: "ChooseRole", roleId: gameOf(server).players[1].role.offer[0] });
    expect(act.type === "act" && "by" in act.action).toBe(false);
    expect(screen.queryByText("enviando…")).toBeNull();
    expect(await screen.findByText("enviando…", undefined, { timeout: 2_000 })).toBeTruthy();
    expect(pick.getAttribute("data-sending")).toBe("enviando…");
    await server.release();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Escolha seu papel" })).toBeNull());
    expect(screen.queryByText("enviando…")).toBeNull();
    expect(pick.getAttribute("data-sending")).toBeNull();
    expect(gameOf(server).players[1].role.id).not.toBeNull();
    // O evento pessoal da semana chega só a Ana, na vez dela.
    expect(await screen.findByRole("dialog", { name: /O que vai ser/ })).toBeTruthy();
  });

  it("recusa do servidor: só quem agiu a vê, e a tela não muda", async () => {
    const server = new FakeLiveServer();
    const { user, bia } = await startMatch(server);
    await guestTurn(server, bia);
    await browserOpening(user);
    const hoursBefore = gameOf(server).players[1].hours;
    // Entre o clique e o servidor, Ana fica sem horas: o servidor recusa a viagem pelo motivo do motor.
    server.hold = true;
    await user.click(await screen.findByRole("button", { name: "Destinos" }));
    await user.click(screen.getByRole("dialog", { name: "Destinos" }).querySelector<HTMLElement>('button[data-place="padaria"]')!);
    server.room = withPlayer(server.room!, 1, { hours: 0 });
    await server.release();
    const rejected = server.browserSocket!.received.filter((message) => message.type === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0].type === "rejected" && rejected[0].reason).toBe("insufficient_hours");
    expect(await screen.findByText(/Nada mudou|insuficientes|Não dá mais tempo/)).toBeTruthy();
    expect(server.guestInbox.get(bia)?.some((message) => message.type === "rejected")).toBe(false);
    server.room = withPlayer(server.room!, 1, { hours: hoursBefore });
  });

  it("evento pessoal e Banca do Zoeiro com alvo: a intenção vai ao servidor, e nada disso chega aos outros na hora", async () => {
    const server = new FakeLiveServer();
    const { user, bia } = await startMatch(server);
    await guestTurn(server, bia);
    await screen.findByText("Sua vez");
    await chooseFirstRole(user);
    // Ana responde o evento já no Terminal (o servidor a põe lá antes da resposta).
    server.plant = (room) => {
      server.plant = null;
      return withPlayer(room, 1, { placeId: "terminal" });
    };
    const event = await screen.findByRole("dialog", { name: /O que vai ser/ });
    const eventId = gameOf(server).players[1].pendingEvent;
    await user.click(event.querySelector<HTMLElement>('.fl-choice:not([aria-disabled="true"])')!);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /O que vai ser/ })).toBeNull());
    await closeRentNotice(user);
    const sentEvent = server.browserSocket!.sent.find((message) => message.type === "act" && message.action.type === "ChooseEvent");
    expect(sentEvent).toBeTruthy();
    // Bia não recebe a escolha do evento pessoal (nem o id dele).
    const biaInbox = server.guestInbox.get(bia) ?? [];
    expect(stepsFor(biaInbox, 1).some((step) => step.kind === "event")).toBe(false);
    expect(JSON.stringify(biaInbox)).not.toContain(String(eventId));

    await user.click(await screen.findByRole("button", { name: "Menu de Terminal" }));
    const menu = await screen.findByRole("dialog", { name: /Terminal/ });
    const counter = within(menu).getByRole("group", { name: "Balcão Banca do Zoeiro" });
    const target = within(counter).getAllByRole("radio").find((radio) => radio.textContent?.includes("Bia"))!;
    await user.click(target);
    const cashBefore = gameOf(server).players[1].cash;
    const seenByBia = (server.guestInbox.get(bia) ?? []).length;
    await user.click(within(counter.querySelector<HTMLElement>('[data-prank="trote"]')!).getByRole("button"));
    const prank = server.browserSocket!.sent.at(-1)!;
    expect(prank.type === "act" && prank.action).toEqual({ type: "Prank", effect: "trote", target: 0 });
    await waitFor(() => expect(gameOf(server).players[1].cash).toBeLessThan(cashBefore));
    // O alvo não é avisado na hora (nenhuma carta e nenhum passo com a pegadinha), e quem assiste não a vê.
    const afterPrank = (server.guestInbox.get(bia) ?? []).slice(seenByBia);
    expect(afterPrank.length).toBeGreaterThan(0);
    for (const message of afterPrank) {
      if (message.type === "game") expect(message.view.player.prank.notices).toEqual([]);
      if (message.type === "steps") expect(JSON.stringify(message.steps)).not.toContain("trote");
    }
    // Ana encerra; quando a vez de Bia começar (na semana seguinte, depois de Ana e dos bots), a carta chega só a ela.
    await user.keyboard("{Escape}");
    await endWeek(user);
    await closeSummary(user);
    await browserTurn(user);
    await waitFor(() => expect(gameOf(server).turn).toBe(0));
    const biaGame = [...(server.guestInbox.get(bia) ?? [])].reverse().find((message) => message.type === "game");
    expect(biaGame?.type === "game" && biaGame.view.player.prank.notices.length).toBeGreaterThan(0);
    expect(server.browserReceived.filter((message) => message.type === "game").at(-1)?.type === "game").toBe(true);
  });
});

/** Ana fecha o que abre no começo da vez dela (papel, evento, cartas) e fica no mapa. */
async function browserOpening(user: UserEvent): Promise<void> {
  await screen.findByText("Sua vez");
  await chooseFirstRole(user);
  const event = await screen.findByRole("dialog", { name: /O que vai ser/ });
  await user.click(event.querySelector<HTMLElement>('.fl-choice:not([aria-disabled="true"])')!);
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /O que vai ser/ })).toBeNull());
  await closeRentNotice(user);
}

function withPlayer(room: Room, index: number, fields: Partial<PlayerState>): Room {
  const game = room.game!;
  const players = game.players.map((player, at) => (at === index ? { ...player, ...fields } : player));
  return { ...room, game: { ...game, players } as GameState };
}

describe("partida online: quem assiste", () => {
  it("vê a vez de outro humano passo a passo, sem dinheiro nem evento pessoal, e a dos bots inteira", async () => {
    const server = new FakeLiveServer();
    const { user, bia } = await startMatch(server);
    // Ana assiste: o HUD diz de quem é a vez.
    const side = await screen.findByRole("complementary", { name: "Partida ao vivo" });
    expect(side.textContent).toMatch(/Vez de Bia/);
    await guestTurn(server, bia, 0, false);
    expect(gameOf(server).turn).toBe(0);
    // Bia escolheu o papel e respondeu o evento: nada disso aparece passo a passo para Ana.
    expect(stepsFor(server.browserReceived, 0).some((step) => step.kind === "event")).toBe(false);
    const legal = legalActions(gameOf(server));
    const walk = legal.find((action) => action.type === "Walk")!;
    await server.act(bia, walk as unknown as Record<string, unknown>);
    const live = screen.getByRole("region", { name: /Vez de Bia, ao vivo/ });
    expect(live.textContent).toMatch(/Foi .* para/);
    const doAction = legalActions(gameOf(server)).find((action) => action.type === "DoAction")!;
    await server.act(bia, doAction as unknown as Record<string, unknown>);
    // Os passos de Bia chegam mascarados: sem tarifa, sem dinheiro, sem geladeira.
    for (const step of stepsFor(server.browserReceived, 0)) {
      if (step.kind === "travel") expect(step.fare).toBeNull();
      if (step.kind === "result") expect([step.event.deltas.money, step.event.deltas.fridge, step.event.deltas.meals]).toEqual([0, 0, 0]);
    }
    // As linhas da vez de Bia não têm dinheiro (o placar ao lado mostra só o total público de cada um).
    expect(screen.getByRole("region", { name: /Vez de Bia, ao vivo/ }).querySelector(".rp-turn")?.textContent).not.toMatch(/\$/);
    await guestTurn(server, bia, 0);
    // Agora é a vez de Ana; depois dela, os bots jogam no servidor e chegam inteiros.
    await browserTurn(user);
    const bots = server.browserReceived.filter((message) => message.type === "turn");
    expect(bots.length).toBeGreaterThanOrEqual(2);
    expect(bots.every((message) => message.type === "turn" && message.turn.kind === "bot" && !message.turn.masked)).toBe(true);
    await closeSummary(user);
    // Semana 2: Ana abre a semana; as últimas jogadas dos outros ficam no placar dela.
    await browserPrelude(user);
    await user.click(screen.getByRole("button", { name: "Placar" }));
    const feed = await screen.findByRole("region", { name: "Últimas jogadas" });
    for (const message of bots) if (message.type === "turn") expect(feed.textContent).toContain(message.turn.name);
    expect(feed.textContent).toContain("Bia");
  });

  it("quem volta à sala no meio da vez de outro vê a vez até ali", async () => {
    const server = new FakeLiveServer();
    const { bia } = await startMatch(server);
    await guestTurn(server, bia, 0, false);
    const walk = legalActions(gameOf(server)).find((action) => action.type === "Walk")!;
    await server.act(bia, walk as unknown as Record<string, unknown>);
    await server.dropBrowser();
    expect(screen.getByText("Reconectando…")).toBeTruthy();
    await server.runTimers();
    await waitFor(() => expect(screen.queryByText("Reconectando…")).toBeNull());
    const welcome = server.browserSocket!.received.find((message) => message.type === "game");
    expect(welcome?.type === "game" && welcome.reason).toBe("welcome");
    expect(welcome?.type === "game" && welcome.live?.player).toBe(0);
    const live = await screen.findByRole("region", { name: /Vez de Bia, ao vivo/ });
    expect(live.textContent).toMatch(/Foi .* para/);
  });
});

describe("relógio por vez", () => {
  it.each([true, false])("quem assiste recebe o relógio, conta e avisa uma vez com som ligado=%s", async (enabled) => {
    const server = new FakeLiveServer();
    const env = makeEnv();
    const sound = createSoundEngine(env.deps);
    sound.setEnabled(enabled);
    sound.noteGesture();
    const { bia } = await startMatch(server, sound);
    const timer = screen.getByRole("timer", { name: "Tempo restante da vez" });
    expect(timer.textContent).toContain("3:00");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    await server.message(bia, { type: "ready" });
    act(() => vi.advanceTimersByTime(149_000));
    expect(timer.textContent).toContain("0:31");
    expect(timer.dataset.warning).toBe("false");
    const heard = () => env.contexts[0]?.oscillators.length ?? 0;
    const before = heard();
    act(() => vi.advanceTimersByTime(1_000));
    expect(timer.textContent).toContain("0:30");
    expect(timer.dataset.warning).toBe("true");
    expect(heard() - before).toBe(enabled ? recipes.clockWarning.length : 0);

    server.now += 149_500;
    await server.input({ type: "connect", member: bia });
    expect(timer.textContent).toContain("0:31");
    act(() => vi.advanceTimersByTime(500));
    expect(timer.textContent).toContain("0:30");
    expect(heard() - before).toBe(enabled ? recipes.clockWarning.length : 0);
    act(() => vi.advanceTimersByTime(40_000));
    expect(timer.textContent).toContain("0:00");
  });
});

describe("partida online: fim da semana", () => {
  it("o resumo aparece para todos; quem abre a semana manda `ready` depois de ver o que os outros fizeram", async () => {
    const server = new FakeLiveServer();
    const { user, ana, bia } = await startMatch(server);
    await guestTurn(server, bia, 2);
    await browserTurn(user);
    // Os bots fecharam a semana 1: Ana e Bia recebem o resumo na mesma entrada.
    await screen.findByRole("dialog", { name: "Resumo da semana 1" });
    const biaSummary = (server.guestInbox.get(bia) ?? []).filter((message) => message.type === "game" && message.view.lastSummary?.week === 1);
    expect(biaSummary.length).toBeGreaterThan(0);
    const game = gameOf(server);
    expect(game.week).toBe(2);
    const first = game.order[0];
    expect(game.turn).toBe(first);
    const readyBefore = server.browserSocket!.sent.filter((message) => message.type === "ready").length;
    await closeSummary(user);
    expect(server.browserSocket!.sent.filter((message) => message.type === "ready")).toHaveLength(readyBefore);
    if (first !== seatOf(server, ana)) await guestTurn(server, bia, 0);
    // A vez de Ana começa com o que mudou para ela e o que os outros fizeram (na versão pública).
    const catchUp = await screen.findByRole("dialog", { name: "Desde a sua última vez" });
    expect(catchUp.textContent).toMatch(/Os outros jogaram/);
    for (const seat of server.room!.seats!.slice(2)) expect(catchUp.textContent).toContain(seat.name);
    expect(catchUp.textContent).toMatch(/Virada da semana 1/);
    await user.click(within(catchUp).getByRole("button", { name: "Começar a minha vez" }));
    expect(screen.queryByRole("dialog", { name: "Desde a sua última vez" })).toBeNull();
    expect(server.browserSocket!.sent.filter((message) => message.type === "ready")).toHaveLength(readyBefore + 1);
    expect(server.room!.turnClock?.readyAt).not.toBeNull();
    expect(screen.getByRole("timer", { name: "Tempo restante da vez" }).textContent).toContain("3:00");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Segredos

const OWN_OBJECTIVE: ObjectiveId = "sage";
const OTHER_OBJECTIVE: ObjectiveId = "bonvivant";
const BIA = { cash: 7_100_011, bank: 7_200_023, debt: 7_300_037, event: "SEGREDO_EVT_BIA" };
const ANA_CASH = 7_400_041;

/** Os segredos de Bia (e um de Ana, para a varredura não ser vazia) plantados no servidor antes de cada entrada. */
function plantSecrets(room: Room): Room {
  const game = room.game!;
  const players = game.players.map((player, index): PlayerState => {
    if (index === 1) return { ...player, cash: ANA_CASH, objective: { ...player.objective, id: OWN_OBJECTIVE, revealed: true } };
    if (index !== 0) return { ...player, objective: { ...player.objective, id: OWN_OBJECTIVE } };
    // O evento pendente de Bia só enquanto ela não joga (um id que não existe travaria a vez dela).
    const idle = game.turn !== 0 && game.phase === "playing";
    const pendingEvent = idle ? BIA.event : player.pendingEvent === BIA.event ? null : player.pendingEvent;
    return { ...player, cash: BIA.cash, bank: BIA.bank, debt: BIA.debt, pendingEvent, objective: { ...player.objective, id: OTHER_OBJECTIVE, revealed: true } };
  });
  return { ...room, game: { ...game, players } };
}

const variants = (value: number) => [String(value), value.toLocaleString("pt-BR"), value.toLocaleString("en-US")];

function sweep(server: FakeLiveServer): void {
  const dom = document.body.innerHTML;
  const state = JSON.stringify(server.browserReceived);
  const secrets = [...variants(BIA.cash), ...variants(BIA.bank), ...variants(BIA.debt), BIA.event, `"${OTHER_OBJECTIVE}"`, objectiveDefs[OTHER_OBJECTIVE].label, objectiveDefs[OTHER_OBJECTIVE].text];
  for (const secret of secrets) {
    if (dom.includes(secret)) throw new Error(`Segredo de Bia na tela de Ana: ${secret}`);
    if (state.includes(secret)) throw new Error(`Segredo de Bia no estado do cliente de Ana: ${secret}`);
  }
  for (const banned of ["rngState", '"seed"']) expect(state).not.toContain(banned);
}

describe("partida online: segredos", () => {
  it("nenhum segredo de outro humano (dinheiro, banco, dívida, evento pessoal, objetivo) chega à tela nem ao estado do cliente", async () => {
    const server = new FakeLiveServer();
    const { user, ana, bia } = await startMatch(server);
    server.plant = plantSecrets;
    server.replant();
    let ownSeen = false;
    await playToEnd(server, user, ana, bia, () => {
      sweep(server);
      ownSeen ||= variants(ANA_CASH).some((value) => document.body.innerHTML.includes(value));
    });
    sweep(server);
    // A varredura não é vazia: o dinheiro de Ana e o objetivo dela aparecem para ela.
    expect(ownSeen).toBe(true);
    expect(JSON.stringify(server.browserReceived)).toContain(String(ANA_CASH));
    const result = await screen.findByRole("dialog", { name: "Fim de jogo" });
    expect(result.textContent).toContain(objectiveDefs[OWN_OBJECTIVE].label);
  });
});
