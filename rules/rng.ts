/** PRNG do contrato: s' = (1664525 × s + 1013904223) mod 2^32. Em C#: unchecked(1664525u * s + 1013904223u). */
export function nextRandom(state: number): number {
  // Math.imul retains the low 32 bits of the product.
  return (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
}

export interface Draw {
  /** Inteiro em [0, n). */
  readonly value: number;
  readonly rngState: number;
}

/**
 * Uma amostra inteira em [0, n) com um passo do PRNG. Usa os 24 bits altos (os baixos do LCG são fracos):
 * `value = ((s' >> 8) × n) >> 24`. Em C#: `(uint)(((ulong)(s >> 8) * n) >> 24)`.
 */
export function drawBelow(rngState: number, n: number): Draw {
  const next = nextRandom(rngState);
  return { value: Math.floor(((next >>> 8) * n) / 16_777_216), rngState: next };
}
