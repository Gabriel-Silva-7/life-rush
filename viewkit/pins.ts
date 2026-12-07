// Etiqueta (chip com o nome) dos pinos do mapa: onde ela fica na tela e quem a mostra quando dois pinos se encostam.
// TS puro, em pixels de tela.

export interface ChipInput {
  /** Ponta do pino na tela. */
  readonly tipX: number;
  readonly tipY: number;
  /** Altura do pino na tela (o chip fica acima da cabeça dele). */
  readonly pinHeight: number;
  readonly width: number;
  readonly height: number;
  /** Área visível. */
  readonly viewWidth: number;
  readonly viewHeight: number;
  /** Distância entre o pino e o chip. */
  readonly gap?: number;
  /** Margem mínima até a borda da tela. */
  readonly margin?: number;
  /** Primeira linha livre no topo da tela (abaixo disso o chip cabe em cima do pino). */
  readonly top?: number;
}

export interface ChipPlacement {
  readonly left: number;
  readonly top: number;
  /** O chip foi para baixo da ponta, por falta de espaço no topo. */
  readonly below: boolean;
}

/** Chip acima do pino; sem espaço no topo, abaixo da ponta. Sempre dentro da tela na horizontal e na vertical. */
export function placeChip(c: ChipInput): ChipPlacement {
  const gap = c.gap ?? 6;
  const margin = c.margin ?? 8;
  const topLimit = Math.max(margin, c.top ?? margin);
  const above = c.tipY - c.pinHeight - gap - c.height;
  const below = above < topLimit;
  const rawTop = below ? c.tipY + gap : above;
  const maxLeft = Math.max(margin, c.viewWidth - margin - c.width);
  const maxTop = Math.max(topLimit, c.viewHeight - margin - c.height);
  return {
    left: Math.min(maxLeft, Math.max(margin, c.tipX - c.width / 2)),
    top: Math.min(maxTop, Math.max(topLimit, rawTop)),
    below,
  };
}

export interface ChipCandidate {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

/**
 * Pinos que mostram o chip: com dois pinos a menos de `distance` px um do outro, o selecionado fica e os outros somem
 * o chip. Sem selecionado entre os que se encostam, fica o primeiro da lista.
 */
export function visibleChips(candidates: readonly ChipCandidate[], selectedId: string | null, distance: number): string[] {
  const ordered = [...candidates].sort((a, b) => Number(b.id === selectedId) - Number(a.id === selectedId));
  const kept: ChipCandidate[] = [];
  for (const c of ordered) {
    if (kept.some((k) => Math.hypot(k.x - c.x, k.y - c.y) < distance)) continue;
    kept.push(c);
  }
  return kept.map((k) => k.id);
}
