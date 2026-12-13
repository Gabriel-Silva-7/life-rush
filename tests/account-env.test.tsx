// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { ACCOUNT_GAME_KEY, accountsFromEnv, createAccountApi } from "../viewkit/account";
import { Store } from "./account-doubles";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
vi.setConfig({ testTimeout: 60_000 });

const okJson = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("sem VITE_API_URL o jogo é 100% convidado", () => {
  it("não cria o controlador de contas, para qualquer valor vazio", () => {
    for (const value of [undefined, "", "   "]) expect(accountsFromEnv(value)).toBeNull();
  });

  it("sem botão Conta, sem nenhuma requisição e sem nenhuma chave de conta no navegador, jogando uma semana", async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error("não deveria haver rede")));
    vi.stubGlobal("fetch", fetchSpy);
    const storage = new Store();
    const accounts = accountsFromEnv(undefined, { storage: () => storage });
    expect(accounts).toBeNull();
    const user = userEvent.setup();
    render(<App search="?view=null" seed={7} animate={false} withSetup nextSeed={() => 99} accounts={accounts ?? undefined} />);
    expect(screen.queryByRole("button", { name: /^Conta/ })).toBeNull();
    expect(screen.queryByText(/indisponíve/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Começar a partida" }));
    for (let i = 0; i < 2; i++) {
      const choice = document.querySelector(".fl-choice:not([aria-disabled='true'])");
      if (choice) await user.click(choice);
      else await user.click(screen.getByRole("button", { name: "Encerrar semana" }));
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(storage.data.size).toBe(0);
    expect(storage.getItem(ACCOUNT_GAME_KEY)).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("com VITE_API_URL", () => {
  it("trata 200 com conta nula como resposta válida de /auth/me", async () => {
    const api = createAccountApi("https://api.playliferush.com/api", async () => okJson({ account: null }));
    await expect(api.me()).resolves.toEqual({ ok: true, data: { account: null } });
  });

  it("chama a base da API com credentials: include e o Bearer só quando é o lugar extra", async () => {
    const fetchSpy = vi.fn<typeof fetch>(async () => okJson({ account: {} }));
    const api = createAccountApi("https://api.playliferush.com/api", fetchSpy);
    await api.me();
    await api.me("token-do-lugar");
    await api.login({ email: "a@b.com", password: "x" }, "cookie");
    const calls = fetchSpy.mock.calls.map(([url, init]) => ({ url: String(url), init: init as RequestInit }));
    expect(calls[0].url).toBe("https://api.playliferush.com/api/auth/me");
    expect(calls.every((call) => call.init.credentials === "include")).toBe(true);
    expect((calls[0].init.headers as Record<string, string>).authorization).toBeUndefined();
    expect((calls[1].init.headers as Record<string, string>).authorization).toBe("Bearer token-do-lugar");
    expect(calls[2].url).toBe("https://api.playliferush.com/api/auth/login");
    expect(calls[2].init.method).toBe("POST");
  });

  it("inicia como convidado com a conta disponível quando /auth/me devolve 200 e conta nula", async () => {
    const fetchSpy = vi.fn(async (url: string | URL | Request) => {
      const path = String(url);
      if (path.endsWith("/auth/providers")) return okJson({ google: true, passwordReset: false, emailVerification: false });
      if (path.endsWith("/xp/config")) return okJson({ provisional: true, achievementXp: 25, achievements: [] });
      return okJson({ account: null });
    });
    const accounts = accountsFromEnv("https://api.playliferush.com/", { storage: () => new Store(), fetch: fetchSpy as unknown as typeof fetch })!;
    expect(accounts.googleUrl).toBe("https://api.playliferush.com/api/auth/google/start");
    await accounts.init();
    expect(accounts.getState()).toMatchObject({ main: null, availability: "available" });
    expect(fetchSpy.mock.calls.map(([url]) => String(url)).sort()).toEqual([
      "https://api.playliferush.com/api/auth/me",
      "https://api.playliferush.com/api/auth/providers",
      "https://api.playliferush.com/api/xp/config",
    ]);
    const user = userEvent.setup();
    render(<App search="?view=null" seed={7} animate={false} withSetup nextSeed={() => 99} accounts={accounts} />);
    await user.click(screen.getByRole("button", { name: "Conta" }));
    expect(screen.getByRole("link", { name: "Entrar com Google" }).getAttribute("href")).toBe("https://api.playliferush.com/api/auth/google/start");
  });

  it("API fora do ar (rede falha): 'contas indisponíveis' e o resto do jogo intacto", async () => {
    const accounts = accountsFromEnv("https://api.playliferush.com", { storage: () => new Store(), fetch: (() => Promise.reject(new TypeError("falhou"))) as unknown as typeof fetch })!;
    await accounts.init();
    expect(accounts.getState().availability).toBe("unavailable");
  });
});
