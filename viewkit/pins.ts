// Etiqueta (chip com o nome) dos pinos do mapa: onde ela cabe na tela.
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

export interface ChipBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Tenta posições junto ao pino sem cobrir pinos, peões ou outro nome. */
export function fitChip(c: ChipInput, occupied: readonly ChipBox[]): ChipPlacement | undefined {
  const gap = c.gap ?? 6;
  const margin = c.margin ?? 8;
  const preferred = placeChip(c);
  const candidates = [
    preferred,
    {
      left: preferred.left,
      top: preferred.below ? c.tipY - c.pinHeight - gap - c.height : c.tipY + gap,
      below: !preferred.below,
    },
    { left: c.tipX + 24 + gap, top: c.tipY - (c.pinHeight + c.height) / 2, below: false },
    { left: c.tipX - 24 - gap - c.width, top: c.tipY - (c.pinHeight + c.height) / 2, below: false },
  ];
  return candidates.map(({ left, top, below }) => ({ left: Math.round(left), top: Math.round(top), below })).find(({ left, top }) => {
    const right = left + c.width;
    const bottom = top + c.height;
    return left >= margin && top >= margin && right <= c.viewWidth - margin && bottom <= c.viewHeight - margin &&
      !occupied.some((b) => left < b.right + gap && right > b.left - gap && top < b.bottom + gap && bottom > b.top - gap);
  });
}
