// Grafo de ruas da cidade (TS puro, testado): liga o que a arte tem ligado e acha o menor caminho. Quem desenha o
// mapa (content/town.json) declara trechos de ruas; aqui eles viram um grafo em que nós no mesmo ponto são um só e onde
// duas ruas se cruzam existe um cruzamento. Sem isso o caminho só troca de rua nos nós declarados e dá voltas enormes.

export type Xy = readonly [number, number];

export interface StreetGraph {
  /** Posição de cada nó do grafo (chave = ponto arredondado). */
  readonly points: ReadonlyMap<string, Xy>;
  /** Vizinhos de cada nó, com o comprimento do trecho. */
  readonly neighbors: ReadonlyMap<string, readonly { readonly id: string; readonly length: number }[]>;
  /** Nó do grafo que corresponde a cada nó declarado. */
  readonly nodeOf: ReadonlyMap<string, string>;
}

/** Pontos a menos de meio pixel um do outro são o mesmo nó. */
const SNAP = 0.5;
/** Um nó a menos disto de um trecho (fora das pontas) está sobre ele: o trecho se divide ali. */
const TOUCH = 0.75;
const EPS = 1e-6;

const keyOf = (x: number, y: number) => `${Math.round(x / SNAP)}_${Math.round(y / SNAP)}`;

interface Cut {
  readonly t: number;
  readonly x: number;
  readonly y: number;
}

export function buildStreetGraph(declared: Readonly<Record<string, Xy>>, links: readonly (readonly [string, string])[]): StreetGraph {
  const points = new Map<string, Xy>();
  const nodeOf = new Map<string, string>();
  for (const [id, p] of Object.entries(declared)) {
    const key = keyOf(p[0], p[1]);
    if (!points.has(key)) points.set(key, p);
    nodeOf.set(id, key);
  }

  // Trechos entre pontos distintos, sem repetir o mesmo trecho.
  const seen = new Set<string>();
  const segments: [string, string][] = [];
  for (const [a, b] of links) {
    const ka = nodeOf.get(a);
    const kb = nodeOf.get(b);
    if (ka === undefined || kb === undefined || ka === kb) continue;
    const id = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    if (seen.has(id)) continue;
    seen.add(id);
    segments.push([ka, kb]);
  }

  // Onde cada trecho se divide: cruzamentos com outros trechos e nós que tocam o seu meio.
  const cuts: Cut[][] = segments.map(() => []);
  segments.forEach(([ka, kb], i) => {
    const a = points.get(ka)!;
    const b = points.get(kb)!;
    for (let j = i + 1; j < segments.length; j++) {
      const c = points.get(segments[j][0])!;
      const d = points.get(segments[j][1])!;
      const den = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
      if (Math.abs(den) < 1e-9) continue;
      const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / den;
      const u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / den;
      if (t > EPS && t < 1 - EPS && u > EPS && u < 1 - EPS) {
        const x = a[0] + t * (b[0] - a[0]);
        const y = a[1] + t * (b[1] - a[1]);
        cuts[i].push({ t, x, y });
        cuts[j].push({ t: u, x, y });
      }
    }
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (const [key, p] of points) {
      if (key === ka || key === kb) continue;
      const t = ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (len * len);
      if (t <= EPS || t >= 1 - EPS) continue;
      const x = a[0] + t * (b[0] - a[0]);
      const y = a[1] + t * (b[1] - a[1]);
      if (Math.hypot(p[0] - x, p[1] - y) <= TOUCH) cuts[i].push({ t, x: p[0], y: p[1] });
    }
  });

  const neighbors = new Map<string, { id: string; length: number }[]>();
  const link = (from: string, to: string) => {
    if (from === to) return;
    const a = points.get(from)!;
    const b = points.get(to)!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (const [x, y] of [[from, to], [to, from]] as const) {
      const list = neighbors.get(x) ?? neighbors.set(x, []).get(x)!;
      if (!list.some((n) => n.id === y)) list.push({ id: y, length });
    }
  };
  segments.forEach(([ka, kb], i) => {
    const chain = [ka];
    for (const cut of [...cuts[i]].sort((p, q) => p.t - q.t)) {
      const key = keyOf(cut.x, cut.y);
      if (!points.has(key)) points.set(key, [cut.x, cut.y]);
      if (chain.at(-1) !== key) chain.push(key);
    }
    if (chain.at(-1) !== kb) chain.push(kb);
    for (let k = 1; k < chain.length; k++) link(chain[k - 1], chain[k]);
  });
  return { points, neighbors, nodeOf };
}

/** Menor caminho entre dois nós do grafo (ids de `nodeOf`); `null` se não houver. */
export function shortestRoute(graph: StreetGraph, start: string, goal: string): readonly string[] | null {
  const dist = new Map<string, number>([[start, 0]]);
  const previous = new Map<string, string>();
  const heap: [number, string][] = [[0, start]];
  const push = (item: [number, string]) => {
    heap.push(item);
    for (let i = heap.length - 1; i > 0; ) {
      const parent = (i - 1) >> 1;
      if (heap[parent][0] <= heap[i][0]) break;
      [heap[parent], heap[i]] = [heap[i], heap[parent]];
      i = parent;
    }
  };
  const pop = (): [number, string] => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  while (heap.length > 0) {
    const [d, id] = pop();
    if (id === goal) break;
    if (d > (dist.get(id) ?? Infinity)) continue;
    for (const next of graph.neighbors.get(id) ?? []) {
      const candidate = d + next.length;
      if (candidate < (dist.get(next.id) ?? Infinity)) {
        dist.set(next.id, candidate);
        previous.set(next.id, id);
        push([candidate, next.id]);
      }
    }
  }
  if (!dist.has(goal)) return null;
  const ids = [goal];
  while (ids[0] !== start) ids.unshift(previous.get(ids[0])!);
  return ids;
}
