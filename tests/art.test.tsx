// @vitest-environment jsdom

import { act, cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import manifest from "../content/art.json";
import { artFallback, artSources, buildArtIndex, denseUrlFor, missingDense, needsDense } from "../viewkit/art";
import type { ArtSet } from "../viewkit/art";
import { ArtImage, townArt } from "../views/town/ArtPicture";

const ROOT = "./art/";
const files = {
  "./art/litoral.webp": "/u/litoral.webp",
  "./art/litoral@2x.webp": "/u/litoral@2x.webp",
  "./art/litoral@2x.avif": "/u/litoral@2x.avif",
  "./art/litoral.avif": "/u/litoral.avif",
  "./art/interior/home.webp": "/u/home.webp",
  "./art/interior/so-2x@2x.webp": "/u/so-2x@2x.webp",
  "./art/notas.txt": "/u/notas.txt",
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("índice da arte 1×/2×", () => {
  it("sem nome liberado no manifesto, fica só o 1× mesmo que exista arquivo 2×", () => {
    const index = buildArtIndex(files, [], ROOT);
    expect(index.get("litoral")?.x2).toBeNull();
    expect(artSources(index.get("litoral")!, 2).map((s) => s.url)).toEqual(["/u/litoral.avif", "/u/litoral.webp"]);
  });

  it("com o nome no manifesto e o arquivo presente, o 2× entra nos dois formatos", () => {
    const set = buildArtIndex(files, ["litoral"], ROOT).get("litoral")!;
    expect(set.x2).toEqual({ webp: "/u/litoral@2x.webp", avif: "/u/litoral@2x.avif" });
    expect(artSources(set, 2).map((s) => [s.type, s.url])).toEqual([
      ["image/avif", "/u/litoral@2x.avif"],
      ["image/webp", "/u/litoral@2x.webp"],
    ]);
    expect(artFallback(set, 1)).toBe("/u/litoral.webp");
    expect(artFallback(set, 2)).toBe("/u/litoral@2x.webp");
  });

  it("nome liberado sem arquivo 2× não gera URL nenhuma para arquivo ausente", () => {
    const index = buildArtIndex(files, ["interior/home", "nao-existe"], ROOT);
    expect(index.get("interior/home")?.x2).toBeNull();
    expect(missingDense(index, ["interior/home", "nao-existe", "litoral"])).toEqual(["interior/home", "nao-existe", "litoral"]);
    const urls = [...index.values()].flatMap((set) => [...artSources(set, 1), ...artSources(set, 2)].map((s) => s.url));
    for (const url of urls) expect(Object.values(files)).toContain(url);
  });

  it("um 2× sem o 1× correspondente não vira arte, e outros arquivos são ignorados", () => {
    const index = buildArtIndex(files, ["interior/so-2x"], ROOT);
    expect(index.has("interior/so-2x")).toBe(false);
    expect([...index.keys()].sort()).toEqual(["interior/home", "litoral"]);
  });

  it("só pede o 2× quando a tela precisa de mais pixels do que o 1× tem", () => {
    const set = buildArtIndex(files, ["litoral"], ROOT).get("litoral")!;
    expect(needsDense(set, 1421, 1, 1672)).toBe(false);
    expect(needsDense(set, 1421, 2, 1672)).toBe(true);
    expect(needsDense(set, 1672, 1.04, 1672)).toBe(false);
    expect(needsDense({ ...set, x2: null }, 1421, 3, 1672)).toBe(false);
  });

  it("pré-carrega o 2× do mesmo formato que o navegador escolheu", () => {
    const set = buildArtIndex(files, ["litoral"], ROOT).get("litoral")!;
    expect(denseUrlFor(set, "http://x/u/litoral.avif")).toBe("/u/litoral@2x.avif");
    expect(denseUrlFor(set, "http://x/u/litoral.webp")).toBe("/u/litoral@2x.webp");
    expect(denseUrlFor(set, "")).toBe("/u/litoral@2x.avif");
    const onlyWebp2x: ArtSet = { ...set, x2: { webp: "/u/litoral@2x.webp" } };
    expect(denseUrlFor(onlyWebp2x, "http://x/u/litoral.avif")).toBeNull();
  });

  it("a arte real tem a cidade e os interiores, e todo nome liberado no manifesto tem o arquivo 2×", () => {
    expect(townArt.get("litoral")?.x1.webp).toBeTruthy();
    for (const key of ["home", "home--geladeira", "home--cama", "home--geladeira-cama", "cobertura", "cobertura--cama-luxuosa", "parque", "universidade", "agencia"]) {
      expect(townArt.get(`interior/${key}`)?.x1.webp, key).toBeTruthy();
    }
    expect(missingDense(townArt, manifest.dense)).toEqual([]);
  });
});

/** Imagem já carregada no 1×, com largura natural e largura na tela controladas. */
function stubLoaded(img: HTMLImageElement, shown: number, natural: number) {
  Object.defineProperty(img, "complete", { configurable: true, get: () => true });
  Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => natural });
  Object.defineProperty(img, "currentSrc", { configurable: true, get: () => img.src });
  img.getBoundingClientRect = () => ({ width: shown, height: shown / 2 }) as DOMRect;
}

