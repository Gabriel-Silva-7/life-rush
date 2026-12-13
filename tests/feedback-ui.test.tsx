// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { offers, runBots, step } from "../rules";
import type { GameEvent, GameState } from "../rules";
import { MAX_FEEDBACK_MS } from "../viewkit/feedback";
import { createSoundEngine, recipes, SOUND_STORAGE_KEY, SoundProvider } from "../viewkit/sound";
import type { SoundEngine } from "../viewkit/sound";
import { FeedbackProvider, useFeedbackHost } from "../views/feedback/FeedbackLayer";
import type { FeedbackApi } from "../views/feedback/FeedbackLayer";
import { makeEnv, MemoryStorage } from "./audio-doubles";
import { at, fresh } from "./helpers";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  vi.stubGlobal("jest", vi);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 30_000 });

const reduceMotion = () =>
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: /reduce/.test(query), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));

const FRIDGE = { fridge: true, bed: false, luxuryBed: false };
const market = (fields = {}) => at(fresh(1), "mercado", { cash: 120, equipment: FRIDGE, ...fields }, 60);
const diner = (fields = {}) => at(fresh(1), "fastfood", { job: { jobId: "atendente", xp: 0, promoted: false }, ...fields }, 60);

/** A cidade com o som: `sound` liga a preferência; `gesture` faz o que um clique real faria no provedor. */
function setup(state: GameState, options: { sound?: boolean; gesture?: boolean; storage?: MemoryStorage } = {}) {
  const env = makeEnv({ storage: options.storage });
  const engine = createSoundEngine(env.deps);
  if (options.gesture ?? true) engine.noteGesture();
  if (options.sound !== undefined) engine.setEnabled(options.sound);
  render(
    <SoundProvider engine={engine}>
      <App search="" seed={1} animate={false} initialState={state} />
    </SoundProvider>,
  );
  const oscillators = () => env.contexts.reduce((total, context) => total + context.oscillators.length, 0);
  return { env, engine, user: userEvent.setup({ advanceTimers: vi.advanceTimersByTime }), oscillators };
}

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /^Menu de / }, { timeout: 10_000 }));
}

const doButton = (actionId: string) => document.querySelector<HTMLElement>(`.pm-offer[data-action="${actionId}"] .pm-do`)!;
const shots = (kind?: string) => [...document.querySelectorAll<HTMLElement>(`.fx-layer .fx-shot${kind ? `[data-kind="${kind}"]` : ""}`)];
const deltas = (shot: HTMLElement) => [...shot.querySelectorAll<HTMLElement>(".fx-delta")].map((node) => [node.dataset.target, node.textContent]);
const cash = () => Number(document.querySelector('.place-menu [data-wallet="cash"] dd .sr-only')!.textContent?.replace("$", ""));

describe("efeito de cada ação, do botão ao HUD", () => {
  it("comprar: o item chega e o dinheiro que saiu voando até a mão no HUD; some sozinho em até 1,2 s", async () => {
    const { user, oscillators } = setup(market(), { sound: true });
    await openMenu(user);
    const before = cash();
    await user.click(doButton("buy_food_small"));
    const [shot] = shots("buy");
    expect(shot).toBeDefined();
    expect(shot.querySelector(".fx-item")?.textContent).toBe("Cesta pequena");
    // O número é a variação real (a regra cobrou o preço), e pousa no contador da mão.
    expect(deltas(shot)).toEqual([["cash", `−$${before - cash()}`], ["fridge", "+2 Geladeira"]]);
    expect(shot.querySelector('.fx-delta[data-target="cash"]')!.getAttribute("data-landed")).toBe("hud");
    expect(Number(shot.dataset.ms)).toBeLessThanOrEqual(MAX_FEEDBACK_MS);
    expect(oscillators()).toBe(recipes.bag.length);
    act(() => vi.advanceTimersByTime(MAX_FEEDBACK_MS));
    expect(shots()).toHaveLength(0);
  });

  it("trabalhar: moedas e caixa registradora, com o salário que a regra pagou", async () => {
    const { user, oscillators } = setup(diner(), { sound: true });
    await openMenu(user);
    const before = cash();
    await user.click(doButton("work_shift"));
    const [shot] = shots("work");
    expect(shot.querySelector('.fx-glyph[data-glyph="coins"]')).not.toBeNull();
    const paid = cash() - before;
    expect(paid).toBeGreaterThan(0);
    expect(deltas(shot)[0]).toEqual(["cash", `+$${paid}`]);
    expect(oscillators()).toBe(recipes.register.length);
  });

  it("o efeito não bloqueia o próximo clique: duas compras seguidas, dois efeitos ao mesmo tempo", async () => {
    const { user } = setup(market());
    await openMenu(user);
    const before = cash();
    await user.click(doButton("buy_food_small"));
    const firstPurchase = shots("buy");
    expect(firstPurchase).toHaveLength(1);
    await user.click(doButton("buy_food_small"));
    expect(cash()).toBe(before - 32);
    const bothPurchases = shots("buy");
    expect(bothPurchases).toHaveLength(2);
    expect(bothPurchases).toContain(firstPurchase[0]);
  });
});

