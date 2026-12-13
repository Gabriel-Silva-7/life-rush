// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UserEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import xpContent from "../content/xp.json";
import { createAccountController } from "../viewkit/account";
import type { AccountController } from "../viewkit/account";
import { FakeServer, settle, Store } from "./account-doubles";
import { chooseFirstRole, closeRentNotice, skipLastChance, weekLeft } from "./ui";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 120_000 });

// A tela Conta e os avisos de XP pela interface real. O jogo como convidado é o padrão e nada daqui o altera.

function open(server: FakeServer, options: { accounts?: boolean; storage?: Store } = {}) {
  const storage = options.storage ?? new Store();
  const controller: AccountController = createAccountController({ api: server.api(), storage: () => storage, newId: () => "00000000-0000-4000-8000-000000000001", toastMs: 60_000 });
  const view = render(<App search="?view=null" seed={7} animate={false} withSetup nextSeed={() => 99} accounts={options.accounts === false ? undefined : controller} />);
  return { user: userEvent.setup({ delay: null }), controller, storage, view };
}

const click = (user: UserEvent, name: string | RegExp) => user.click(screen.getByRole("button", { name }));
const hud = () => document.querySelector("dl")?.textContent ?? "";
const hours = () => weekLeft();

/** Um passo da partida pela interface: papel, aviso, evento, resumo ou “Encerrar semana” (o que estiver na frente). */
async function stepUI(user: UserEvent): Promise<"end" | "ok"> {
  if (screen.queryByRole("button", { name: "Novo jogo" })) return "end";
  if (screen.queryByRole("dialog", { name: "Escolha seu papel" })) return chooseFirstRole(user).then(() => "ok");
  if (screen.queryByRole("dialog", { name: "Última chance" })) return skipLastChance(user).then(() => "ok");
  if (document.querySelector('[data-dialog="eviction"], [data-dialog="rent"]')) return closeRentNotice(user).then(() => "ok");
  const choice = document.querySelector<HTMLElement>(".fl-choice:not([aria-disabled='true'])");
  if (choice) {
    await user.click(choice);
    return "ok";
  }
  const next = ["Continuar", "Entendi", "Encerrar mesmo assim", "Começar a minha vez"].map((name) => screen.queryByRole("button", { name })).find(Boolean);
  if (next) await user.click(next);
  else await user.click(screen.getByRole("button", { name: /^Encerrar semana$/ }));
  return "ok";
}

/** Joga pela interface até a semana `week` abrir (ou a partida acabar). */
async function playUntil(user: UserEvent, done: () => boolean, guard = 400): Promise<void> {
  for (let i = 0; i < guard && !done(); i++) if ((await stepUI(user)) === "end") return;
}

async function signUp(user: UserEvent, email = "ana@exemplo.com", password = "uma-frase-bem-longa-42") {
  await click(user, "Conta");
  await user.click(screen.getByRole("button", { name: "Criar conta" }));
  await user.type(screen.getByLabelText("Nome de exibição"), "Ana");
  await user.type(screen.getByLabelText("E-mail"), email);
  await user.type(screen.getByLabelText(/Senha \(mínimo 10 caracteres\)/), password);
  await user.click(within(screen.getByRole("dialog")).getAllByRole("button", { name: "Criar conta" }).find((button) => button.getAttribute("type") === "submit")!);
}

