import type { AudioContextLike } from "./engine";
import { FINALE_SECONDS, LOOP_SECONDS, MUSIC_LEVEL, scores } from "./score";
import type { MusicNote, MusicScene } from "./score";

type Gain = ReturnType<AudioContextLike["createGain"]>;
type Oscillator = ReturnType<AudioContextLike["createOscillator"]>;

export function scheduleMusicNote(ctx: AudioContextLike, bus: Gain, note: MusicNote, at: number, onEnd?: () => void): Oscillator {
  const osc = ctx.createOscillator();
  const envelope = ctx.createGain();
  const end = at + note.duration;
  osc.type = note.wave;
  osc.frequency.setValueAtTime(note.frequency, at);
  if (note.endFrequency !== undefined) osc.frequency.exponentialRampToValueAtTime(note.endFrequency, end);
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(note.peak, at + note.attack);
  envelope.gain.exponentialRampToValueAtTime(0.0001, end - 0.008);
  envelope.gain.linearRampToValueAtTime(0, end);
  osc.connect(envelope);
  envelope.connect(bus);
  osc.onended = () => {
    osc.disconnect();
    envelope.disconnect();
    onEnd?.();
  };
  osc.start(at);
  osc.stop(end);
  return osc;
}

/** Agenda só o trecho que vem a seguir, usando o relógio do contexto para todas as entradas. */
export function createMusicTransport() {
  let scene: MusicScene = "calm";
  let offset = 0;
  let run: {
    readonly ctx: AudioContextLike;
    readonly origin: number;
    readonly bus: Gain;
    readonly notes: Set<Oscillator>;
    scheduled: number;
    timer?: ReturnType<typeof setTimeout>;
  } | null = null;

  function pause() {
    if (!run) return;
    const { ctx, origin, bus, timer, notes } = run;
    run = null;
    clearTimeout(timer);
    const now = ctx.currentTime;
    const elapsed = Math.max(0, now - origin);
    offset = scene === "finale" ? Math.min(elapsed, FINALE_SECONDS) : elapsed % LOOP_SECONDS;
    if (notes.size === 0) {
      bus.disconnect();
      return;
    }
    const cut = now + 0.025;
    bus.gain.setValueAtTime(MUSIC_LEVEL, now);
    bus.gain.linearRampToValueAtTime(0, cut);
    for (const osc of notes) osc.stop(cut);
  }

  function tick() {
    const active = run;
    if (!active) return;
    const { ctx, origin, bus, notes } = active;
    if (ctx.state !== "running") {
      pause();
      return;
    }
    const now = ctx.currentTime;
    const elapsed = now - origin;
    if (scene === "finale" && elapsed >= FINALE_SECONDS) {
      pause();
      return;
    }
    const from = Math.max(active.scheduled, elapsed + 0.008);
    const until = elapsed + 0.25;
    const firstCycle = scene === "finale" ? 0 : Math.floor(from / LOOP_SECONDS);
    const lastCycle = scene === "finale" ? 0 : Math.floor(until / LOOP_SECONDS);
    for (let cycle = firstCycle; cycle <= lastCycle; cycle += 1) {
      const base = cycle * LOOP_SECONDS;
      const score = scores[scene];
      let lo = 0;
      let hi = score.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (base + score[mid].at < from) lo = mid + 1;
        else hi = mid;
      }
      for (let index = lo; index < score.length && base + score[index].at < until; index += 1) {
        const note = score[index];
        const osc = scheduleMusicNote(ctx, bus, note, origin + base + note.at, () => {
          notes.delete(osc);
          if (run !== active && notes.size === 0) bus.disconnect();
        });
        notes.add(osc);
      }
    }
    active.scheduled = until;
    active.timer = setTimeout(tick, 160);
  }

  return {
    setScene(next: MusicScene) {
      if (next === scene) return;
      if (next === "finale" || scene === "finale") {
        pause();
        offset = 0;
      }
      scene = next;
    },
    start(ctx: AudioContextLike) {
      if (run?.ctx === ctx || (scene === "finale" && offset >= FINALE_SECONDS)) return;
      pause();
      const bus = ctx.createGain();
      bus.gain.setValueAtTime(MUSIC_LEVEL, ctx.currentTime);
      bus.connect(ctx.destination);
      run = { ctx, bus, origin: ctx.currentTime + 0.03 - offset, scheduled: offset, notes: new Set() };
      tick();
    },
    pause,
  };
}
