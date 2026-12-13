import { MUSIC_STORAGE_KEY } from "../viewkit/sound";
import type { AudioContextLike, SoundDeps, StorageLike } from "../viewkit/sound";

/** Double mínimo da Web Audio: registra osciladores e ganhos, e deixa o teste dirigir `state`/`resume`. */
export class FakeContext implements AudioContextLike {
  state = "running";
  currentTime = 0;
  destination = { kind: "destination" };
  oscillators: FakeOscillator[] = [];
  gains: FakeGain[] = [];
  resumeCalls = 0;
  /** `resolve`: acorda e resolve; `reject`: rejeita; `hang`: fica pendente até `settle()`. */
  resumeMode: "resolve" | "reject" | "hang" | "throw" = "resolve";
  private pending: (() => void) | null = null;

  resume(): Promise<void> {
    this.resumeCalls += 1;
    if (this.resumeMode === "throw") throw new Error("resume lançou");
    if (this.resumeMode === "reject") return Promise.reject(new Error("recusado"));
    if (this.resumeMode === "hang") return new Promise((resolve) => { this.pending = () => { this.state = "running"; resolve(); }; });
    this.state = "running";
    return Promise.resolve();
  }

  /** Resolve o `resume` pendente do modo `hang`. */
  settle() {
    this.pending?.();
    this.pending = null;
  }

  createOscillator() {
    const osc = new FakeOscillator();
    this.oscillators.push(osc);
    return osc;
  }

  createGain() {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }

  /** Quantos osciladores ainda estão ligados à saída (não cortados nem terminados). */
  get audible(): number {
    return this.oscillators.filter((osc) => !osc.stoppedNow).length;
  }
}

class FakeParam {
  peak = 0;
  setValueAtTime(value: number) { this.peak = Math.max(this.peak, value); }
  linearRampToValueAtTime(value: number) { this.peak = Math.max(this.peak, value); }
  exponentialRampToValueAtTime() {}
}

class FakeNode {
  connected = true;
  connect() {}
  disconnect() { this.connected = false; }
}

export class FakeGain extends FakeNode {
  gain = new FakeParam();
}

export class FakeOscillator extends FakeNode {
  type: OscillatorType = "sine";
  frequency = new FakeParam();
  onended: (() => void) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  start(when = 0) { this.startedAt = when; }
  stop(when = 0) { this.stoppedAt = when; }
  /** Parada imediata (`stop(0)`): é o corte do botão Som. */
  get stoppedNow() { return this.stoppedAt === 0; }
}

export class MemoryStorage implements StorageLike {
  readonly data = new Map<string, string>();
  getItem(key: string) { return this.data.get(key) ?? null; }
  setItem(key: string, value: string) { this.data.set(key, value); }
  removeItem(key: string) { this.data.delete(key); }
}

export interface Env {
  readonly deps: SoundDeps;
  readonly contexts: FakeContext[];
  readonly storage: MemoryStorage;
  /** Quantas vezes o motor pediu um contexto novo. */
  created: () => number;
}

export function makeEnv(options: { storage?: MemoryStorage; supported?: boolean; context?: () => FakeContext | null } = {}): Env {
  const contexts: FakeContext[] = [];
  const storage = options.storage ?? new MemoryStorage();
  if (!options.storage) storage.setItem(MUSIC_STORAGE_KEY, "off");
  const deps: SoundDeps = {
    supported: () => options.supported ?? true,
    createContext: () => {
      const made = options.context ? options.context() : new FakeContext();
      if (made) contexts.push(made);
      return made;
    },
    storage: () => storage,
  };
  let calls = 0;
  const counted: SoundDeps = { ...deps, createContext: () => { calls += 1; return deps.createContext(); } };
  return { deps: counted, contexts, storage, created: () => calls };
}
