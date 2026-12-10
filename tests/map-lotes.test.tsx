// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { readFileSync, statSync } from "node:fs";
import art from "../content/art.json";
import town from "../content/town.json";
import { FrameLoop } from "../viewkit/frameLoop";
import type { FrameScheduler } from "../viewkit/frameLoop";
import { SPRITES, spriteBox, spritesOf, visibleSprites } from "../viewkit/mapStage";
import type { MapSprite } from "../viewkit/mapStage";
import { IMAGE, destinations, doorPoint, nodes, occluders, pinTip, townPath } from "../viewkit/town";
import { townArt } from "../views/town/ArtPicture";
import { MapStage, spriteNeedsDense } from "../views/town/MapStage";
import type { MapRuntime, MapStageHandle } from "../views/town/MapStage";
import { App } from "../src/App";
import { fresh } from "./helpers";

vi.mock("../views/c/CView", () => ({ default: () => <div data-testid="c-stub" /> }));
vi.setConfig({ testTimeout: 20_000 });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const ASSETS = "src/assets/town/";
const LOTES = spritesOf("lotes");
const MAX_BYTES = 90_000;

/** Largura e altura de um WebP (cabeçalho VP8X, VP8 ou VP8L). */
function webpSize(path: string): [number, number] {
  const b = readFileSync(path);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const text = (at: number) => String.fromCharCode(...b.subarray(at, at + 4));
  const u24 = (at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
  expect(text(0)).toBe("RIFF");
  expect(text(8)).toBe("WEBP");
  const chunk = text(12);
  if (chunk === "VP8X") return [1 + u24(24), 1 + u24(27)];
  if (chunk === "VP8L") {
    const bits = v.getUint32(21, true);
    return [1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff)];
  }
  return [v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff];
}

type Box = { left: number; top: number; width: number; height: number };
const inBox = (x: number, y: number, b: Box) => x >= b.left && x <= b.left + b.width && y >= b.top && y <= b.top + b.height;

/**
 * Base do prédio: a faixa de baixo do desenho (do pé até 30% da altura acima dele), no miolo (60% da largura). Acima
 * dela o desenho é telhado e fachada, que na vista inclinada tapam a calçada de trás como os prédios da arte base.
 */
function footprint(s: MapSprite): Box {
  const box = spriteBox(s);
  const h = s.size[1] * 0.3;
  return { left: box.left + s.size[0] * 0.2, top: s.y - h, width: s.size[0] * 0.6, height: h };
}