describe("componente de imagem da arte", () => {
  const set1x: ArtSet = { key: "litoral", x1: { webp: "/u/litoral.webp" }, x2: null };
  const set2x: ArtSet = { key: "litoral", x1: { webp: "/u/litoral.webp" }, x2: { webp: "/u/litoral@2x.webp" } };

  function trackImages() {
    const created: string[] = [];
    class FakeImage {
      decoding = "auto";
      private url = "";
      set src(value: string) {
        this.url = value;
        created.push(value);
      }
      get src() {
        return this.url;
      }
      decode() {
        return Promise.resolve();
      }
    }
    vi.stubGlobal("Image", FakeImage);
    return created;
  }

  it("sem 2× usa o 1× e não baixa nada além dele", async () => {
    vi.useFakeTimers();
    const created = trackImages();
    vi.stubGlobal("devicePixelRatio", 3);
    const { container } = render(<ArtImage art={set1x} alt="" />);
    const img = container.querySelector("img")!;
    stubLoaded(img, 1500, 1672);
    await act(async () => {
      img.dispatchEvent(new Event("load"));
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(img.getAttribute("src")).toBe("/u/litoral.webp");
    expect(container.querySelectorAll("source")).toHaveLength(0);
    expect(created).toEqual([]);
    expect(container.querySelector("picture")?.dataset.density).toBe("1");
  });

  it("com 2× no manifesto começa no 1× e troca para o 2× depois de pré-carregá-lo", async () => {
    vi.useFakeTimers();
    const created = trackImages();
    vi.stubGlobal("devicePixelRatio", 2);
    const { container } = render(<ArtImage art={set2x} alt="" />);
    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("/u/litoral.webp");
    stubLoaded(img, 1421, 1672);
    await act(async () => {
      img.dispatchEvent(new Event("load"));
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(created).toEqual(["/u/litoral@2x.webp"]);
    expect(img.getAttribute("src")).toBe("/u/litoral@2x.webp");
    expect(container.querySelector("picture")?.dataset.density).toBe("2");
  });

  it("numa tela de 1× não baixa o 2× mesmo que ele exista", async () => {
    vi.useFakeTimers();
    const created = trackImages();
    vi.stubGlobal("devicePixelRatio", 1);
    const { container } = render(<ArtImage art={set2x} alt="" />);
    const img = container.querySelector("img")!;
    stubLoaded(img, 1421, 1672);
    await act(async () => {
      img.dispatchEvent(new Event("load"));
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(created).toEqual([]);
    expect(img.getAttribute("src")).toBe("/u/litoral.webp");
  });
});

describe("relevo dos botões", () => {
  const css = readFileSync("views/town/relief.css", "utf8");
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  const block = reduced.slice(0, reduced.indexOf("\n}\n") + 2);

  it("afunda 2 px ao tocar quando há movimento", () => {
    expect(css).toMatch(/--relief-press:\s*2px/);
    expect(css).toMatch(/:active[\s\S]*?transform:\s*translateY\(var\(--relief-press\)\)/);
  });

  it("com movimento reduzido o toque só troca a cor: sem transição e sem deslocamento", () => {
    expect(block).toContain("transition: none");
    expect(block).toMatch(/:active[\s\S]*transform:\s*none/);
    expect(block).toMatch(/:active[\s\S]*filter:\s*brightness/);
    expect(block).not.toMatch(/translate/);
    expect(block).not.toMatch(/animation:\s*(?!none)/);
  });

  it("a moldura do mapa não inclina nem desloca o mapa", () => {
    expect(css).not.toMatch(/perspective|rotateX|rotate3d/);
    const frame = css.slice(css.indexOf(".town::after"));
    expect(frame).toContain("pointer-events: none");
    expect(frame).not.toMatch(/transform/);
  });
});
