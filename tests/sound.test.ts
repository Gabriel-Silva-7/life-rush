import { describe, expect, it } from "vitest";
import { runBots, step } from "../rules";
import type { Action, GameEvent, GameState } from "../rules";
import { cueFor, createSoundEngine, cueSeconds, MUSIC_STORAGE_KEY, recipes, SOUND_STORAGE_KEY } from "../viewkit/sound";
import type { Cue } from "../viewkit/sound";
import { isActivation } from "../viewkit/sound/SoundProvider";
import { FakeContext, MemoryStorage, makeEnv } from "./audio-doubles";
import { at, fresh, patch } from "./helpers";

const cues = Object.keys(recipes) as Cue[];
const HUMAN = 0;
const act = (state: GameState, action: Action) => step(state, { ...action, by: HUMAN });

/** Motor já ligado e liberado (preferência + gesto), com um contexto criado só no primeiro som. */
function ready(options: Parameters<typeof makeEnv>[0] = {}) {
  const env = makeEnv(options);
  const engine = createSoundEngine(env.deps);
  engine.noteGesture();
  engine.setEnabled(true);
  return { env, engine };
}

describe("sinais: o que toca e o que não toca", () => {
  const start = fresh(1);
  const shop = at(patch(start, { cash: 200 }), "mercado", { equipment: { fridge: true, bed: false, luxuryBed: false } }, 58);

  it("deslocamento aceito = move; recusado = nada", () => {
    const walked = act(start, { type: "Walk", to: "universidade" });
    expect(cueFor(walked.events, HUMAN, false)?.cue).toBe("move");
    const refused = act(start, { type: "Walk", to: start.players[0].placeId });
    expect(refused.events[0].type).toBe("WalkRejected");
    expect(cueFor(refused.events, HUMAN, false)).toBeNull();
    const notMyTurn = step(start, { type: "Walk", to: "universidade", by: 1 });
    expect(cueFor(notMyTurn.events, HUMAN, false)).toBeNull();
  });

  it("ação/compra aceita = o som do efeito dela; recusada = o “não” curto", () => {
    const bought = act(shop, { type: "DoAction", placeId: "mercado", actionId: "buy_food_small" });
    expect(bought.events[0].type).toBe("ActionDone");
    expect(cueFor(bought.events, HUMAN, false)?.cue).toBe("bag");
    const broke = act(patch(shop, { cash: 0 }), { type: "DoAction", placeId: "mercado", actionId: "buy_food_small" });
    expect(broke.events[0].type).toBe("ActionRejected");
    expect(cueFor(broke.events, HUMAN, false)).toEqual({ cue: "refuse", trigger: broke.events[0] });
    // A recusa de outro jogador não toca.
    expect(cueFor(broke.events, 1, false)).toBeNull();
  });

  it("fim do turno do próprio humano = turnEnd (ou gameEnd se a partida acabou); recusa e escolha de evento = nada", () => {
    const ended = act(start, { type: "EndWeek" });
    expect(ended.events[0]).toEqual({ type: "TurnEnded", player: HUMAN });
    expect(cueFor(ended.events, HUMAN, false)?.cue).toBe("turnEnd");
    expect(cueFor(ended.events, HUMAN, true)?.cue).toBe("gameEnd");
    const pending = patch(start, { pendingEvent: "x" as never });
    const blocked = act(pending, { type: "EndWeek" });
    expect(blocked.events[0].type).toBe("EndWeekRejected");
    expect(cueFor(blocked.events, HUMAN, false)).toBeNull();
    expect(cueFor([{ type: "EventChosen", player: HUMAN, eventId: "e", optionIndex: 0, hours: 0, deltas: {} } as GameEvent], HUMAN, false)).toBeNull();
  });

  it("turnos dos bots: os eventos deles (e o fechamento da semana que eles causam) nunca tocam", () => {
    const humanStep = act(start, { type: "EndWeek" });
    const afterBots = runBots(humanStep.state);
    const botOnly = afterBots.events;
    expect(botOnly.some((event) => event.type === "Walked" || event.type === "ActionDone")).toBe(true);
    expect(botOnly.some((event) => event.type === "WeekEnded")).toBe(true);
    expect(cueFor(botOnly, HUMAN, false)).toBeNull();
    // Mesmo misturados aos do humano, só o TurnEnded dele conta, e só um sinal sai.
    expect(cueFor([...humanStep.events, ...botOnly], HUMAN, false)?.trigger).toBe(humanStep.events[0]);
  });

  it("cada sinal é curto, discreto e distinto", () => {
    for (const cue of cues) {
      expect(cueSeconds(cue)).toBeLessThanOrEqual(0.6);
      expect(recipes[cue].every((note) => note.gain <= 0.1)).toBe(true);
    }
    const shapes = new Set(cues.map((cue) => JSON.stringify(recipes[cue])));
    expect(shapes.size).toBe(cues.length);
  });
});

