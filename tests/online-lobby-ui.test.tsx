// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { currentContentVersion } from "../rules";
import { PROTOCOL_VERSION } from "../rules/online";
import { liveFlagOn, liveFromEnv, normalizeRoomCode, roomCodeFromSearch, roomLink, searchWithRoom, socketUrl } from "../viewkit/live";
import type { LiveClient } from "../viewkit/live";
import { createAccountController } from "../viewkit/account";
import { FakeServer, settle, Store } from "./account-doubles";
import { devText } from "./dev-text";
import { API, FakeLiveServer, ORIGIN } from "./live-doubles";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
vi.setConfig({ testTimeout: 60_000 });

// "Convidar amigos": o botão no menu, criar a sala, o link, a entrada pelo link e o saguão ao vivo. O servidor é o
// núcleo de verdade da sala atrás de um fetch e de um WebSocket falsos (tests/live-doubles.ts).

function openApp(live: LiveClient | undefined, search = "?view=null", accounts?: ReturnType<typeof createAccountController>) {
  render(<App search={search} seed={7} animate={false} withSetup withMenu nextSeed={() => 99} live={live} accounts={accounts} />);
  return userEvent.setup();
}

const menuButtons = () => within(screen.getByRole("navigation", { name: "Menu do jogo" })).getAllByRole("button").map((button) => button.textContent);
const onlineButton = () => screen.getByRole("button", { name: /Convidar amigos \(online\)/ }) as HTMLButtonElement;
const seatItems = () => within(screen.getByRole("region", { name: /Lugares/ })).getAllByRole("listitem");
const seatTexts = () => seatItems().map((item) => item.textContent);

async function createRoom(server: FakeLiveServer, name = "Ana", deps: Parameters<FakeLiveServer["client"]>[0] = {}) {
  const live = server.client(deps);
  const user = openApp(live);
  await waitFor(() => expect(onlineButton().disabled).toBe(false));
  await user.click(onlineButton());
  const field = screen.getByLabelText("Seu nome");
  await user.clear(field);
  await user.type(field, name);
  await user.click(screen.getByRole("button", { name: "Criar sala" }));
  await screen.findByRole("heading", { name: "Saguão" });
  await waitFor(() => expect(seatItems()).toHaveLength(4));
  return { user, live };
}

