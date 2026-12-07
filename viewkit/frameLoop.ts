// Loop único de quadros do mapa: um só `requestAnimationFrame` para todas as animações (câmera, boneco, veículos,
// ambiente). Para quando ninguém precisa de quadros e quando a aba fica oculta. Mede a taxa de quadros e baixa a
// qualidade se ela ficar abaixo do mínimo por tempo demais. TS puro: o relógio e o agendador são injetáveis.

export type MapQuality = "alta" | "media" | "baixa";
export const QUALITY_ORDER: readonly MapQuality[] = ["alta", "media", "baixa"];

/** Devolve `false` para sair do loop. */
export type FrameCallback = (now: number, dt: number) => boolean | void;

export interface FrameScheduler {
  request(cb: (now: number) => void): number;
  cancel(id: number): void;
  hidden(): boolean;
}

export interface FpsGuardOptions {
  /** Abaixo disto (quadros por segundo), por `windowMs` seguidos, a qualidade cai um nível. */
  readonly minFps: number;
  readonly windowMs: number;
  /** Peso de cada quadro novo na média móvel. */
  readonly smoothing: number;
  /** Intervalos maiores que isto (aba voltando, loop reiniciando) não contam na média. */
  readonly maxGapMs: number;
}

export const FPS_GUARD: FpsGuardOptions = { minFps: 45, windowMs: 3000, smoothing: 0.1, maxGapMs: 250 };

/** Média móvel da taxa de quadros. `push` devolve `true` quando a taxa ficou baixa pela janela inteira. */
export class FpsGuard {
  private avg = 0;
  private lowSince: number | null = null;
  constructor(private readonly opts: FpsGuardOptions = FPS_GUARD) {}

  reset(): void {
    this.avg = 0;
    this.lowSince = null;
  }

  get fps(): number {
    return this.avg;
  }

  push(now: number, dt: number): boolean {
    if (dt <= 0 || dt > this.opts.maxGapMs) return false;
    const fps = 1000 / dt;
    this.avg = this.avg === 0 ? fps : this.avg + (fps - this.avg) * this.opts.smoothing;
    if (this.avg >= this.opts.minFps) {
      this.lowSince = null;
      return false;
    }
    if (this.lowSince === null) this.lowSince = now;
    if (now - this.lowSince >= this.opts.windowMs) {
      this.lowSince = null;
      return true;
    }
    return false;
  }
}

export function lowerQuality(q: MapQuality): MapQuality {
  return QUALITY_ORDER[Math.min(QUALITY_ORDER.length - 1, QUALITY_ORDER.indexOf(q) + 1)];
}

export class FrameLoop {
  private readonly subs = new Set<FrameCallback>();
  private raf: number | null = null;
  private last: number | null = null;
  readonly guard: FpsGuard;

  constructor(
    private readonly scheduler: FrameScheduler,
    /** Chamado quando a taxa de quadros ficou baixa pela janela inteira. */
    private readonly onSlow: () => void = () => {},
    guard: FpsGuardOptions = FPS_GUARD,
  ) {
    this.guard = new FpsGuard(guard);
  }

  get running(): boolean {
    return this.raf !== null;
  }

  get size(): number {
    return this.subs.size;
  }

  /** Inscreve uma animação; devolve a função que a remove. */
  add(cb: FrameCallback): () => void {
    this.subs.add(cb);
    this.start();
    return () => {
      this.subs.delete(cb);
      if (this.subs.size === 0) this.stop();
    };
  }

  /** Aba oculta: o loop para; ao voltar, recomeça sem contar o intervalo na média. */
  visibilityChanged(): void {
    if (this.scheduler.hidden()) this.stop();
    else this.start();
  }

  dispose(): void {
    this.subs.clear();
    this.stop();
  }

  private start(): void {
    if (this.raf !== null || this.subs.size === 0 || this.scheduler.hidden()) return;
    this.last = null;
    this.raf = this.scheduler.request(this.tick);
  }

  private stop(): void {
    if (this.raf !== null) this.scheduler.cancel(this.raf);
    this.raf = null;
    this.last = null;
  }

  private readonly tick = (now: number) => {
    this.raf = null;
    const dt = this.last === null ? 0 : now - this.last;
    this.last = now;
    if (dt > 0 && this.guard.push(now, dt)) this.onSlow();
    for (const cb of [...this.subs]) {
      if (cb(now, dt) === false) this.subs.delete(cb);
    }
    if (this.subs.size > 0 && !this.scheduler.hidden()) this.raf = this.scheduler.request(this.tick);
    else this.last = null;
  };
}

/** Agendador do navegador (ou nenhum, fora dele). */
export function browserScheduler(): FrameScheduler {
  const hasRaf = typeof requestAnimationFrame === "function";
  return {
    request: (cb) => (hasRaf ? requestAnimationFrame(cb) : (setTimeout(() => cb(performance.now()), 16) as unknown as number)),
    cancel: (id) => (hasRaf ? cancelAnimationFrame(id) : clearTimeout(id)),
    hidden: () => typeof document !== "undefined" && document.hidden === true,
  };
}

const QUALITY_KEY = "life-rush:mapa:qualidade";

/** Qualidade lembrada na sessão (depois de uma queda automática). */
export function storedQuality(storage: Pick<Storage, "getItem"> | undefined = safeSession()): MapQuality {
  const q = storage?.getItem(QUALITY_KEY);
  return q === "media" || q === "baixa" ? q : "alta";
}

export function storeQuality(q: MapQuality, storage: Pick<Storage, "setItem"> | undefined = safeSession()): void {
  try {
    storage?.setItem(QUALITY_KEY, q);
  } catch {
    // Sem armazenamento: a qualidade vale só até recarregar.
  }
}

function safeSession(): Storage | undefined {
  try {
    return typeof sessionStorage === "undefined" ? undefined : sessionStorage;
  } catch {
    return undefined;
  }
}