describe("preferência: primeira visita, recarga e armazenamento", () => {
  it("primeira visita: ligado, com contexto e som só depois de um gesto", () => {
    const env = makeEnv();
    const engine = createSoundEngine(env.deps);
    expect(engine.getSnapshot()).toEqual({ enabled: true, musicEnabled: false, supported: true });
    expect(engine.play("move")).toBe(false);
    expect(env.created()).toBe(0);
    engine.noteGesture();
    expect(engine.play("move")).toBe(true);
    expect(env.created()).toBe(1);
    expect(env.contexts[0].oscillators).toHaveLength(recipes.move.length);
    expect([...env.storage.data]).toEqual([[MUSIC_STORAGE_KEY, "off"]]);
  });

  it("ligar grava só a chave vj26.sound; recarregar mantém ligado, mas silencioso até um gesto, e o contexto nasce no primeiro som", () => {
    const first = makeEnv();
    first.storage.setItem(SOUND_STORAGE_KEY, "off");
    createSoundEngine(first.deps).setEnabled(true);
    expect([...first.storage.data]).toEqual([[MUSIC_STORAGE_KEY, "off"], [SOUND_STORAGE_KEY, "on"]]);
    expect(SOUND_STORAGE_KEY).toMatch(/^vj26\./);

    const reload = makeEnv({ storage: first.storage });
    const engine = createSoundEngine(reload.deps);
    expect(engine.getSnapshot().enabled).toBe(true);
    expect(engine.play("move")).toBe(false); // sem gesto na aba nova
    expect(reload.created()).toBe(0);
    engine.noteGesture();
    expect(reload.created()).toBe(0); // gesto sozinho não cria: o contexto é preguiçoso
    expect(engine.play("move")).toBe(true);
    expect(reload.created()).toBe(1);
    expect(reload.contexts[0].oscillators.length).toBe(recipes.move.length);
  });

  it("ligar sem gesto confiável (clique sintético) guarda a preferência, mas não cria nem toca nada", () => {
    const env = makeEnv();
    env.storage.setItem(SOUND_STORAGE_KEY, "off");
    const engine = createSoundEngine(env.deps);
    engine.setEnabled(true);
    expect(engine.getSnapshot().enabled).toBe(true);
    expect(engine.play("confirm")).toBe(false);
    expect(env.created()).toBe(0);
  });

  it("desligar grava off e recarrega desligado", () => {
    const { env, engine } = ready();
    engine.setEnabled(false);
    expect(env.storage.getItem(SOUND_STORAGE_KEY)).toBe("off");
    expect(createSoundEngine(makeEnv({ storage: env.storage }).deps).getSnapshot().enabled).toBe(false);
  });

  it("armazenamento bloqueado: usa a preferência padrão, e o botão ainda vale na aba", () => {
    const blocked = { supported: () => true, createContext: () => new FakeContext(), storage: () => { throw new Error("SecurityError"); } };
    const engine = createSoundEngine(blocked);
    expect(engine.getSnapshot().enabled).toBe(true);
    engine.noteGesture();
    expect(() => engine.setEnabled(false)).not.toThrow();
    expect(engine.getSnapshot().enabled).toBe(false);
    expect(() => engine.setEnabled(true)).not.toThrow();
    expect(engine.getSnapshot().enabled).toBe(true);
    expect(engine.play("move")).toBe(true);
    const readOnly = { ...blocked, storage: () => ({ getItem: () => "on", setItem: () => { throw new Error("QuotaExceeded"); } }) };
    const second = createSoundEngine(readOnly);
    expect(second.getSnapshot().enabled).toBe(true);
    expect(() => second.setEnabled(false)).not.toThrow();
    expect(second.getSnapshot().enabled).toBe(false);
  });
});

