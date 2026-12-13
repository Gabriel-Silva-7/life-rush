// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UserEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import xpContent from "../content/xp.json";
import { act, defaultSeats, encodeSave, legalActions, setupSession, soloSeats, startSession } from "../rules";
import { accountsFromEnv, createAccountController } from "../viewkit/account";
import { seatsForMode } from "../viewkit/menu";
import { createSaveStore, SAVE_STORAGE_KEY } from "../viewkit/save";
import type { SaveStore } from "../viewkit/save";
import { createSoundEngine, SoundProvider } from "../viewkit/sound";
import { FakeServer, settle, Store } from "./account-doubles";
import { makeEnv, MemoryStorage } from "./audio-doubles";
import legacySave from "./fixtures/saves/v1-meio-da-semana.json";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 60_000 });

// Menu inicial: a primeira tela do jogo no navegador (o App com `withMenu`, como em src/main.tsx). Cada botão leva ao
// lugar certo; a conta só existe com a API configurada; jogar como convidado nunca é bloqueado.

interface Options {
  readonly saves?: SaveStore;
  readonly accounts?: ReturnType<typeof createAccountController>;
  readonly sound?: boolean;
}

function openMenu(options: Options = {}): UserEvent {
  const app = <App search="?view=null" seed={7} animate={false} withSetup withMenu nextSeed={() => 99} saves={options.saves} accounts={options.accounts} />;
  render(options.sound ? <SoundProvider engine={createSoundEngine(makeEnv().deps)}>{app}</SoundProvider> : app);
  return userEvent.setup();
}

const click = (user: UserEvent, name: string | RegExp) => user.click(screen.getByRole("button", { name }));
const humanSeats = () => screen.getAllByRole("radio", { name: "Humano" }).filter((radio) => (radio as HTMLInputElement).checked).length;
const botSeats = () => screen.getAllByRole("radio", { name: "Bot" }).filter((radio) => (radio as HTMLInputElement).checked).length;

/** Um save solo em andamento neste "aparelho" (a partida começou e foi gravada). */
function savedStore(): SaveStore {
  const storage = new MemoryStorage();
  const store = createSaveStore(() => storage);
  store.load();
  expect(store.write(startSession(setupSession(soloSeats(), 5)).session, 0)).toBe("saved");
  return createSaveStore(() => storage);
}

