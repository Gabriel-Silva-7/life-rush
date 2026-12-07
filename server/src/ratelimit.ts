// Rate limit em memória (janela deslizante) e bloqueio progressivo após falhas. Um processo só: o estado zera ao
// reiniciar. Chaves por IP e por e-mail, nunca guardadas em disco.

export interface Limit {
  readonly max: number;
  readonly windowMs: number;
}

export interface Verdict {
  readonly allowed: boolean;
  /** Segundos até tentar de novo (só quando recusado). */
  readonly retryAfter: number;
}

export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  constructor(private readonly now: () => number = Date.now) {}

  /** Conta uma tentativa em `key` e diz se ainda cabe. Tentativas recusadas não estendem a janela. */
  hit(key: string, limit: Limit): Verdict {
    const now = this.now();
    const recent = (this.hits.get(key) ?? []).filter((at) => now - at < limit.windowMs);
    if (recent.length >= limit.max) {
      this.hits.set(key, recent);
      return { allowed: false, retryAfter: Math.max(1, Math.ceil((recent[0] + limit.windowMs - now) / 1000)) };
    }
    recent.push(now);
    this.hits.set(key, recent);
    return { allowed: true, retryAfter: 0 };
  }

  /** Esquece as chaves sem atividade recente (chamada de tempos em tempos). */
  sweep(maxWindowMs: number): void {
    const now = this.now();
    for (const [key, list] of this.hits) {
      if (!list.some((at) => now - at < maxWindowMs)) this.hits.delete(key);
    }
  }

  reset(): void {
    this.hits.clear();
  }
}

export interface LockPolicy {
  /** Falhas toleradas antes do primeiro bloqueio. */
  readonly freeFailures: number;
  readonly baseMs: number;
  readonly maxMs: number;
}

/** Bloqueio progressivo: depois de `freeFailures`, cada falha dobra o tempo de espera (até `maxMs`). */
export class FailureLock {
  private readonly state = new Map<string, { failures: number; lockedUntil: number; lastAt: number }>();
  constructor(private readonly policy: LockPolicy, private readonly now: () => number = Date.now) {}

  /** Segundos de bloqueio restantes (0 = livre). */
  locked(key: string): number {
    const entry = this.state.get(key);
    if (!entry) return 0;
    return Math.max(0, Math.ceil((entry.lockedUntil - this.now()) / 1000));
  }

  fail(key: string): void {
    const now = this.now();
    const entry = this.state.get(key) ?? { failures: 0, lockedUntil: 0, lastAt: now };
    // Falhas antigas (o dobro do teto sem nova falha) deixam de contar.
    if (now - entry.lastAt > this.policy.maxMs * 2) entry.failures = 0;
    entry.failures += 1;
    entry.lastAt = now;
    const over = entry.failures - this.policy.freeFailures;
    if (over > 0) entry.lockedUntil = now + Math.min(this.policy.maxMs, this.policy.baseMs * 2 ** (over - 1));
    this.state.set(key, entry);
  }

  succeed(key: string): void {
    this.state.delete(key);
  }

  sweep(): void {
    const now = this.now();
    for (const [key, entry] of this.state) {
      if (now - entry.lastAt > this.policy.maxMs * 2 && entry.lockedUntil < now) this.state.delete(key);
    }
  }
}