describe("saída: mute, repetição e reativação", () => {
  it("reutiliza um único contexto entre sinais", () => {
    const { env, engine } = ready();
    engine.play("move");
    engine.play("confirm");
    expect(env.created()).toBe(1);
    expect(env.contexts[0].oscillators.length).toBe(recipes.move.length + recipes.confirm.length);
  });

  it("silenciar corta o som ativo na hora e barra os novos; ligar de novo volta a tocar", () => {
    const { env, engine } = ready();
    engine.play("gameEnd");
    const context = env.contexts[0];
    expect(context.audible).toBe(recipes.gameEnd.length);
    engine.setEnabled(false);
    expect(context.audible).toBe(0);
    expect(context.gains[0].connected).toBe(false);
    const before = context.oscillators.length;
    expect(engine.play("move")).toBe(false);
    expect(context.oscillators.length).toBe(before);
    engine.setEnabled(true);
    expect(engine.play("move")).toBe(true);
    expect(context.oscillators.length).toBe(before + recipes.move.length);
    expect(env.created()).toBe(1);
  });

  it("o mesmo evento nunca toca duas vezes (nova renderização, reentrega)", () => {
    const { env, engine } = ready();
    const walked = act(fresh(1), { type: "Walk", to: "universidade" });
    expect(engine.notify(walked.events, HUMAN, false)).toBe("move");
    expect(engine.notify(walked.events, HUMAN, false)).toBeNull();
    expect(engine.notify([...walked.events], HUMAN, false)).toBeNull();
    expect(env.contexts[0].oscillators.length).toBe(recipes.move.length);
  });

  it("evento que chegou mudo (som desligado) não toca depois ao ligar", () => {
    const env = makeEnv();
    env.storage.setItem(SOUND_STORAGE_KEY, "off");
    const engine = createSoundEngine(env.deps);
    engine.noteGesture();
    const walked = act(fresh(1), { type: "Walk", to: "universidade" });
    expect(engine.notify(walked.events, HUMAN, false)).toBeNull();
    engine.setEnabled(true);
    expect(engine.notify(walked.events, HUMAN, false)).toBeNull();
    expect(env.created()).toBe(1); // criado ao ligar com gesto; sem nada agendado
    expect(env.contexts[0].oscillators.length).toBe(0);
  });

  it("contexto suspenso: retoma, e só o pedido mais recente toca", async () => {
    const sleeper = new FakeContext();
    sleeper.state = "suspended";
    sleeper.resumeMode = "hang";
    const { env, engine } = ready({ context: () => sleeper });
    expect(sleeper.oscillators.length).toBe(0);
    engine.play("move");
    engine.play("confirm");
    expect(sleeper.resumeCalls).toBe(1);
    expect(sleeper.oscillators.length).toBe(0);
    sleeper.settle();
    await Promise.resolve();
    await Promise.resolve();
    expect(sleeper.oscillators.length).toBe(recipes.confirm.length);
    expect(env.created()).toBe(1);
  });

  it("desligar e ligar de novo enquanto o resume está pendente não revive o som antigo", async () => {
    const sleeper = new FakeContext();
    sleeper.state = "suspended";
    sleeper.resumeMode = "hang";
    const { engine } = ready({ context: () => sleeper });
    engine.play("move");
    engine.setEnabled(false);
    engine.setEnabled(true);
    sleeper.settle();
    await Promise.resolve();
    await Promise.resolve();
    expect(sleeper.oscillators.length).toBe(0);
    // Um pedido feito depois de religar toca normalmente.
    engine.play("confirm");
    expect(sleeper.oscillators.length).toBe(recipes.confirm.length);
  });

  it("falha ao retomar (rejeita ou lança): sem exceção, sem som atrasado; uma tentativa posterior funciona", async () => {
    const stubborn = new FakeContext();
    stubborn.state = "suspended";
    stubborn.resumeMode = "reject";
    const { engine } = ready({ context: () => stubborn });
    expect(() => engine.play("move")).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
    expect(stubborn.oscillators.length).toBe(0);
    stubborn.resumeMode = "throw";
    expect(() => engine.play("move")).not.toThrow();
    expect(stubborn.oscillators.length).toBe(0);
    stubborn.resumeMode = "resolve";
    engine.noteGesture(); // gesto confiável seguinte retoma o contexto
    await Promise.resolve();
    await Promise.resolve();
    expect(stubborn.state).toBe("running");
    engine.play("move");
    expect(stubborn.oscillators.length).toBe(recipes.move.length);
  });

  it("síntese que falha no meio não derruba o jogo", () => {
    const broken = new FakeContext();
    broken.createOscillator = () => { throw new Error("sem osciladores"); };
    const { engine } = ready({ context: () => broken });
    expect(() => engine.play("move")).not.toThrow();
  });
});