describe("menu inicial", () => {
  it("aparece primeiro: logo Life Rush e os botões do jogo; “Quem joga?” ainda não", () => {
    openMenu();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/Life\s*Rush/);
    expect(screen.queryByRole("heading", { name: "Quem joga?" })).toBeNull();
    const nav = screen.getByRole("navigation", { name: "Menu do jogo" });
    expect(within(nav).getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Jogar sozinho",
      "Jogar com amigos neste aparelho",
    ]);
    // Teclado: o foco abre na ação principal.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Jogar sozinho" }));
  });

  it("“Jogar sozinho” abre “Quem joga?” com 1 humano e 3 bots, e “Menu” volta", async () => {
    const user = openMenu();
    await click(user, "Jogar sozinho");
    expect(screen.getByRole("heading", { name: "Quem joga?" })).toBeTruthy();
    expect([humanSeats(), botSeats()]).toEqual([1, 3]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Começar a partida" }));
    await click(user, "Menu");
    expect(screen.getByRole("navigation", { name: "Menu do jogo" })).toBeTruthy();
  });

  it("“Jogar com amigos neste aparelho” abre “Quem joga?” com 2 humanos já marcados", async () => {
    const user = openMenu();
    await click(user, "Jogar com amigos neste aparelho");
    expect(screen.getByRole("heading", { name: "Quem joga?" })).toBeTruthy();
    expect([humanSeats(), botSeats()]).toEqual([2, 2]);
    expect(screen.getByText(/2 humanos e 2 bots/)).toBeTruthy();
    // Trocar de modo pelo menu mantém o nome que o jogador digitou no lugar que segue humano.
    await user.clear(screen.getByLabelText("Nome do lugar 1"));
    await user.type(screen.getByLabelText("Nome do lugar 1"), "Bia");
    await click(user, "Menu");
    await click(user, "Jogar sozinho");
    expect([humanSeats(), botSeats()]).toEqual([1, 3]);
    expect((screen.getByLabelText("Nome do lugar 1") as HTMLInputElement).value).toBe("Bia");
  });

  it("sem o online na build, “Convidar amigos” nem aparece (ver tests/online-lobby-ui.test.tsx)", () => {
    openMenu();
    expect(screen.queryByRole("button", { name: /Convidar amigos/ })).toBeNull();
  });

  it("“Continuar partida” só aparece com save solo, vem primeiro e abre a partida salva", async () => {
    openMenu({ saves: createSaveStore(() => new MemoryStorage()) });
    expect(screen.queryByRole("button", { name: "Continuar partida" })).toBeNull();
    cleanup();

    const user = openMenu({ saves: savedStore() });
    const resume = screen.getByRole("button", { name: "Continuar partida" });
    expect(document.activeElement).toBe(resume);
    expect(screen.getByText(/Semana 1 de 12/)).toBeTruthy();
    await user.click(resume);
    expect(screen.queryByRole("navigation", { name: "Menu do jogo" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Quem joga?" })).toBeNull();
    expect(document.querySelector("dl")?.textContent).toContain("Semana");
  });

  it("continua um save antigo do meio da partida", async () => {
    const storage = new MemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, JSON.stringify(legacySave));
    const user = openMenu({ saves: createSaveStore(() => storage) });
    expect(screen.getByText(/Semana 3 de 12/)).toBeTruthy();
    await click(user, "Continuar partida");
    expect(screen.getByLabelText("Mão: $99")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /Resumo da semana/ })).toBeNull();
  });

  it("recusa um resumo de pet corrompido ao continuar e permite iniciar outra partida", async () => {
    let { session } = startSession(setupSession(soloSeats(), 5));
    for (let moves = 0; moves < 3 && !session.game!.lastSummary; moves++) {
      const legal = legalActions(session.game!);
      session = act(session, legal.find((action) => action.type === "EndWeek") ?? legal[0]).session;
    }
    expect(session.game!.lastSummary).not.toBeNull();
    const storage = new MemoryStorage();
    const save = encodeSave(session, 0)!;
    storage.setItem(SAVE_STORAGE_KEY, save);
    const user = openMenu({ saves: createSaveStore(() => storage) });

    const damaged = JSON.parse(save);
    damaged.session.game.lastSummary.players[0].pet = {
      id: "gato", moodBefore: 3, mood: 3, cared: true, points: 2, left: false, leaveStress: 0, perk: null,
    };
    storage.setItem(SAVE_STORAGE_KEY, JSON.stringify(damaged));
    await click(user, "Continuar partida");
    expect(screen.getByText("Esse jogo salvo está danificado e não pode ser continuado.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Continuar partida" })).toBeNull();
    await click(user, "Começar a partida");
    await click(user, "Substituir e começar");
    expect(document.querySelector("dl")?.textContent).toContain("Semana");
  });

  it("“Como jogar” abre “Como se ganha”; Esc fecha e devolve o foco", async () => {
    const user = openMenu();
    await click(user, "Como jogar");
    const dialog = screen.getByRole("dialog", { name: "Como jogar" });
    expect(within(dialog).getByRole("heading", { name: "Como se ganha" })).toBeTruthy();
    expect(within(dialog).getByText("20 pontos por cumprir seu objetivo secreto.")).toBeTruthy();
    expect(dialog.textContent).not.toMatch(/miss(?:ão|ões) globa/i);
    expect(within(dialog).getByText(/1 ponto a cada \$15 .*até 90 pontos \(\$1\.350\)/)).toBeTruthy();
    expect(within(dialog).getByText(/Only Patinhas \(na Loja de móveis\): 2 pontos por semana/)).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Como jogar" }));
  });

  it("“Som” liga e desliga o som (a mesma preferência do jogo)", async () => {
    const user = openMenu({ sound: true });
    const sound = screen.getByRole("button", { name: "Som" });
    expect(sound.getAttribute("aria-pressed")).toBe("true");
    await user.click(sound);
    expect(screen.getByRole("button", { name: "Som" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("os lugares de cada modo: bots com nomes sorteados pela semente, mantidos ao trocar de modo", () => {
    const solo = seatsForMode("solo", defaultSeats(7), 7);
    expect(solo).toEqual(defaultSeats(7));
    const friends = seatsForMode("friends", solo, 7);
    expect(friends.map((seat) => seat.kind)).toEqual(["human", "human", "bot", "bot"]);
    // Os bots que seguem bots guardam o nome sorteado; nenhum nome se repete.
    expect(friends.slice(2).map((seat) => seat.name)).toEqual(solo.slice(2).map((seat) => seat.name));
    expect(new Set(friends.map((seat) => seat.name)).size).toBe(4);
    expect(seatsForMode("solo", friends, 7).slice(2).map((seat) => seat.name)).toEqual(solo.slice(2).map((seat) => seat.name));
  });
});

describe("conta no menu", () => {
  it("sem VITE_API_URL: nenhum botão de conta e nenhuma requisição, do menu até a partida", async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error("não deveria haver rede")));
    vi.stubGlobal("fetch", fetchSpy);
    const accounts = accountsFromEnv(undefined);
    expect(accounts).toBeNull();
    const user = openMenu({ accounts: accounts ?? undefined });
    expect(screen.queryByRole("region", { name: "Conta" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Entrar|Minha conta|Conta/ })).toBeNull();
    await click(user, "Jogar sozinho");
    await click(user, "Começar a partida");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("com a API (mockada): convidado vê “Entrar”; logado vê nome, nível, XP e conquistas; sair volta a convidado", async () => {
    const server = new FakeServer();
    const ana = server.addUser("ana@exemplo.com", "uma-frase-bem-longa-42");
    ana.xp = 130;
    ana.achievements = ["first_shift"];
    const accounts = createAccountController({ api: server.api(), storage: () => new Store(), newId: () => "00000000-0000-4000-8000-000000000001" });
    await accounts.init();
    const user = openMenu({ accounts });
    const region = screen.getByRole("region", { name: "Conta" });
    expect(region.textContent).toMatch(/convidado/);
    // Jogar como convidado nunca é bloqueado.
    expect((screen.getByRole("button", { name: "Jogar sozinho" }) as HTMLButtonElement).disabled).toBe(false);

    await user.click(within(region).getByRole("button", { name: "Entrar" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("E-mail"), "ana@exemplo.com");
    await user.type(within(dialog).getByLabelText("Senha"), "uma-frase-bem-longa-42");
    await user.click(within(dialog).getAllByRole("button", { name: "Entrar" }).find((button) => button.getAttribute("type") === "submit")!);
    await settle();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Fechar" }));
    expect(region.textContent).toContain("Ana");
    expect(region.textContent).toContain("Nível 2");
    expect(region.textContent).toContain("130 XP");
    expect(region.textContent).toContain(`Conquistas 1 de ${xpContent.achievements.length}`);
    expect(within(region).getByRole("progressbar", { name: "XP do nível" }).getAttribute("aria-valuetext")).toBe("30 de 150 XP");
    expect(document.activeElement).toBe(within(region).getByRole("button", { name: "Minha conta" }));

    await user.click(within(region).getByRole("button", { name: "Minha conta" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Sair" }));
    await settle();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Fechar" }));
    expect(region.textContent).toMatch(/convidado/);
    expect(within(region).getByRole("button", { name: "Entrar" })).toBeTruthy();
  });
});
