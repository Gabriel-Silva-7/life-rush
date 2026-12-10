// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { createRef } from "react";
import { clampView, maxScale, minScale, panBy, snapView, viewCenteredOn, visibleRect, zoomAt } from "../viewkit/camera";
import type { CameraBounds } from "../viewkit/camera";
import { FpsGuard, FrameLoop, lowerQuality, storedQuality, storeQuality } from "../viewkit/frameLoop";
import type { FrameScheduler } from "../viewkit/frameLoop";
import { CAMERA, MAP_LAYERS, MAP_SIZE, ambientEffects, sortByFoot, spriteBox, spritesOf } from "../viewkit/mapStage";
import type { MapSprite } from "../viewkit/mapStage";
import { MapStage } from "../views/town/MapStage";
import type { MapRuntime, MapStageHandle } from "../views/town/MapStage";
import town from "../content/town.json";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Agendador de mentira: os quadros só andam quando o teste manda. */
function fakeScheduler() {
  let hidden = false;
  let next = 1;
  const queue = new Map<number, (now: number) => void>();
  const scheduler: FrameScheduler = {
    request: (cb) => {
      const id = next++;
      queue.set(id, cb);
      return id;
    },
    cancel: (id) => queue.delete(id),
    hidden: () => hidden,
  };
  return {
    scheduler,
    pending: () => queue.size,
    setHidden(h: boolean) {
      hidden = h;
    },
    /** Roda um quadro no instante `now`. */
    frame(now: number) {
      const cbs = [...queue.values()];
      queue.clear();
      for (const cb of cbs) cb(now);
    },
  };
}

const phone: CameraBounds = { view: { width: 390, height: 844 }, world: MAP_SIZE, maxScale: CAMERA.maxScale };
const desktop: CameraBounds = { view: { width: 1280, height: 800 }, world: MAP_SIZE, maxScale: CAMERA.maxScale };