describe("lotes novos: dados", () => {
  it("são os 11 lotes do PR4, na camada lotes, ordenados pelo y do pé", () => {
    expect(LOTES.map((s) => s.id).sort()).toEqual([
      "lote-banca-jornal",
      "lote-banca-zoeiro",
      "lote-banco",
      "lote-barraquinha-festa",
      "lote-casa-laje",
      "lote-casa-vila",
      "lote-kitnet-mural",
      "lote-loja-moveis",
      "lote-only-patinhas",
      "lote-revenda",
      "lote-sobrado-varal",
    ]);
    expect(SPRITES.filter((s) => s.layer === "lotes")).toHaveLength(11);
    const ys = LOTES.map((s) => s.y);
    expect(ys).toEqual([...ys].sort((a, b) => a - b));
  });

  it("cada lote tem 1× e 2× no disco, até 90 KB cada, com o 1× na metade do 2× e o tamanho no mapa na mesma proporção", () => {
    for (const s of LOTES) {
      const x1 = `${ASSETS}${s.file}.webp`;
      const x2 = `${ASSETS}${s.file}@2x.webp`;
      expect(statSync(x1).size, `${s.id} 1×`).toBeLessThanOrEqual(MAX_BYTES);
      expect(statSync(x2).size, `${s.id} 2×`).toBeLessThanOrEqual(MAX_BYTES);
      const [w1, h1] = webpSize(x1);
      const [w2, h2] = webpSize(x2);
      expect(Math.abs(w1 - w2 / 2), `${s.id} largura`).toBeLessThanOrEqual(1);
      expect(Math.abs(h1 - h2 / 2), `${s.id} altura`).toBeLessThanOrEqual(1);
      // O desenho não é esticado: proporção do mapa = proporção do arquivo (até 2%).
      expect(Math.abs(s.size[0] / s.size[1] / (w2 / h2) - 1), `${s.id} proporção`).toBeLessThan(0.02);
      // O 1× já tem pelo menos tantos pixels quanto o mapa mostra em 1×.
      expect(w1).toBeGreaterThanOrEqual(s.size[0]);
    }
  });

  it("cada lote entra no índice da arte com o 2× liberado", () => {
    for (const s of LOTES) {
      expect(art.dense, s.id).toContain(s.file);
      const set = townArt.get(s.file);
      expect(set?.x1.webp, `${s.id} 1×`).toBeTruthy();
      expect(set?.x2?.webp, `${s.id} 2×`).toBeTruthy();
    }
  });

  it("cada lote tem âncora no pé (0..1) e cabe inteiro dentro do mapa", () => {
    for (const s of LOTES) {
      const [ax, ay] = s.anchor;
      expect(ax, s.id).toBeGreaterThanOrEqual(0);
      expect(ax, s.id).toBeLessThanOrEqual(1);
      expect(ay, s.id).toBeGreaterThan(0.5);
      expect(ay, s.id).toBeLessThanOrEqual(1);
      const box = spriteBox(s);
      expect(box.left >= 0 && box.top >= 0 && box.left + box.width <= IMAGE.width && box.top + box.height <= IMAGE.height, s.id).toBe(true);
    }
  });

  it("nenhum lote cobre pino, ponto de destaque ou porta de outro lugar", () => {
    for (const s of LOTES) {
      const box = spriteBox(s);
      for (const d of destinations) {
        if (d.id === s.placeId) continue;
        const tip = pinTip(d);
        const door = doorPoint(d.id);
        expect(inBox(tip.x, tip.y, box), `${s.id} cobre o pino de ${d.id}`).toBe(false);
        expect(inBox(d.pinAt[0], d.pinAt[1], box), `${s.id} cobre o destaque de ${d.id}`).toBe(false);
        expect(inBox(door.x, door.y, box), `${s.id} cobre a porta de ${d.id}`).toBe(false);
      }
    }
  });

  it("a base de cada lote fica no gramado: nenhum nó de rua e nenhuma rota a pé passam por ela", () => {
    // Pontos de todas as rotas porta a porta, a cada 3 px.
    const samples: [number, number][] = [];
    for (const a of destinations) {
      for (const b of destinations) {
        if (a.id === b.id) continue;
        const path = townPath(a.id, b.id);
        for (let i = 1; i < path.length; i++) {
          const [p, q] = [path[i - 1], path[i]];
          const steps = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / 3));
          for (let k = 0; k <= steps; k++) samples.push([p.x + ((q.x - p.x) * k) / steps, p.y + ((q.y - p.y) * k) / steps]);
        }
      }
    }
    for (const s of LOTES) {
      const base = footprint(s);
      const onNodes = Object.entries(nodes).filter(([, [x, y]]) => inBox(x, y, base)).map(([id]) => id);
      expect(onNodes, `${s.id} sobre nós de rua`).toEqual([]);
      const onRoutes = samples.filter(([x, y]) => inBox(x, y, base)).map(([x, y]) => `(${x.toFixed(0)},${y.toFixed(0)})`);
      expect(onRoutes.slice(0, 5), `${s.id} sobre rotas`).toEqual([]);
    }
  });

  it("nenhum recorte de oclusão cai num lote (senão a arte antiga voltaria por cima do boneco)", () => {
    for (const s of LOTES) {
      // Sem a margem transparente da imagem (8% de cada lado).
      const full = spriteBox(s);
      const box = { left: full.left + full.width * 0.08, top: full.top + full.height * 0.08, width: full.width * 0.84, height: full.height * 0.84 };
      for (const o of occluders) for (const [x, y] of o.points) expect(inBox(x, y, box), `${s.id} × ${o.id}`).toBe(false);
    }
  });

  it("Banco, Revenda e Loja de móveis: o lote é o prédio do lugar, com porta e pino logo à frente da fachada", () => {
    for (const id of ["banco", "revenda", "shopping"]) {
      const s = LOTES.find((l) => l.placeId === id)!;
      const d = destinations.find((p) => p.id === id)!;
      expect(s, id).toBeDefined();
      const box = spriteBox(s);
      const door = doorPoint(id);
      const tip = pinTip(d);
      // O pé do lote fica na área do lugar, e a área cobre o prédio desenhado.
      expect(s.x >= d.rect[0] && s.x <= d.rect[2] && s.y >= d.rect[1] && s.y <= d.rect[3], `${id} pé na área`).toBe(true);
      expect(d.rect[2] - d.rect[0], `${id} área do tamanho do prédio`).toBeGreaterThanOrEqual(s.size[0] * 0.75);
      // Porta e pino: na calçada da frente, abaixo da fachada e dentro da largura do prédio.
      for (const [what, p] of [["porta", door], ["pino", tip]] as const) {
        expect(p.x, `${id} ${what}`).toBeGreaterThan(box.left);
        expect(p.x, `${id} ${what}`).toBeLessThan(box.left + box.width);
        expect(p.y - s.y, `${id} ${what} abaixo do pé`).toBeGreaterThanOrEqual(0);
        expect(p.y - s.y, `${id} ${what} perto do pé`).toBeLessThanOrEqual(25);
      }
    }
  });

  it("os outros lotes são só cenário: não viram lugar nem mudam as regras", () => {
    const scenery = LOTES.filter((s) => !["lote-loja-moveis", "lote-banco", "lote-revenda"].includes(s.id));
    expect(scenery).toHaveLength(8);
    for (const s of scenery) expect(s.placeId, s.id).toBeUndefined();
    expect(town.destinations).toHaveLength(21);
  });

  it("dois lotes nunca ocupam a mesma casinha (pés a mais de meia largura um do outro)", () => {
    for (let i = 0; i < LOTES.length; i++) {
      for (let j = i + 1; j < LOTES.length; j++) {
        const [a, b] = [LOTES[i], LOTES[j]];
        const far = Math.abs(a.x - b.x) > Math.max(a.size[0], b.size[0]) / 2 || Math.abs(a.y - b.y) > Math.max(a.size[1], b.size[1]) / 3;
        expect(far, `${a.id} × ${b.id}`).toBe(true);
      }
    }
  });

  it("a barraquinha só aparece na semana de festa; o resto aparece sempre", () => {
    const festa = LOTES.filter((s) => s.when === "festa").map((s) => s.id);
    expect(festa).toEqual(["lote-barraquinha-festa"]);
    const always = visibleSprites(new Set()).map((s) => s.id);
    expect(always).toHaveLength(10);
    expect(always).not.toContain("lote-barraquinha-festa");
    expect(visibleSprites(new Set(["festa"])).map((s) => s.id)).toContain("lote-barraquinha-festa");
  });
});

