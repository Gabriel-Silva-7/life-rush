// Motor de som: preferência (liga/desliga), contexto de áudio preguiçoso e síntese dos sinais. Sem React, sem estado de
// jogo, sem dependência direta do navegador (tudo entra por `SoundDeps`, então os testes usam doubles).
import type { GameEvent } from "../../rules";
import { cueFor, recipes } from "./cues";
import type { Cue } from "./cues";
import { createMusicTransport } from "./music";
import type { MusicScene } from "./score";

/** Chave própria do navegador (namespace vj26). Guarda só "on"/"off": nunca estado da partida. */
export const SOUND_STORAGE_KEY = "vj26.sound";
export const MUSIC_STORAGE_KEY = "vj26.music";

// O mínimo da Web Audio que o motor usa (o `AudioContext` real serve; os testes escrevem doubles pequenos).
interface ParamLike {
  setValueAtTime(value: number, time: number): unknown;
  linearRampToValueAtTime(value: number, time: number): unknown;
  exponentialRampToValueAtTime(value: number, time: number): unknown;
}
interface NodeLike {
  connect(destination: unknown): unknown;
  disconnect(): unknown;
}
interface OscillatorLike extends NodeLike {
  type: OscillatorType;
  readonly frequency: ParamLike;
  onended: (() => void) | null;
  start(when?: number): unknown;
  stop(when?: number): unknown;
}
interface GainLike extends NodeLike {
  readonly gain: ParamLike;
}
export interface AudioContextLike {
  readonly state: string;
  readonly currentTime: number;
  readonly destination: unknown;
  resume(): Promise<unknown>;
  createOscillator(): OscillatorLike;
  createGain(): GainLike;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface SoundDeps {
  /** Cria o contexto (chamado só sob demanda); pode devolver `null` ou lançar quando não há Web Audio. */
  readonly createContext: () => AudioContextLike | null;
  /** Há Web Audio neste navegador? (sem criar nada). Padrão: sim. */
  readonly supported?: () => boolean;
  /** Armazenamento do navegador; o acesso pode lançar (armazenamento bloqueado). */
  readonly storage: () => StorageLike | null;
}

/** O que a interface lê: preferência atual e se o som é possível neste navegador. */
export interface SoundSnapshot {
  readonly enabled: boolean;
  readonly musicEnabled: boolean;
  readonly supported: boolean;
}

export interface SoundEngine {
  readonly getSnapshot: () => SoundSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
  /** Liga ou desliga (ação explícita do jogador). Desligar silencia na hora e corta o que está tocando. Não libera o áudio sozinho: isso é `noteGesture`. */
  readonly setEnabled: (on: boolean) => void;
  readonly setMusicEnabled: (on: boolean) => void;
  readonly setMusicScene: (scene: MusicScene) => void;
  readonly setIndoors: (indoors: boolean) => void;
  readonly setVisible: (visible: boolean) => void;
  /** Registra um gesto confiável do jogador na aba (libera o áudio) e retoma um contexto suspenso. Quem chama garante que é gesto real. */
  readonly noteGesture: () => void;
  /**
   * Chamada pelo App depois de uma jogada do jogador `actor`: `own` são os eventos DELE (não os dos bots).
   * Devolve o sinal pedido (para teste); `null` se a jogada não pede som. Repetir os mesmos eventos não repete o som.
   */
  readonly notify: (own: readonly GameEvent[], actor: number, gameEnded: boolean) => Cue | null;
  /** Toca um sinal agora (se ligado, liberado e possível). Devolve se foi aceito. */
  readonly play: (cue: Cue) => boolean;
  /** Corta tudo que está tocando, sem mudar a preferência. */
  readonly stopAll: () => void;
}

interface Voice {
  stop(): void;
}

export function createSoundEngine(deps: SoundDeps): SoundEngine {
  let enabled = readPreference(deps, SOUND_STORAGE_KEY);
  let musicEnabled = readPreference(deps, MUSIC_STORAGE_KEY);
  let visible = true;
  let scene: MusicScene = "calm";
  let indoors = false;
  const music = createMusicTransport();
  let gesture = false;
  let failed = false;
  let context: AudioContextLike | null = null;
  // Só o pedido mais recente que esperava o contexto acordar; desligar o som o descarta.
  let waiting: Cue | null = null;
  let resuming = false;
  const voices = new Set<Voice>();
  const played = new WeakSet<object>();
  const listeners = new Set<() => void>();
  let snapshot = makeSnapshot();

  function isSupported(): boolean {
    if (failed) return false;
    try {
      return deps.supported ? deps.supported() : true;
    } catch {
      return false;
    }
  }

  function makeSnapshot(): SoundSnapshot {
    return { enabled, musicEnabled, supported: isSupported() };
  }

  function publish() {
    const next = makeSnapshot();
    if (next.enabled === snapshot.enabled && next.musicEnabled === snapshot.musicEnabled && next.supported === snapshot.supported) return;
    snapshot = next;
    for (const listener of [...listeners]) listener();
  }

  function ensureContext(): AudioContextLike | null {
    if (context && context.state === "closed") context = null;
    if (context) return context;
    if (failed || !isSupported()) return null;
    try {
      context = deps.createContext();
    } catch {
      context = null;
    }
    if (!context) {
      failed = true;
      publish();
    }
    return context;
  }

  /** Toca o pedido mais recente que esperava o contexto acordar (se ainda vale). */
  function flush(ctx: AudioContextLike) {
    const pending = waiting;
    waiting = null;
    if (pending && enabled) schedule(ctx, pending);
    if (wantsMusic()) music.start(ctx);
  }

  function wantsMusic() {
    return enabled && gesture && visible && musicEnabled;
  }

  function syncMusic() {
    if (!wantsMusic()) {
      music.pause();
      return;
    }
    const ctx = ensureContext();
    if (ctx) wake(ctx);
  }

  function syncScene() {
    music.setScene(scene === "main" && indoors ? "calm" : scene);
    syncMusic();
  }

  /** Acorda o contexto (suspenso por política do navegador ou interrompido); falhas ficam quietas e tentam de novo depois. */
  function wake(ctx: AudioContextLike) {
    if (ctx.state === "running") {
      flush(ctx);
      return;
    }
    if (resuming) return;
    resuming = true;
    let promise: Promise<unknown>;
    try {
      promise = Promise.resolve(ctx.resume());
    } catch {
      resuming = false;
      waiting = null;
      return;
    }
    promise.then(
      () => {
        resuming = false;
        if (ctx.state === "running") flush(ctx);
        else waiting = null;
      },
      () => {
        resuming = false;
        waiting = null;
      },
    );
  }

  function schedule(ctx: AudioContextLike, cue: Cue) {
    try {
      const bus = ctx.createGain();
      bus.connect(ctx.destination);
      const oscillators: OscillatorLike[] = [];
      const start = ctx.currentTime + 0.01;
      for (const note of recipes[cue]) {
        const osc = ctx.createOscillator();
        const envelope = ctx.createGain();
        const begin = start + note.at;
        const end = begin + note.dur;
        osc.type = note.wave;
        osc.frequency.setValueAtTime(note.freq, begin);
        if (note.to !== undefined) osc.frequency.linearRampToValueAtTime(note.to, end);
        envelope.gain.setValueAtTime(0.0001, begin);
        envelope.gain.linearRampToValueAtTime(note.gain, begin + 0.012);
        envelope.gain.exponentialRampToValueAtTime(0.0001, end);
        osc.connect(envelope);
        envelope.connect(bus);
        osc.start(begin);
        osc.stop(end + 0.02);
        oscillators.push(osc);
      }
      let live = oscillators.length;
      const voice: Voice = {
        stop() {
          voices.delete(voice);
          try {
            bus.disconnect();
          } catch {
            // nó já solto
          }
          for (const osc of oscillators) {
            try {
              osc.stop(0);
            } catch {
              // oscilador que já acabou
            }
          }
        },
      };
      voices.add(voice);
      for (const osc of oscillators) {
        osc.onended = () => {
          live -= 1;
          if (live <= 0) {
            voices.delete(voice);
            try {
              bus.disconnect();
            } catch {
              // nó já solto
            }
          }
        };
      }
    } catch {
      // Falha ao sintetizar nunca atrapalha o jogo.
    }
  }

  function play(cue: Cue): boolean {
    if (!enabled || !gesture) return false;
    const ctx = ensureContext();
    if (!ctx) return false;
    if (ctx.state === "running") {
      schedule(ctx, cue);
      return true;
    }
    // Contexto dormindo: só o pedido mais recente toca quando acordar (não despeja uma fila de sons atrasados).
    waiting = cue;
    wake(ctx);
    return true;
  }

  function stopAll() {
    waiting = null;
    music.pause();
    for (const voice of [...voices]) voice.stop();
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setEnabled(on) {
      if (on === enabled) return;
      enabled = on;
      writePreference(deps, SOUND_STORAGE_KEY, on);
      if (on) {
        // Ligar só prepara o contexto se já houve um gesto confiável na aba (o clique real no botão conta); um clique
        // sintético guarda a preferência, mas não libera nem cria nada.
        const ctx = gesture ? ensureContext() : null;
        if (ctx) wake(ctx);
      } else {
        stopAll();
      }
      publish();
    },
    setMusicEnabled(on) {
      if (on === musicEnabled) return;
      musicEnabled = on;
      writePreference(deps, MUSIC_STORAGE_KEY, on);
      syncMusic();
      publish();
    },
    setMusicScene(next) {
      scene = next;
      syncScene();
    },
    setIndoors(next) {
      indoors = next;
      syncScene();
    },
    setVisible(next) {
      visible = next;
      syncMusic();
    },
    noteGesture() {
      gesture = true;
      if (wantsMusic()) syncMusic();
      else if (enabled && context && context.state !== "running" && context.state !== "closed") wake(context);
    },
    notify(own, actor, gameEnded) {
      const decision = cueFor(own, actor, gameEnded);
      if (!decision || played.has(decision.trigger)) return null;
      played.add(decision.trigger);
      return play(decision.cue) ? decision.cue : null;
    },
    play,
    stopAll,
  };
}

function readPreference(deps: SoundDeps, key: string): boolean {
  try {
    return deps.storage()?.getItem(key) !== "off";
  } catch {
    return true;
  }
}

function writePreference(deps: SoundDeps, key: string, on: boolean) {
  try {
    deps.storage()?.setItem(key, on ? "on" : "off");
  } catch {
    // Armazenamento bloqueado ou cheio: a escolha vale só nesta aba.
  }
}

/** Dependências reais do navegador (AudioContext padrão ou prefixado; localStorage). */
export function browserSoundDeps(win: Window = window): SoundDeps {
  const globals = win as unknown as { AudioContext?: new () => AudioContext; webkitAudioContext?: new () => AudioContext };
  const Ctor = () => globals.AudioContext ?? globals.webkitAudioContext;
  return {
    createContext: () => {
      const Context = Ctor();
      return Context ? (new Context() as unknown as AudioContextLike) : null;
    },
    supported: () => Ctor() !== undefined,
    storage: () => win.localStorage,
  };
}