describe("camadas do mapa", () => {
  it("seguem a ordem do contrato: base embaixo, pins em cima", () => {
    expect(MAP_LAYERS.map((l) => l.id)).toEqual(["base", "lotes", "props", "ambiente", "atores", "estados", "luz", "pins"]);
    expect(MAP_LAYERS.map((l) => l.z)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it("montam no palco na mesma ordem, com z-index crescente, e só os pins recebem toque", () => {
    const runtime: MapRuntime = { loop: new FrameLoop(fakeScheduler().scheduler), quality: "alta", reducedMotion: false };
    render(<MapStage width={390} height={844} runtime={runtime} layers={{ pins: <button type="button">x</button> }} />);
    const layers = [...document.querySelectorAll<HTMLElement>(".map-camera > .map-layer")];
    expect(layers.map((l) => l.dataset.layer)).toEqual(MAP_LAYERS.map((l) => l.id));
    expect(layers.map((l) => Number(l.style.zIndex))).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    for (const l of layers) expect(l.style.pointerEvents).toBe(l.dataset.layer === "pins" ? "auto" : "none");
    // A camada de luz vazia não cria mistura.
    expect(layers.find((l) => l.dataset.layer === "luz")!.style.mixBlendMode).toBe("");
  });

  it("aplicam a câmera num único transform no contêiner, sem filtro", () => {
    const runtime: MapRuntime = { loop: new FrameLoop(fakeScheduler().scheduler), quality: "alta", reducedMotion: false };
    const ref = createRef<MapStageHandle>();
    render(<MapStage ref={ref} width={390} height={844} runtime={runtime} layers={{}} />);
    act(() => ref.current!.focus(578, 300));
    const cam = document.querySelector<HTMLElement>(".map-camera")!;
    expect(cam.style.transform).toMatch(/^translate\(-?\d+(\.\d+)?px, -?\d+(\.\d+)?px\) scale\([\d.]+\)$/);
    for (const el of document.querySelectorAll<HTMLElement>(".map-stage, .map-stage *")) expect(el.style.filter).toBe("");
  });

  it("ordenam lotes, props e atores pelo y do pé, de forma estável", () => {
    const sprite = (id: string, y: number, layer: MapSprite["layer"] = "props"): MapSprite => ({ id, layer, file: `${id}.webp`, x: 0, y, anchor: [0.5, 1], size: [10, 10] });
    expect(sortByFoot([sprite("c", 30), sprite("a", 10), sprite("b", 10), sprite("d", 5)]).map((s) => s.id)).toEqual(["d", "a", "b", "c"]);
    const list = [sprite("alto", 400, "atores"), sprite("baixo", 100, "atores"), sprite("lote", 50, "lotes")];
    expect(spritesOf("atores", list).map((s) => s.id)).toEqual(["baixo", "alto"]);
    expect(spriteBox({ x: 100, y: 200, anchor: [0.5, 1], size: [40, 60] })).toEqual({ left: 80, top: 140, width: 40, height: 60 });
  });

  it("vêm do content (nenhuma posição fixa no componente)", () => {
    // Só lotes por enquanto (cada um com âncora, tamanho e arquivo no content).
    for (const s of town.stage.sprites) expect(s.layer).toBe("lotes");
    expect(town.stage.cutouts.enabled).toBe(false);
  });
});

describe("câmera", () => {
  it("zoom mínimo cobre a tela e o máximo é a resolução 2×", () => {
    expect(minScale(phone)).toBeCloseTo(844 / 941);
    expect(minScale(desktop)).toBeCloseTo(Math.max(1280 / 1672, 800 / 941));
    expect(maxScale(phone)).toBe(2);
    expect(clampView(phone, { x: 0, y: 0, s: 10 }).s).toBe(2);
    expect(clampView(phone, { x: 0, y: 0, s: 0.1 }).s).toBeCloseTo(844 / 941);
  });

  it("nunca mostra borda vazia, em qualquer zoom e arrasto", () => {
    for (const b of [phone, desktop]) {
      for (const s of [minScale(b), 1, 1.5, 2]) {
        for (const [dx, dy] of [[5000, 5000], [-5000, -5000], [5000, -5000], [-5000, 5000]]) {
          const v = panBy(b, clampView(b, { x: 0, y: 0, s }), dx, dy);
          expect(v.x).toBeLessThanOrEqual(0);
          expect(v.y).toBeLessThanOrEqual(0);
          expect(v.x + b.world.width * v.s).toBeGreaterThanOrEqual(b.view.width - 1e-9);
          expect(v.y + b.world.height * v.s).toBeGreaterThanOrEqual(b.view.height - 1e-9);
        }
      }
    }
  });

  it("a folga embaixo deixa o mapa subir além do fim só por ela", () => {
    const b = { ...phone, extraBottom: 410 };
    const v = panBy(b, clampView(b, { x: 0, y: 0, s: minScale(b) }), 0, -99999);
    expect(v.y).toBeCloseTo(844 - 941 * v.s - 410);
  });

  it("centraliza um ponto (preso aos limites) e aproxima mantendo o ponto sob o dedo", () => {
    const s = minScale(phone);
    const v = viewCenteredOn(phone, 830, 520, s);
    expect(v.x + 830 * s).toBeCloseTo(195);
    const z = zoomAt(phone, v, 1.6, 100, 300);
    const before = { x: (100 - v.x) / v.s, y: (300 - v.y) / v.s };
    expect((100 - z.x) / z.s).toBeCloseTo(before.x);
    expect((300 - z.y) / z.s).toBeCloseTo(before.y);
    const r = visibleRect(phone, z);
    expect(r.width).toBeCloseTo(390 / 1.6);
  });

  it("em repouso, a translação cai no pixel do aparelho", () => {
    expect(snapView({ x: -278.6, y: -0.4, s: 0.9 }, 1)).toEqual({ x: -279, y: -0, s: 0.9 });
    expect(snapView({ x: -278.6, y: 0, s: 0.9 }, 2)).toEqual({ x: -278.5, y: 0, s: 0.9 });
  });

  it("selecionar um lugar centraliza com animação de até 400 ms; com movimento reduzido, pula direto", () => {
    const fake = fakeScheduler();
    const runtime: MapRuntime = { loop: new FrameLoop(fake.scheduler), quality: "alta", reducedMotion: false };
    const ref = createRef<MapStageHandle>();
    const { rerender } = render(<MapStage ref={ref} width={390} height={844} runtime={runtime} layers={{}} />);
    act(() => ref.current!.focus(300, 460, { animate: true }));
    const goal = ref.current!.target();
    expect(ref.current!.view()).not.toEqual(goal);
    act(() => fake.frame(1000));
    act(() => fake.frame(1000 + CAMERA.focusMs));
    expect(CAMERA.focusMs).toBeLessThanOrEqual(400);
    expect(ref.current!.view()).toEqual(goal);
    expect(fake.pending()).toBe(0);

    const reduced: MapRuntime = { ...runtime, reducedMotion: true };
    rerender(<MapStage ref={ref} width={390} height={844} runtime={reduced} layers={{}} />);
    act(() => ref.current!.focus(1500, 300, { animate: true }));
    expect(fake.pending()).toBe(0);
    expect(ref.current!.view()).toEqual(ref.current!.target());
  });
});

describe("loop único de quadros", () => {
  it("roda um só rAF para várias animações e para quando ninguém precisa", () => {
    const fake = fakeScheduler();
    const loop = new FrameLoop(fake.scheduler);
    const a = vi.fn(() => true);
    const b = vi.fn((now: number) => now < 32);
    const offA = loop.add(a);
    loop.add(b);
    expect(fake.pending()).toBe(1);
    fake.frame(16);
    fake.frame(32);
    expect(a).toHaveBeenCalledTimes(2);
    expect(b).toHaveBeenCalledTimes(2);
    expect(loop.size).toBe(1);
    offA();
    expect(loop.running).toBe(false);
    expect(fake.pending()).toBe(0);
  });

  it("pausa com a aba oculta e volta sem contar o intervalo", () => {
    const fake = fakeScheduler();
    const loop = new FrameLoop(fake.scheduler);
    const dts: number[] = [];
    loop.add((_now, dt) => {
      dts.push(dt);
    });
    fake.frame(0);
    fake.frame(16);
    fake.setHidden(true);
    loop.visibilityChanged();
    expect(fake.pending()).toBe(0);
    fake.setHidden(false);
    loop.visibilityChanged();
    fake.frame(60_000);
    expect(dts).toEqual([0, 16, 0]);
  });

  it("abaixo de 45 fps por 3 s, baixa um nível de qualidade e lembra na sessão", () => {
    const guard = new FpsGuard();
    let now = 0;
    let fired = 0;
    // 30 fps por 2,9 s: ainda não.
    while (now < 2900) {
      now += 33;
      if (guard.push(now, 33)) fired++;
    }
    expect(fired).toBe(0);
    while (now < 4000) {
      now += 33;
      if (guard.push(now, 33)) fired++;
    }
    expect(fired).toBe(1);
    // 60 fps não dispara.
    const ok = new FpsGuard();
    for (let t = 0; t < 10_000; t += 16) expect(ok.push(t, 16)).toBe(false);

    expect(lowerQuality("alta")).toBe("media");
    expect(lowerQuality("media")).toBe("baixa");
    expect(lowerQuality("baixa")).toBe("baixa");
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(storedQuality(storage)).toBe("alta");
    storeQuality("media", storage);
    expect(storedQuality(storage)).toBe("media");
  });

  it("o loop avisa quando o aparelho não aguenta", () => {
    const fake = fakeScheduler();
    const slow = vi.fn();
    const loop = new FrameLoop(fake.scheduler, slow);
    loop.add(() => true);
    for (let t = 0; t <= 3500; t += 40) fake.frame(t);
    expect(slow).toHaveBeenCalledTimes(1);
  });
});

describe("ambiente", () => {
  it("com movimento reduzido nenhuma animação de ambiente inicia", () => {
    for (const q of ["alta", "media", "baixa"] as const) expect(ambientEffects(q, true)).toEqual([]);
    expect(ambientEffects("alta", false)).toEqual(["pedestres", "ondas", "nuvens"]);
    expect(ambientEffects("media", false)).toEqual(["pedestres", "nuvens"]);
    expect(ambientEffects("baixa", false)).toEqual([]);
  });
});
