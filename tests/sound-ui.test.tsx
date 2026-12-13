// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { createSoundEngine, MUSIC_STORAGE_KEY, recipes, SOUND_STORAGE_KEY, SoundProvider } from "../viewkit/sound";
import { makeEnv } from "./audio-doubles";
import type { Env } from "./audio-doubles";
import { fresh, patch } from "./helpers";
import { endWeek, weekLeft } from "./ui";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

function setup(options: { search?: string; env?: Env; state?: ReturnType<typeof fresh>; defaultOn?: boolean } = {}) {
  const env = options.env ?? makeEnv();
  if (!options.env && !options.defaultOn) env.storage.setItem(SOUND_STORAGE_KEY, "off");
  const engine = createSoundEngine(env.deps);
  const view = (
    <SoundProvider engine={engine}>
      <App search={options.search ?? "?view=null"} seed={1} animate={false} initialState={options.state ?? fresh(1)} />
    </SoundProvider>
  );
  const utils = render(view);
  const user = userEvent.setup();
  const toggle = () => screen.getByRole("button", { name: /^Som/ });
  const oscillators = () => env.contexts.reduce((total, context) => total + context.oscillators.length, 0);
  return { env, engine, user, toggle, oscillators, view, ...utils };
}

describe("botão Som", () => {
  it("sem provedor de som (testes e vistas isoladas) o botão nem aparece", () => {
    render(<App search="?view=null" seed={1} animate={false} initialState={fresh(1)} />);
    expect(screen.queryByRole("button", { name: /^Som/ })).toBeNull();
  });

  it("há um único botão em cada vista (cidade, lista e vista A), marcado e acessível por nome e estado", async () => {
    for (const search of ["?view=cidade", "?view=null", "?view=a"]) {
      const { toggle, unmount } = setup({ search });
      expect(screen.getAllByRole("button", { name: /^Som/ })).toHaveLength(1);
      expect(toggle().getAttribute("aria-pressed")).toBe("false");
      expect(toggle().getAttribute("type")).toBe("button");
      expect(toggle().textContent).toContain("Som");
      unmount();
    }
  });

  it("cidade: um único botão, no canto de cima em tela larga e no Menu do telefone", async () => {
    const original = window.matchMedia;
    try {
      for (const wide of [true, false]) {
        window.matchMedia = ((query: string) => ({ matches: wide, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
        const { user, unmount } = setup({ search: "?view=cidade" });
        if (!wide) {
          expect(document.querySelector("#hud-menu-panel")?.hasAttribute("inert")).toBe(true);
          await user.click(screen.getByRole("button", { name: "Menu" }));
        }
        const buttons = screen.getAllByRole("button", { name: /^Som/ });
        expect(buttons).toHaveLength(1);
        expect(Boolean(buttons[0].closest(".town-corner"))).toBe(wide);
        expect(Boolean(buttons[0].closest("#hud-menu-panel"))).toBe(!wide);
        expect(buttons[0].closest("[inert]")).toBeNull();
        await user.click(buttons[0]);
        expect(buttons[0].getAttribute("aria-pressed")).toBe("true");
        unmount();
      }
    } finally {
      window.matchMedia = original;
    }
  });

  it("primeira visita: ligado; alternar guarda a preferência e cliques sintéticos não liberam áudio", async () => {
    const { env, user, toggle, oscillators } = setup({ defaultOn: true });
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
    expect(env.created()).toBe(0);
    await user.click(toggle());
    expect(toggle().getAttribute("aria-pressed")).toBe("false");
    expect(env.storage.getItem(SOUND_STORAGE_KEY)).toBe("off");
    await user.click(toggle());
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
    expect(env.storage.getItem(SOUND_STORAGE_KEY)).toBe("on");
    await user.click(screen.getByRole("button", { name: /^Universidade.*aminhar/ }));
    expect(weekLeft()).toBe("28 h"); // o jogo segue
    expect(env.created()).toBe(0);
    expect(oscillators()).toBe(0);
  });

  it("com gesto confiável: deslocamento, ação aceita e fim de turno tocam um sinal cada; recusa e bots não", async () => {
    const { env, engine, user, toggle, oscillators } = setup();
    engine.noteGesture(); // o que o clique/toque/tecla reais fazem no provedor
    await user.click(toggle());
    expect(env.created()).toBe(1); // criado ao ligar, depois da ação explícita
    expect(oscillators()).toBe(0);

    await user.click(screen.getByRole("button", { name: /^Universidade.*aminhar/ }));
    expect(oscillators()).toBe(recipes.move.length);

    await endWeek(user);
    // Os bots jogaram (caminhadas e ações deles) e a semana virou: só o TurnEnded do humano soou.
    expect(oscillators()).toBe(recipes.move.length + recipes.turnEnd.length);
    expect(env.created()).toBe(1);
  });

  it("passo recusado (sem horas) não toca", async () => {
    const { env, engine, user, toggle, oscillators } = setup({ state: patch(fresh(1), { hours: 0 }) });
    engine.noteGesture();
    await user.click(toggle());
    await user.click(screen.getByRole("button", { name: /^Universidade/ }));
    expect(screen.getByRole("status").textContent).toContain("Não dá mais tempo esta semana.");
    expect(oscillators()).toBe(0);
    expect(env.created()).toBe(1);
  });

  it("nova renderização do mesmo estado não repete o som", async () => {
    const { engine, user, toggle, oscillators, rerender, view } = setup();
    engine.noteGesture();
    await user.click(toggle());
    await user.click(screen.getByRole("button", { name: /^Universidade.*aminhar/ }));
    const once = oscillators();
    expect(once).toBe(recipes.move.length);
    rerender(view);
    rerender(view);
    expect(oscillators()).toBe(once);
  });

  it("desligar corta o som ativo na hora e o jogo segue sem som", async () => {
    const { env, engine, user, toggle } = setup();
    engine.noteGesture();
    await user.click(toggle());
    await endWeek(user);
    const context = env.contexts[0];
    expect(context.audible).toBe(recipes.turnEnd.length);
    await user.click(toggle());
    expect(context.audible).toBe(0);
    expect(toggle().getAttribute("aria-pressed")).toBe("false");
    expect(env.storage.getItem(SOUND_STORAGE_KEY)).toBe("off");
    const before = context.oscillators.length;
    await user.click(screen.getByRole("button", { name: /Casa/ }));
    expect(context.oscillators.length).toBe(before);
  });

  it("teclado: Enter e Espaço alternam e o foco fica no botão", async () => {
    const { user, toggle } = setup();
    toggle().focus();
    await user.keyboard("{Enter}");
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(toggle());
    await user.keyboard(" ");
    expect(toggle().getAttribute("aria-pressed")).toBe("false");
    expect(document.activeElement).toBe(toggle());
  });

  it("recarga com preferência ligada: aparece ligado, mas mudo até um gesto confiável; o contexto só nasce no primeiro som", async () => {
    const first = makeEnv();
    first.storage.setItem(SOUND_STORAGE_KEY, "on");
    const { env, engine, user, toggle, oscillators } = setup({ env: makeEnv({ storage: first.storage }) });
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
    expect(env.created()).toBe(0);
    await user.click(screen.getByRole("button", { name: /^Universidade.*aminhar/ })); // eventos sintéticos: não liberam
    expect(oscillators()).toBe(0);
    expect(env.created()).toBe(0);
    engine.noteGesture();
    expect(env.created()).toBe(0); // gesto sozinho não cria o contexto
    await user.click(screen.getByRole("button", { name: /Casa/ }));
    expect(env.created()).toBe(1);
    expect(oscillators()).toBe(recipes.move.length);
  });

  it("sem Web Audio: o botão avisa, fica desativado e o jogo segue normalmente", async () => {
    const { env, user, toggle } = setup({ env: makeEnv({ supported: false }) });
    expect(toggle().getAttribute("aria-label")).toBe("Som indisponível");
    expect((toggle() as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: /^Universidade.*aminhar/ }));
    expect(weekLeft()).toBe("28 h");
    expect(env.created()).toBe(0);
  });

  it("contexto que falha ao criar: botão passa a indisponível sem derrubar a partida", async () => {
    const envStub = makeEnv({ context: () => { throw new Error("NotAllowedError"); } });
    envStub.storage.setItem(SOUND_STORAGE_KEY, "off");
    const { env, engine, user, toggle } = setup({ env: envStub });
    engine.noteGesture();
    await user.click(toggle());
    expect((toggle() as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {});
    await user.click(screen.getByRole("button", { name: /^Universidade.*aminhar/ }));
    expect(weekLeft()).toBe("28 h");
    expect(env.created()).toBe(1);
  });
});

it("o controle Música tem preferência independente e o provedor acompanha a visibilidade", async () => {
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  try {
    const { env, engine, user, toggle } = setup({ defaultOn: true });
    const music = screen.getByRole("button", { name: "Música" });
    expect(music.getAttribute("aria-pressed")).toBe("false");
    await user.click(music);
    expect(music.getAttribute("aria-pressed")).toBe("true");
    expect(env.storage.getItem(MUSIC_STORAGE_KEY)).toBe("on");
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
    expect(env.created()).toBe(0);
    engine.noteGesture();
    const ctx = env.contexts[0];
    const count = ctx.oscillators.length;
    expect(count).toBeGreaterThan(0);
    hidden.mockReturnValue(true);
    fireEvent(document, new Event("visibilitychange"));
    expect(ctx.oscillators.every((osc) => osc.stoppedAt === 0.025)).toBe(true);
    hidden.mockReturnValue(false);
    fireEvent(document, new Event("visibilitychange"));
    expect(ctx.oscillators.length).toBeGreaterThan(count);
  } finally {
    hidden.mockRestore();
  }
});