describe("ação recusada", () => {
  it("sem dinheiro: “não” curto e tremor no botão, sem desenho de recompensa nem números", async () => {
    const { user, oscillators } = setup(market({ cash: 0 }), { sound: true });
    await openMenu(user);
    const button = doButton("buy_food_small");
    fireEvent.click(button);
    const [shot] = shots("refused");
    expect(shot).toBeDefined();
    expect(shot.querySelector(".fx-glyph")).toBeNull();
    expect(shot.querySelector(".fx-delta")).toBeNull();
    expect(shots().filter((item) => item.dataset.kind !== "refused")).toHaveLength(0);
    expect(button.classList.contains("fx-shake")).toBe(true);
    expect(oscillators()).toBe(recipes.refuse.length);
  });

  it("sem horas (o clique nem chega às regras): a mesma recusa", async () => {
    const { user, oscillators } = setup(market({ hours: 0 }), { sound: true });
    await openMenu(user);
    const button = doButton("buy_food_small");
    fireEvent.click(button);
    expect(shots("refused")).toHaveLength(1);
    expect(button.classList.contains("fx-shake")).toBe(true);
    expect(oscillators()).toBe(recipes.refuse.length);
  });
});

describe("acessibilidade e som", () => {
  it("prefers-reduced-motion: item e números parados, sem voo nem tremor", async () => {
    reduceMotion();
    const { user } = setup(market());
    await openMenu(user);
    await user.click(doButton("buy_food_small"));
    const [shot] = shots("buy");
    expect(shot.dataset.reduced).toBe("true");
    expect(shot.querySelector(".fx-glyph")).toBeNull();
    const number = shot.querySelector<HTMLElement>('.fx-delta[data-target="cash"]')!;
    expect(number.classList.contains("is-static")).toBe(true);
    expect(number.style.getPropertyValue("--dx")).toBe("");
    expect(shot.querySelector(".fx-item")?.textContent).toBe("Cesta pequena");
    expect(document.querySelector('.place-menu [data-wallet="cash"] .pm-count')?.textContent).toBe("$104");
    cleanup();

    const refused = setup(market({ cash: 0 }));
    await openMenu(refused.user);
    const button = doButton("buy_food_small");
    await refused.user.click(button);
    expect(button.classList.contains("fx-shake")).toBe(false);
    expect(document.querySelector(".fx-layer .fx-delta, .fx-layer .fx-glyph")).toBeNull();
  });

  it("som desligado: nada toca, e a animação continua", async () => {
    const { env, user, oscillators } = setup(market(), { sound: false });
    await openMenu(user);
    await user.click(doButton("buy_food_small"));
    expect(shots("buy")).toHaveLength(1);
    expect(oscillators()).toBe(0);
    expect(env.created()).toBe(0);
  });

  it("nada toca antes da primeira interação real, mesmo com a preferência ligada; a animação aparece", async () => {
    const storage = new MemoryStorage();
    storage.setItem(SOUND_STORAGE_KEY, "on");
    // Cliques de teste são sintéticos: não contam como gesto do jogador.
    const { env, user, oscillators } = setup(market(), { gesture: false, storage });
    await openMenu(user);
    await user.click(doButton("buy_food_small"));
    expect(shots("buy")).toHaveLength(1);
    expect(env.created()).toBe(0);
    expect(oscillators()).toBe(0);
  });
});

describe("disparo sem clique (a vez de outro jogador)", () => {
  function Host({ engine, onReady }: { engine: SoundEngine; onReady: (api: FeedbackApi) => void }) {
    const host = useFeedbackHost(engine);
    useEffect(() => {
      onReady(host.api);
    }, [host.api, onReady]);
    return <FeedbackProvider api={host.api}>{host.layer}</FeedbackProvider>;
  }

  it("dado o resultado e o jogador, dispara o mesmo efeito (som e animação) sem depender de clique", async () => {
    const env = makeEnv();
    const engine = createSoundEngine(env.deps);
    engine.noteGesture();
    engine.setEnabled(true);
    let api: FeedbackApi | null = null;
    render(<Host engine={engine} onReady={(ready) => (api = ready)} />);
    // Os bots jogam pelas mesmas regras: pega a primeira ação aceita de um deles.
    const afterHuman = step(fresh(1), { type: "EndWeek", by: 0 }).state;
    const events: readonly GameEvent[] = runBots(afterHuman).events;
    const done = events.find((event) => event.type === "ActionDone");
    if (done?.type !== "ActionDone") throw new Error("nenhum bot agiu");
    expect(offers.some((offer) => offer.actionId === done.actionId)).toBe(true);
    let shown: readonly unknown[] = [];
    act(() => {
      shown = api!.fire({ events: [done], player: done.player });
    });
    expect(shown).toHaveLength(1);
    const [shot] = shots();
    expect(shot).toBeDefined();
    expect(shot.dataset.kind).not.toBe("generic");
    expect(env.contexts[0].oscillators.length).toBeGreaterThan(0);
    // O mesmo resultado de novo não repete o som (a identidade do evento já soou).
    const played = env.contexts[0].oscillators.length;
    act(() => {
      api!.fire({ events: [done], player: done.player });
    });
    expect(env.contexts[0].oscillators.length).toBe(played);
    // Para quem não agiu, nada.
    act(() => {
      expect(api!.fire({ events: [done], player: done.player === 0 ? 1 : 0 })).toEqual([]);
    });
  });
});