describe("o botão “Convidar amigos”", () => {
  it("só existe com VITE_API_URL e VITE_LIVE=1", () => {
    expect(liveFromEnv(undefined, "1")).toBeNull();
    expect(liveFromEnv("", "1")).toBeNull();
    expect(liveFromEnv(API, undefined)).toBeNull();
    expect(liveFromEnv(API, "0")).toBeNull();
    expect(liveFromEnv(API, "")).toBeNull();
    expect(liveFlagOn("1")).toBe(true);
    expect(liveFlagOn("true")).toBe(true);
    expect(liveFromEnv(API, "1")).not.toBeNull();
  });

  it("escondido sem a chave: o menu tem só solo e hot-seat, sem nenhuma requisição", () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error("não deveria haver rede")));
    vi.stubGlobal("fetch", fetchSpy);
    openApp(liveFromEnv(API, undefined) ?? undefined);
    expect(menuButtons()).toEqual(["Jogar sozinho", "Jogar com amigos neste aparelho"]);
    expect(screen.queryByText(/online/i)).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("um link ?sala= sem a chave abre o menu de sempre", () => {
    openApp(undefined, "?view=null&sala=K7P2QX");
    expect(screen.getByRole("navigation", { name: "Menu do jogo" })).toBeTruthy();
  });

  it("visível com a chave: confere /api/health e fica habilitado", async () => {
    const server = new FakeLiveServer();
    openApp(server.client());
    expect(menuButtons()).toEqual(["Jogar sozinho", "Jogar com amigos neste aparelho", "Convidar amigos (online)"]);
    expect(screen.getByText("Conferindo o servidor…")).toBeTruthy();
    await waitFor(() => expect(onlineButton().disabled).toBe(false));
    expect(screen.getByText(/Cada um no seu aparelho/)).toBeTruthy();
    expect(server.requests.map((request) => request.url)).toEqual([`${API}/api/health`]);
  });

  it("“online indisponível” quando /api/health não responde", async () => {
    const server = new FakeLiveServer();
    server.healthy = false;
    openApp(server.client());
    await waitFor(() => expect(screen.getByText(/Online indisponível/)).toBeTruthy());
    expect(onlineButton().disabled).toBe(true);
    expect(onlineButton().textContent).toContain("indisponível");
    // Jogar sozinho segue funcionando.
    expect((screen.getByRole("button", { name: "Jogar sozinho" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("criar a sala", () => {
  it("nome, chamada à API com o cookie e o saguão com o link, o código e a sala na URL", async () => {
    const setRoomInUrl = vi.fn();
    const server = new FakeLiveServer();
    await createRoom(server, "Ana", { setRoomInUrl });
    const create = server.requests.find((request) => request.method === "POST")!;
    expect(create).toMatchObject({ url: `${API}/api/rooms`, body: { name: "Ana" }, credentials: "include" });
    expect((screen.getByLabelText("Link da sala") as HTMLInputElement).value).toBe(`${ORIGIN}/?sala=K7P2QX`);
    expect(screen.getByText("Ou passe o código: K7P2QX")).toBeTruthy();
    expect(setRoomInUrl).toHaveBeenLastCalledWith("K7P2QX");
    // WebSocket na API, com o hello (versão do protocolo e do conteúdo) logo ao abrir.
    expect(server.browserSocket!.url).toBe("wss://api.exemplo.test/api/rooms/K7P2QX/ws");
    expect(server.browserSocket!.sent[0]).toEqual({ v: PROTOCOL_VERSION, type: "hello", contentVersion: currentContentVersion() });
    expect(seatTexts()[0]).toMatch(/Ana.*anfitrião.*você.*online/);
    expect(seatTexts().slice(1).every((text) => text?.includes("Vaga livre"))).toBe(true);
  });

  it("o nome da conta já vem preenchido; nome vazio não sai do aparelho", async () => {
    const accountServer = new FakeServer();
    accountServer.addUser("bia@exemplo.com", "uma-frase-bem-longa-42");
    const accounts = createAccountController({ api: accountServer.api(), storage: () => new Store(), newId: () => "00000000-0000-4000-8000-000000000001" });
    await accounts.init();
    await accounts.login("bia@exemplo.com", "uma-frase-bem-longa-42");
    await settle();
    const server = new FakeLiveServer();
    const user = openApp(server.client(), "?view=null", accounts);
    await waitFor(() => expect(onlineButton().disabled).toBe(false));
    await user.click(onlineButton());
    const field = screen.getByLabelText("Seu nome") as HTMLInputElement;
    expect(field.value).toBe(accounts.getState().main!.displayName);
    await user.clear(field);
    await user.type(field, "   ");
    await user.click(screen.getByRole("button", { name: "Criar sala" }));
    expect(screen.getByRole("alert").textContent).toBe("Digite um nome.");
    expect(server.requests.some((request) => request.method === "POST")).toBe(false);
  });

  it("“Voltar ao menu” volta ao menu", async () => {
    const server = new FakeLiveServer();
    const user = openApp(server.client());
    await waitFor(() => expect(onlineButton().disabled).toBe(false));
    await user.click(onlineButton());
    await user.click(screen.getByRole("button", { name: "Voltar ao menu" }));
    expect(screen.getByRole("navigation", { name: "Menu do jogo" })).toBeTruthy();
  });
});

describe("copiar e compartilhar", () => {
  it("“Copiar link” copia o link e avisa", async () => {
    const copy = vi.fn(async () => true);
    const { user } = await createRoom(new FakeLiveServer(), "Ana", { copy });
    await user.click(screen.getByRole("button", { name: "Copiar link" }));
    expect(copy).toHaveBeenCalledWith(`${ORIGIN}/?sala=K7P2QX`);
    expect(screen.getByText(/Link copiado/)).toBeTruthy();
  });

  it("sem área de transferência: seleciona o link e diz como copiar", async () => {
    const { user } = await createRoom(new FakeLiveServer(), "Ana", { copy: async () => false });
    await user.click(screen.getByRole("button", { name: "Copiar link" }));
    expect(screen.getByText(/Não deu para copiar sozinho/)).toBeTruthy();
    const input = screen.getByLabelText("Link da sala") as HTMLInputElement;
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length]);
  });

  it("“Compartilhar” abre a folha do aparelho com o link (só quando ela existe)", async () => {
    const share = vi.fn(async () => "shared" as const);
    const { user } = await createRoom(new FakeLiveServer(), "Ana", { share });
    await user.click(screen.getByRole("button", { name: "Compartilhar" }));
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ url: `${ORIGIN}/?sala=K7P2QX`, title: "Life Rush" }));
    cleanup();
    await createRoom(new FakeLiveServer(), "Ana");
    expect(screen.queryByRole("button", { name: "Compartilhar" })).toBeNull();
    expect(screen.getByRole("button", { name: "Copiar link" })).toBeTruthy();
  });

  it("se o compartilhar falha, copia", async () => {
    const copy = vi.fn(async () => true);
    const { user } = await createRoom(new FakeLiveServer(), "Ana", { copy, share: async () => "failed" as const });
    await user.click(screen.getByRole("button", { name: "Compartilhar" }));
    await waitFor(() => expect(copy).toHaveBeenCalled());
  });
});

describe("entrar pelo link", () => {
  it("?sala= abre a entrada com o nome da sala e os lugares ocupados; entrar leva ao saguão", async () => {
    const server = new FakeLiveServer();
    server.hostedBy("Ana");
    const user = openApp(server.client(), "?view=null&sala=k7p2qx");
    expect(await screen.findByRole("heading", { name: "Sala de Ana" })).toBeTruthy();
    expect(document.querySelector(".ol-occupancy")?.textContent).toBe("1 de 4 lugares ocupados · esperando para começar");
    await user.type(screen.getByLabelText("Seu nome"), "Bia");
    await user.click(screen.getByRole("button", { name: "Entrar" }));
    await screen.findByRole("heading", { name: "Saguão" });
    await waitFor(() => expect(seatTexts()[1]).toMatch(/Bia.*você.*online/));
    expect(seatTexts()[0]).toMatch(/Ana.*anfitrião.*online/);
    // Quem não é anfitrião não começa nem tira ninguém.
    expect(screen.queryByRole("button", { name: "Começar a partida" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Tirar/ })).toBeNull();
    expect(screen.getByText("Esperando Ana começar a partida…")).toBeTruthy();
  });

  it("digitando o código (ou colando o link) no início", async () => {
    const server = new FakeLiveServer();
    server.hostedBy("Ana");
    const user = openApp(server.client());
    await waitFor(() => expect(onlineButton().disabled).toBe(false));
    await user.click(onlineButton());
    await user.type(screen.getByLabelText("Recebeu um código?"), "abc");
    await user.click(screen.getByRole("button", { name: "Entrar na sala" }));
    expect(screen.getByRole("alert").textContent).toMatch(/O código tem 6 letras/);
    await user.clear(screen.getByLabelText("Recebeu um código?"));
    await user.type(screen.getByLabelText("Recebeu um código?"), `${ORIGIN}/?sala=K7P2QX`);
    await user.click(screen.getByRole("button", { name: "Entrar na sala" }));
    expect(await screen.findByRole("heading", { name: "Sala de Ana" })).toBeTruthy();
  });

  it("quem já tem lugar (recarregou a página) volta direto ao saguão", async () => {
    const server = new FakeLiveServer();
    server.hostedBy("Ana");
    server.browserMember = server.addGuest("Bia", false);
    openApp(server.client(), "?sala=K7P2QX");
    await screen.findByRole("heading", { name: "Saguão" });
    await waitFor(() => expect(seatTexts()[1]).toMatch(/Bia.*você.*online/));
  });

  it("link quebrado: avisa e oferece digitar o código", () => {
    openApp(new FakeLiveServer().client(), "?sala=K7P");
    expect(screen.getByRole("alert").textContent).toMatch(/link da sala está incompleto/);
    expect(screen.getByLabelText("Recebeu um código?")).toBeTruthy();
  });
});

describe("erros de entrada", () => {
  it("sala inexistente", async () => {
    openApp(new FakeLiveServer().client(), "?sala=ZZZZZZ");
    expect((await screen.findByRole("alert")).textContent).toMatch(/Sala não encontrada/);
    expect(screen.queryByLabelText("Seu nome")).toBeNull();
  });

  it("sala cheia", async () => {
    const server = new FakeLiveServer();
    server.hostedBy("Ana");
    for (const name of ["Bia", "Caio", "Duda"]) server.addGuest(name);
    openApp(server.client(), "?sala=K7P2QX");
    expect((await screen.findByRole("alert")).textContent).toMatch(/A sala está cheia/);
    expect(screen.getByText(/4 de 4/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Entrar" })).toBeNull();
  });

  it("partida já começada", async () => {
    const server = new FakeLiveServer();
    const host = server.hostedBy("Ana");
    server.addGuest("Bia");
    server.apply({ type: "message", member: host, text: JSON.stringify({ v: PROTOCOL_VERSION, type: "start" }) });
    expect(server.room!.phase).toBe("playing");
    openApp(server.client(), "?sala=K7P2QX");
    expect((await screen.findByRole("alert")).textContent).toMatch(/já começou/);
  });

  it("nome repetido (sem diferenciar maiúsculas)", async () => {
    const server = new FakeLiveServer();
    server.hostedBy("Ana");
    const user = openApp(server.client(), "?sala=K7P2QX");
    await user.type(await screen.findByLabelText("Seu nome"), "ANA");
    await user.click(screen.getByRole("button", { name: "Entrar" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Já tem alguém com esse nome na sala. Escolha outro.");
    expect(screen.getByRole("heading", { name: "Sala de Ana" })).toBeTruthy();
  });

  it("encheu enquanto a pessoa digitava: a tela se atualiza", async () => {
    const server = new FakeLiveServer();
    server.hostedBy("Ana");
    const user = openApp(server.client(), "?sala=K7P2QX");
    await user.type(await screen.findByLabelText("Seu nome"), "Eva");
    for (const name of ["Bia", "Caio", "Duda"]) server.addGuest(name);
    await user.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() => expect(screen.getByText(/4 de 4/)).toBeTruthy());
    expect(screen.getByRole("alert").textContent).toMatch(/A sala está cheia/);
  });

  it("limite de tentativas, com o tempo de espera", async () => {
    const server = new FakeLiveServer();
    server.hostedBy("Ana");
    server.rateLimit = { retryAfter: 42 };
    const user = openApp(server.client(), "?sala=K7P2QX");
    expect((await screen.findByRole("alert")).textContent).toBe("Muitas tentativas. Espere 42 s e tente de novo.");
    server.rateLimit = null;
    await user.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("heading", { name: "Sala de Ana" })).toBeTruthy();
  });

  it("servidor fora do ar", async () => {
    const server = new FakeLiveServer();
    server.healthy = false;
    openApp(server.client(), "?sala=K7P2QX");
    expect((await screen.findByRole("alert")).textContent).toMatch(/Online indisponível/);
  });
});

describe("saguão ao vivo", () => {
  it("o anfitrião escolhe o relógio e a sala recebe a opção", async () => {
    const server = new FakeLiveServer();
    const { user } = await createRoom(server);
    const guest = await server.guest("Bia");
    const select = screen.getByRole("combobox", { name: "Relógio por vez" }) as HTMLSelectElement;
    expect(select.value).toBe("normal");
    expect([...select.options].map((option) => option.text)).toEqual(["Normal (3 min)", "Rápido (90 s)", "Sem relógio"]);
    for (const clock of ["fast", "off"]) {
      await user.selectOptions(select, clock);
      expect(select.value).toBe(clock);
      expect(server.browserSocket!.sent.at(-1)).toEqual({ v: PROTOCOL_VERSION, type: "options", clock });
      expect(server.guestInbox.get(guest)?.at(-1)).toMatchObject({ type: "lobby", lobby: { clock } });
    }
    await user.click(screen.getByRole("button", { name: "Começar a partida" }));
    await screen.findByRole("complementary", { name: "Partida ao vivo" });
    expect(screen.queryByRole("timer")).toBeNull();
  });

  it("presença: quem entra aparece online, quem cai fica “caiu”, quem sai libera a vaga", async () => {
    const server = new FakeLiveServer();
    await createRoom(server);
    const bia = await server.guest("Bia");
    await waitFor(() => expect(seatTexts()[1]).toMatch(/Bia.*online/));
    expect(screen.getByText("2 de 4")).toBeTruthy();
    await server.input({ type: "disconnect", member: bia });
    expect(seatTexts()[1]).toMatch(/Bia.*caiu/);
    expect(seatItems()[1].getAttribute("data-connected")).toBe("false");
    await server.input({ type: "connect", member: bia });
    expect(seatTexts()[1]).toMatch(/Bia.*online/);
    await server.message(bia, { type: "leave" });
    expect(seatTexts()[1]).toMatch(/Vaga livre/);
    expect(screen.getByText("1 de 4")).toBeTruthy();
  });

  it("o anfitrião tira alguém da sala", async () => {
    const server = new FakeLiveServer();
    const { user } = await createRoom(server);
    const bia = await server.guest("Bia");
    await user.click(await screen.findByRole("button", { name: "Tirar Bia da sala" }));
    await waitFor(() => expect(seatTexts()[1]).toMatch(/Vaga livre/));
    expect(server.browserSocket!.sent.at(-1)).toEqual({ v: PROTOCOL_VERSION, type: "kick", member: 1 });
    expect(server.guestInbox.get(bia)?.some((message) => message.type === "kicked")).toBe(true);
    expect(server.room!.members.map((member) => member.name)).toEqual(["Ana"]);
  });

  it("“Começar a partida” só para o anfitrião, habilitado com 2+ humanos; ao começar chega a partida", async () => {
    const server = new FakeLiveServer();
    const { user } = await createRoom(server);
    const start = () => screen.getByRole("button", { name: "Começar a partida" }) as HTMLButtonElement;
    expect(start().disabled).toBe(true);
    expect(screen.getByText(/Precisa de pelo menos 2 pessoas/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(devText);
    await server.guest("Bia");
    await waitFor(() => expect(start().disabled).toBe(false));
    expect(screen.getByText(/Começa com 2 pessoas e 2 bots/)).toBeTruthy();
    await user.click(start());
    // Com a semente da sala de teste, Bia joga primeiro: Ana assiste, com o placar dos 4 lugares (2 deles bots).
    const side = await screen.findByRole("complementary", { name: "Partida ao vivo" });
    expect(side.textContent).toMatch(/Vez de Bia/);
    const rows = within(side).getByRole("table").querySelectorAll("tbody tr");
    expect(rows).toHaveLength(4);
    expect([...rows].map((row) => row.textContent).join(" ")).toMatch(/Ana.*bot.*bot|bot.*Ana/);
    expect(server.room!.phase).toBe("playing");
    expect(document.body.textContent).not.toMatch(devText);
  });

  it("quem não é anfitrião é tirado: vê o aviso e volta ao menu", async () => {
    const server = new FakeLiveServer();
    const host = server.hostedBy("Ana");
    const user = openApp(server.client(), "?sala=K7P2QX");
    await user.type(await screen.findByLabelText("Seu nome"), "Bia");
    await user.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() => expect(seatTexts()[1]).toMatch(/Bia.*online/));
    expect(screen.queryByRole("combobox", { name: "Relógio por vez" })).toBeNull();
    expect(screen.getByText("Relógio por vez · Normal (3 min)")).toBeTruthy();
    await server.message(host, { type: "options", clock: "fast" });
    expect(screen.getByText("Relógio por vez · Rápido (90 s)")).toBeTruthy();
    await server.message(host, { type: "kick", member: 1 });
    expect(await screen.findByText("O anfitrião tirou você da sala.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Voltar ao menu" }));
    expect(screen.getByRole("navigation", { name: "Menu do jogo" })).toBeTruthy();
  });

  it("“Sair da sala” manda sair, libera a vaga e tira a sala da URL", async () => {
    const setRoomInUrl = vi.fn();
    const server = new FakeLiveServer();
    const host = server.hostedBy("Ana");
    const user = openApp(server.client({ setRoomInUrl }), "?sala=K7P2QX");
    await user.type(await screen.findByLabelText("Seu nome"), "Bia");
    await user.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() => expect(seatTexts()[1]).toMatch(/Bia/));
    await user.click(screen.getByRole("button", { name: "Sair da sala" }));
    expect(screen.getByRole("navigation", { name: "Menu do jogo" })).toBeTruthy();
    expect(server.room!.members.map((member) => member.name)).toEqual(["Ana"]);
    expect(setRoomInUrl).toHaveBeenLastCalledWith(null);
    expect(server.room!.host).toBe(host);
  });

  it("a conexão cai: “Reconectando…” e volta sozinha ao mesmo lugar", async () => {
    const server = new FakeLiveServer();
    await createRoom(server);
    const socket = server.browserSocket!;
    await server.dropBrowser();
    expect(screen.getByText("Reconectando…")).toBeTruthy();
    expect(server.pendingTimers).toEqual([500]);
    await server.runTimers();
    await waitFor(() => expect(screen.queryByText("Reconectando…")).toBeNull());
    await waitFor(() => expect(seatTexts()[0]).toMatch(/Ana.*online/));
    expect(server.browserSocket).not.toBe(socket);
  });

  it("erro do servidor aparece como aviso (só o anfitrião começa)", async () => {
    const server = new FakeLiveServer();
    await createRoom(server);
    await act(async () => server.browserSocket!.deliver({ v: PROTOCOL_VERSION, type: "error", code: "not_enough_humans" }));
    expect(screen.getByRole("alert").textContent).toMatch(/pelo menos 2 pessoas/);
  });

  it("versão diferente: “Atualize a página”", async () => {
    const server = new FakeLiveServer();
    await createRoom(server);
    await act(async () => server.browserSocket!.deliver({ v: PROTOCOL_VERSION, type: "outdated" }));
    expect(screen.getByRole("heading", { name: "Atualize a página" })).toBeTruthy();
  });
});

describe("link e código", () => {
  it("monta e lê o link", () => {
    expect(roomLink("https://playliferush.com/", "K7P2QX")).toBe("https://playliferush.com/?sala=K7P2QX");
    expect(roomCodeFromSearch("?view=a&sala=k7p2qx")).toBe("K7P2QX");
    expect(roomCodeFromSearch("?view=a")).toBeNull();
    expect(roomCodeFromSearch("?sala=K7P2Q0")).toEqual({ invalid: "K7P2Q0" });
    expect(normalizeRoomCode(" k7p-2qx ")).toBe("K7P2QX");
    expect(normalizeRoomCode("https://playliferush.com/?sala=k7p2qx")).toBe("K7P2QX");
    expect(searchWithRoom("?view=a", "K7P2QX")).toBe("?view=a&sala=K7P2QX");
    expect(searchWithRoom("?sala=K7P2QX", null)).toBe("");
    expect(socketUrl("http://localhost:8088/api", "K7P2QX")).toBe("ws://localhost:8088/api/rooms/K7P2QX/ws");
  });
});
