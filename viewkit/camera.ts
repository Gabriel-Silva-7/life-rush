// Câmera do mapa: um único `translate + scale` aplicado ao contêiner das camadas. Tudo aqui é TS puro (sem DOM),
// em pixels de tela para a tela e em pixels da imagem base ("espaço do mapa") para o mundo.

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Ponto de tela = ponto do mapa × `s` + (`x`, `y`). */
export interface CameraView {
  readonly x: number;
  readonly y: number;
  readonly s: number;
}

export interface CameraBounds {
  /** Área visível (pixels de tela). */
  readonly view: Size;
  /** Tamanho do mapa (pixels da imagem). */
  readonly world: Size;
  /** Zoom máximo, em pixels de tela por pixel do mapa. Nunca fica abaixo do zoom mínimo. */
  readonly maxScale: number;
  /** Folga extra abaixo do mapa (pixels de tela), para um destino poder subir acima de uma folha aberta. */
  readonly extraBottom?: number;
}

/** Zoom mínimo: o mapa cobre a tela inteira (como `cover`), então nunca aparece borda vazia. */
export function minScale(b: Pick<CameraBounds, "view" | "world">): number {
  return Math.max(b.view.width / b.world.width, b.view.height / b.world.height);
}

export function maxScale(b: CameraBounds): number {
  return Math.max(minScale(b), b.maxScale);
}

export function clampScale(b: CameraBounds, s: number): number {
  return Math.min(maxScale(b), Math.max(minScale(b), s));
}

function clampAxis(t: number, view: number, content: number, extra = 0): number {
  const lo = Math.min(0, view - content - extra);
  return Math.min(0, Math.max(lo, t));
}

/** Prende a câmera nos limites: zoom entre o mínimo e o máximo e o mapa sempre cobrindo a tela. */
export function clampView(b: CameraBounds, v: CameraView): CameraView {
  const s = clampScale(b, v.s);
  return {
    s,
    x: clampAxis(v.x, b.view.width, b.world.width * s),
    y: clampAxis(v.y, b.view.height, b.world.height * s, b.extraBottom ?? 0),
  };
}

/** Câmera que põe o ponto do mapa (`mx`, `my`) no ponto de tela (`sx`, `sy`) — por padrão, o centro da tela. */
export function viewCenteredOn(b: CameraBounds, mx: number, my: number, s: number, sx = b.view.width / 2, sy = b.view.height / 2): CameraView {
  const k = clampScale(b, s);
  return clampView(b, { s: k, x: sx - mx * k, y: sy - my * k });
}

/** Zoom ancorado num ponto de tela (pinça ou roda do mouse): o ponto do mapa sob ele não sai do lugar. */
export function zoomAt(b: CameraBounds, v: CameraView, nextScale: number, sx: number, sy: number): CameraView {
  const s = clampScale(b, nextScale);
  const mx = (sx - v.x) / v.s;
  const my = (sy - v.y) / v.s;
  return clampView(b, { s, x: sx - mx * s, y: sy - my * s });
}

export function panBy(b: CameraBounds, v: CameraView, dx: number, dy: number): CameraView {
  return clampView(b, { s: v.s, x: v.x + dx, y: v.y + dy });
}

/** Ponto de tela → ponto do mapa. */
export function toMap(v: CameraView, sx: number, sy: number): { x: number; y: number } {
  return { x: (sx - v.x) / v.s, y: (sy - v.y) / v.s };
}

/** Retângulo do mapa visível na tela (pixels da imagem). */
export function visibleRect(b: Pick<CameraBounds, "view" | "world">, v: CameraView): { x: number; y: number; width: number; height: number } {
  const x = Math.max(0, -v.x / v.s);
  const y = Math.max(0, -v.y / v.s);
  return {
    x,
    y,
    width: Math.min(b.world.width - x, b.view.width / v.s),
    height: Math.min(b.world.height - y, b.view.height / v.s),
  };
}

/** Arredonda a translação ao pixel do aparelho: em repouso, a imagem cai exatamente na grade (sem borrão de meio pixel). */
export function snapView(v: CameraView, dpr = 1): CameraView {
  const r = (n: number) => Math.round(n * dpr) / dpr;
  return { s: v.s, x: r(v.x), y: r(v.y) };
}

export const easeOutCubic = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

/** Ponto intermediário entre duas câmeras (`t` de 0 a 1, já com a curva aplicada). */
export function lerpView(a: CameraView, z: CameraView, t: number): CameraView {
  return { x: a.x + (z.x - a.x) * t, y: a.y + (z.y - a.y) * t, s: a.s + (z.s - a.s) * t };
}

/** Inércia do arrasto: a velocidade (px/ms) cai pela metade a cada `halfLifeMs`. */
export function decay(velocity: number, dtMs: number, halfLifeMs = 120): number {
  return velocity * 0.5 ** (dtMs / halfLifeMs);
}

/** Abaixo disto (px/ms) a inércia para. */
export const MIN_FLING_SPEED = 0.02;