describe("ambiente sem áudio", () => {
  it("AudioContext indisponível: botão marcado como indisponível e nada lança", () => {
    const env = makeEnv({ supported: false });
    const engine = createSoundEngine(env.deps);
    expect(engine.getSnapshot()).toEqual({ enabled: true, musicEnabled: false, supported: false });
    engine.noteGesture();
    expect(() => engine.setEnabled(true)).not.toThrow();
    expect(engine.play("move")).toBe(false);
    expect(env.created()).toBe(0);
  });

  it("construtor devolve null ou lança: vira indisponível, avisa a interface e o jogo segue", () => {
    for (const make of [() => null, () => { throw new Error("NotAllowedError"); }]) {
      const env = makeEnv({ context: make as () => FakeContext | null });
      const engine = createSoundEngine(env.deps);
      let notified = 0;
      engine.subscribe(() => { notified += 1; });
      engine.noteGesture();
      engine.setEnabled(true);
      expect(() => engine.play("move")).not.toThrow();
      expect(engine.play("move")).toBe(false);
      expect(engine.getSnapshot().supported).toBe(false);
      expect(notified).toBeGreaterThan(0);
      expect(env.created()).toBe(1); // não insiste a cada sinal
    }
  });

  it("o snapshot só muda de identidade quando algo muda", () => {
    const engine = createSoundEngine(makeEnv().deps);
    const first = engine.getSnapshot();
    engine.setEnabled(true);
    expect(engine.getSnapshot()).toBe(first);
    engine.setEnabled(false);
    expect(engine.getSnapshot()).not.toBe(first);
  });

  it("MemoryStorage guarda só o que o motor escreve", () => {
    const storage = new MemoryStorage();
    createSoundEngine(makeEnv({ storage }).deps).setEnabled(false);
    expect(storage.data.size).toBe(1);
  });
});

describe("gestos que liberam o áudio", () => {
  const event = (type: string, extra: Record<string, unknown> = {}, isTrusted = true) => ({ type, isTrusted, ...extra }) as Parameters<typeof isActivation>[0];
  it("só eventos confiáveis; mouse ao apertar, toque/caneta ao soltar, teclado (menos Esc) e clique", () => {
    expect(isActivation(event("click", {}, false))).toBe(false);
    expect(isActivation(event("pointerdown", { pointerType: "mouse" }, false))).toBe(false);
    expect(isActivation(event("pointerdown", { pointerType: "mouse" }))).toBe(true);
    expect(isActivation(event("pointerdown", { pointerType: "touch" }))).toBe(false);
    expect(isActivation(event("pointerup", { pointerType: "touch" }))).toBe(true);
    expect(isActivation(event("pointerup", { pointerType: "pen" }))).toBe(true);
    expect(isActivation(event("pointerup", { pointerType: "mouse" }))).toBe(false);
    expect(isActivation(event("keydown", { key: "Enter" }))).toBe(true);
    expect(isActivation(event("keydown", { key: "Escape" }))).toBe(false);
    expect(isActivation(event("click"))).toBe(true);
    expect(isActivation(event("pointermove"))).toBe(false);
  });
});
