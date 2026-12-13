import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSoundEngine, MUSIC_STORAGE_KEY, SOUND_STORAGE_KEY } from "../viewkit/sound";
import { FINALE_SECONDS, LOOP_SECONDS, MUSIC_LEVEL, scores } from "../viewkit/sound/score";
import { FakeContext, makeEnv, MemoryStorage } from "./audio-doubles";

function setup() {
  const ctx = new FakeContext();
  const env = makeEnv({ context: () => ctx, storage: new MemoryStorage() });
  const engine = createSoundEngine(env.deps);
  function advance(ticks: number) {
    for (let tick = 0; tick < ticks; tick += 1) {
      ctx.currentTime += 0.16;
      vi.advanceTimersByTime(160);
    }
  }
  return { ctx, env, engine, advance };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("trilha sintetizada", () => {
  it("começa só com gesto, em volume reduzido, e volta ao primeiro compasso depois de 80 segundos", () => {
    const { ctx, env, engine, advance } = setup();
    engine.setMusicScene("main");
    engine.setVisible(true);
    expect(env.created()).toBe(0);
    engine.noteGesture();
    expect(env.created()).toBe(1);
    expect(ctx.gains[0].gain.peak).toBe(MUSIC_LEVEL);
    expect(MUSIC_LEVEL * Math.max(...scores.main.map((note) => note.peak))).toBeLessThan(0.04);
    expect(ctx.oscillators.length).toBeLessThan(10);
    advance(502);

    expect(LOOP_SECONDS).toBeGreaterThanOrEqual(60);
    expect(scores.main.slice(0, 20).map((note) => note.frequency)).not.toEqual(
      scores.main.filter((note) => note.at >= LOOP_SECONDS / 2).slice(0, 20).map((note) => note.frequency),
    );
    const opening = ctx.oscillators.filter((osc) => osc.startedAt! < 0.28);
    const reprise = ctx.oscillators.filter((osc) => osc.startedAt! >= LOOP_SECONDS && osc.startedAt! < LOOP_SECONDS + 0.28);
    expect(reprise.map((osc) => osc.frequency.peak)).toEqual(opening.map((osc) => osc.frequency.peak));
    for (const osc of ctx.oscillators) {
      if (osc.startedAt! < LOOP_SECONDS) expect(osc.stoppedAt!).toBeLessThanOrEqual(LOOP_SECONDS + 0.03);
    }
  });

  it("a música tem preferência própria e Som corta ambos", () => {
    const { ctx, env, engine, advance } = setup();
    engine.noteGesture();
    const music = [...ctx.oscillators];
    expect(music.length).toBeGreaterThan(0);
    expect(engine.play("move")).toBe(true);
    const effect = ctx.oscillators.at(-1)!;
    engine.setMusicEnabled(false);
    expect(env.storage.getItem(MUSIC_STORAGE_KEY)).toBe("off");
    expect(env.storage.getItem(SOUND_STORAGE_KEY)).toBeNull();
    expect(music.every((osc) => osc.stoppedAt! <= 0.025)).toBe(true);
    expect(effect.stoppedNow).toBe(false);
    const count = ctx.oscillators.length;
    advance(10);
    expect(ctx.oscillators.length).toBe(count);
    expect(createSoundEngine(env.deps).getSnapshot().musicEnabled).toBe(false);
    engine.setMusicEnabled(true);
    advance(1);
    expect(ctx.oscillators.length).toBeGreaterThan(count);
    engine.setEnabled(false);
    expect(effect.stoppedNow).toBe(true);
    expect(engine.play("move")).toBe(false);
    expect(engine.getSnapshot().musicEnabled).toBe(true);
    expect(env.storage.getItem(MUSIC_STORAGE_KEY)).toBe("on");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("pausa com a aba oculta e retoma do mesmo trecho, com arranjo calmo dentro dos locais", () => {
    const { ctx, engine, advance } = setup();
    engine.setMusicScene("main");
    engine.setVisible(false);
    engine.noteGesture();
    expect(ctx.oscillators).toHaveLength(0);
    engine.setVisible(true);
    advance(7);
    engine.setIndoors(true);
    const count = ctx.oscillators.length;
    advance(6);
    expect(ctx.oscillators.slice(count).every((osc) => osc.type === "sine")).toBe(true);
    engine.setVisible(false);
    const pausedAt = ctx.currentTime;
    const beforePause = ctx.oscillators.length;
    advance(60);
    expect(ctx.oscillators).toHaveLength(beforePause);
    engine.setVisible(true);
    const resumedAt = ctx.currentTime;
    advance(4);
    const resumed = ctx.oscillators[beforePause];
    const expected = scores.calm.find((note) => note.at >= pausedAt - 0.03)!;
    expect(resumed.startedAt).toBeCloseTo(resumedAt + 0.06 + expected.at - pausedAt);
    expect(resumed.frequency.peak).toBeCloseTo(expected.frequency);
  });

  it("toca o fecho uma vez por visita ao resultado e para o agendador", () => {
    const { engine, ctx, advance } = setup();
    engine.noteGesture();
    engine.setMusicScene("finale");
    const previous = ctx.oscillators.length;
    advance(Math.ceil((FINALE_SECONDS + 0.2) / 0.16));
    const atEnd = ctx.oscillators.length;
    expect(atEnd).toBeGreaterThan(previous);
    expect(vi.getTimerCount()).toBe(0);
    engine.noteGesture();
    engine.setMusicScene("finale");
    advance(10);
    expect(ctx.oscillators.length).toBe(atEnd);
    engine.setMusicScene("calm");
    engine.setMusicScene("finale");
    expect(ctx.oscillators.length).toBeGreaterThan(atEnd);
  });

  it("não arranca após resume pendente se a aba se ocultou, nem tenta tocar sem Web Audio", async () => {
    const { engine, ctx } = setup();
    ctx.state = "suspended";
    ctx.resumeMode = "hang";
    engine.noteGesture();
    engine.setVisible(false);
    ctx.settle();
    await Promise.resolve();
    expect(ctx.oscillators).toHaveLength(0);
    engine.setVisible(true);
    expect(ctx.oscillators.length).toBeGreaterThan(0);

    const env = makeEnv({ supported: false, storage: new MemoryStorage() });
    const unsupported = createSoundEngine(env.deps);
    unsupported.noteGesture();
    expect(env.created()).toBe(0);
    expect(unsupported.getSnapshot().supported).toBe(false);
  });
});