/** Agendador parado: o teste não anima nada. */
const idleScheduler: FrameScheduler = { request: () => 0, cancel: () => {}, hidden: () => false };

describe("lotes novos: tela", () => {
  it("a cidade desenha os 10 lotes fixos na camada lotes, pela ordem do pé, no 1×, sem a barraquinha da festa", async () => {
    render(<App search="" seed={1} initialState={fresh(1)} animate={false} />);
    await screen.findByRole("button", { name: /^Mercado, comida, caminhar/ }, { timeout: 10_000 });
    const imgs = [...document.querySelectorAll<HTMLImageElement>("[data-layer='lotes'] img.map-sprite")];
    expect(imgs.map((i) => i.dataset.sprite)).toEqual(LOTES.filter((s) => s.when === undefined).map((s) => s.id));
    for (const img of imgs) {
      const s = LOTES.find((l) => l.id === img.dataset.sprite)!;
      const box = spriteBox(s);
      expect(img.dataset.density).toBe("1");
      expect(img.getAttribute("src")).toContain(s.file.split("/").pop()!);
      expect(img.getAttribute("src")).not.toContain("@2x");
      expect(img.getAttribute("alt")).toBe("");
      expect(img.style.left).toBe(`${box.left}px`);
      expect(img.style.top).toBe(`${box.top}px`);
      expect(img.style.width).toBe(`${box.width}px`);
    }
    // Lotes ficam embaixo dos pins e não recebem toque.
    const layer = document.querySelector<HTMLElement>("[data-layer='lotes']")!;
    expect(layer.style.pointerEvents).toBe("none");
  });

  it("o 2× só entra quando a câmera mostra o lote maior do que o 1× aguenta, depois de decodificado", async () => {
    expect(spriteNeedsDense(100, 1, 1, 430)).toBe(false);
    expect(spriteNeedsDense(100, 2, 3, 430)).toBe(true);
    expect(spriteNeedsDense(100, 2, 3, 0)).toBe(false);

    vi.stubGlobal("devicePixelRatio", 3);
    const decoded: string[] = [];
    vi.stubGlobal(
      "Image",
      class {
        decoding = "";
        src = "";
        decode() {
          decoded.push(this.src);
          return Promise.resolve();
        }
      },
    );
    const runtime: MapRuntime = { loop: new FrameLoop(idleScheduler), quality: "alta", reducedMotion: true };
    const sprites: MapSprite[] = [{ id: "lote-x", layer: "lotes", file: "x", x: 500, y: 500, anchor: [0.5, 0.93], size: [100, 100] }];
    const url = (file: string, level: 1 | 2) => `/${file}${level === 2 ? "@2x" : ""}.webp`;
    const ref = createRef<MapStageHandle>();
    render(<MapStage ref={ref} width={390} height={844} runtime={runtime} layers={{}} sprites={sprites} spriteUrl={url} />);
    const img = () => document.querySelector<HTMLImageElement>("img[data-sprite='lote-x']")!;
    expect(img().getAttribute("src")).toBe("/x.webp");
    // 1× com 430 px: na câmera inicial do telefone (≈0,9 × 3 = 270 px na tela) continua no 1×.
    Object.defineProperty(img(), "naturalWidth", { value: 430 });
    fireEvent.load(img());
    expect(decoded).toEqual([]);
    expect(img().dataset.density).toBe("1");
    // Aproximou até o máximo (2 × 3 = 600 px na tela): baixa o 2×, decodifica e só então troca.
    await act(async () => {
      document.querySelector(".map-stage")!.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true, deltaY: -2000, cancelable: true }));
    });
    expect(ref.current!.view().s).toBe(2);
    expect(decoded).toEqual(["/x@2x.webp"]);
    expect(img().dataset.density).toBe("2");
    expect(img().getAttribute("src")).toBe("/x@2x.webp");
  });

  it("com economia de dados, os lotes ficam no 1× mesmo aproximando", async () => {
    vi.stubGlobal("devicePixelRatio", 3);
    vi.stubGlobal("navigator", { ...navigator, connection: { saveData: true } });
    const decode = vi.fn(() => Promise.resolve());
    vi.stubGlobal("Image", class { decoding = ""; src = ""; decode = decode; });
    const runtime: MapRuntime = { loop: new FrameLoop(idleScheduler), quality: "alta", reducedMotion: true };
    const sprites: MapSprite[] = [{ id: "lote-x", layer: "lotes", file: "x", x: 500, y: 500, anchor: [0.5, 0.93], size: [100, 100] }];
    render(<MapStage width={390} height={844} runtime={runtime} layers={{}} sprites={sprites} spriteUrl={(f, l) => `/${f}${l === 2 ? "@2x" : ""}.webp`} />);
    const img = document.querySelector<HTMLImageElement>("img[data-sprite='lote-x']")!;
    Object.defineProperty(img, "naturalWidth", { value: 430 });
    fireEvent.load(img);
    await act(async () => {
      document.querySelector(".map-stage")!.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true, deltaY: -2000, cancelable: true }));
    });
    expect(decode).not.toHaveBeenCalled();
    expect(img.dataset.density).toBe("1");
  });
});