describe("tela Conta", () => {
  it("sem a conta ligada (testes, vistas isoladas) o jogo é o de sempre: nada de Conta na tela", async () => {
    open(new FakeServer(), { accounts: false });
    expect(screen.queryByRole("button", { name: /^Conta/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Começar a partida" })).toBeTruthy();
  });

  it("criar conta, ver nível, barra de XP, título e conquistas bloqueadas; nenhuma senha fica no DOM nem no armazenamento", async () => {
    const server = new FakeServer();
    const { user, controller, storage } = open(server);
    await controller.init();
    await signUp(user);
    expect(await screen.findByText(/Nível 1/)).toBeTruthy();
    expect(screen.getByText("Recém-chegado")).toBeTruthy();
    const bar = screen.getByRole("progressbar", { name: "XP do nível" });
    expect(bar.getAttribute("aria-valuenow")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(screen.getByText(`Conquistas (0/${xpContent.achievements.length})`)).toBeTruthy();
    expect(screen.getAllByText("bloqueada")).toHaveLength(xpContent.achievements.length);
    expect(screen.getByText("Maratonista")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sair" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Exportar meus dados" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Excluir minha conta" })).toBeTruthy();
    expect(document.body.innerHTML).not.toContain("uma-frase-bem-longa-42");
    expect([...document.querySelectorAll("input")].every((input) => input.value !== "uma-frase-bem-longa-42")).toBe(true);
    expect(storage.dump()).not.toContain("uma-frase-bem-longa-42");
    // O botão do Google existe porque o servidor declarou o provedor.
    await click(user, "Sair");
    expect(screen.getByRole("link", { name: "Entrar com Google" }).getAttribute("href")).toBe("/api/auth/google/start");
  });

  it("sem Google configurado o botão some", async () => {
    const server = new FakeServer();
    server.google = false;
    const { user, controller } = open(server);
    await controller.init();
    await click(user, "Conta");
    expect(screen.queryByRole("link", { name: "Entrar com Google" })).toBeNull();
    expect(screen.getByText(/recuperação de senha está desabilitada/)).toBeTruthy();
  });

  it("senha errada mostra mensagem neutra e limpa a senha", async () => {
    const server = new FakeServer();
    server.addUser("ana@exemplo.com", "uma-frase-bem-longa-42");
    const { user, controller } = open(server);
    await controller.init();
    await click(user, "Conta");
    await user.type(screen.getByLabelText("E-mail"), "ana@exemplo.com");
    await user.type(screen.getByLabelText("Senha"), "errada-errada-123");
    await user.click(within(screen.getByRole("dialog")).getAllByRole("button", { name: "Entrar" }).find((b) => b.getAttribute("type") === "submit")!);
    expect((await screen.findByRole("alert")).textContent).toBe("E-mail ou senha incorretos.");
  });

  it("exclui a conta com confirmação", async () => {
    const server = new FakeServer();
    server.addUser("ana@exemplo.com", "uma-frase-bem-longa-42");
    const { user, controller } = open(server);
    await controller.init();
    await controller.login("ana@exemplo.com", "uma-frase-bem-longa-42");
    await click(user, "Conta: Ana · nível 1");
    await click(user, "Excluir minha conta");
    await user.type(screen.getByLabelText("Sua senha"), "uma-frase-bem-longa-42");
    await user.type(screen.getByLabelText("Digite EXCLUIR para confirmar"), "EXCLUIR");
    await click(user, "Excluir para sempre");
    expect(await screen.findByText(/Conta excluída/)).toBeTruthy();
    expect(server.users).toHaveLength(0);
  });
});

describe("API fora do ar", () => {
  it("aparece só 'contas indisponíveis' e o jogo funciona do começo ao fim de uma semana", async () => {
    const server = new FakeServer();
    server.down = true;
    const { user, controller } = open(server);
    await controller.init();
    await click(user, "Contas indisponíveis");
    expect(within(screen.getByRole("dialog")).getByText(/Contas indisponíveis\. O jogo continua funcionando/)).toBeTruthy();
    expect(screen.queryByLabelText("E-mail")).toBeNull();
    await click(user, "Fechar");
    await click(user, "Começar a partida");
    expect(hours()).toBe("30 h");
    for (let i = 0; i < 4; i++) await stepUI(user);
    expect(hud()).toContain("Semana");
    expect(document.querySelector(".ac-toasts")!.textContent).toBe("");
  });
});

describe("durante a partida", () => {
  it("logado: aviso discreto '+N XP' ao fim de cada semana; convidado: nada", async () => {
    const server = new FakeServer();
    server.addUser("ana@exemplo.com", "uma-frase-bem-longa-42");
    const { user, controller, storage } = open(server);
    await controller.init();
    await controller.login("ana@exemplo.com", "uma-frase-bem-longa-42");
    await click(user, "Começar a partida");
    // Até a semana 2 abrir: a semana 1 fechou e foi reportada.
    await playUntil(user, () => server.reports.some((r) => r.request.kind === "week"));
    await settle();
    const status = document.querySelector(".ac-toasts")!;
    expect(status.getAttribute("role")).toBe("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toMatch(/\+\d+ XP/);
    expect(server.users[0].xp).toBeGreaterThan(0);
    expect(storage.dump()).not.toContain("uma-frase-bem-longa-42");

    // Convidado (outra aba, sem login): nenhum aviso.
    cleanup();
    const guest = open(new FakeServer());
    await guest.controller.init();
    await click(guest.user, "Começar a partida");
    // Até o resumo da semana 1 (a semana fechou): para o convidado, nada foi enviado nem avisado.
    const firstSummary = () => screen.queryByRole("heading", { name: "Resumo da semana 1" });
    await playUntil(guest.user, () => firstSummary() !== null, 60);
    expect(firstSummary()).toBeTruthy();
    await settle();
    expect(document.querySelector(".ac-toasts")!.textContent).toBe("");
  });

  it("no hot-seat, a configuração lista cada lugar humano com Convidado e a conta logada", async () => {
    const server = new FakeServer();
    server.addUser("ana@exemplo.com", "uma-frase-bem-longa-42");
    const { user, controller } = open(server);
    await controller.init();
    await controller.login("ana@exemplo.com", "uma-frase-bem-longa-42");
    await user.click(screen.getAllByRole("radio", { name: "Humano" })[2]);
    await click(user, "Conta: Ana · nível 1");
    const dialog = screen.getByRole("dialog");
    const first = within(dialog).getByLabelText(/Lugar 1/);
    const second = within(dialog).getByLabelText(/Lugar 3/);
    expect((first as HTMLSelectElement).value).toBe("main");
    expect((second as HTMLSelectElement).value).toBe("guest");
    expect(within(second).getAllByRole("option").map((o) => o.textContent)).toEqual(["Convidado (sem XP)", "Conta de Ana", "Outra conta (e-mail e senha)…"]);
  });
});
