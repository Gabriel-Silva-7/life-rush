// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import type { ComponentType } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildArtIndex } from "../viewkit/art";
import { createWarmer, imagesSettled, pickArtUrl, preloadable, saveDataOn, warmModules, whenIdle } from "../viewkit/preload";
import type { ImageLike } from "../viewkit/preload";
import { LoadBoundary, lazyScreen } from "../views/load/Load";
import { townArt } from "../views/town/ArtPicture";
import { townFirstFrame } from "../views/town/warm";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const flush = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
});

describe("aquecimento de imagens", () => {
  it("pede cada URL uma vez só e responde true quando a imagem fica pronta", async () => {
    const load = vi.fn(() => Promise.resolve());
    const warmer = createWarmer(load);
    const [a, b] = await Promise.all([warmer.warm("/a.avif"), warmer.warm("/a.avif")]);
    expect([a, b]).toEqual([true, true]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(warmer.size()).toBe(1);
  });

  it("uma arte que falha não derruba quem pediu e pode ser tentada de novo", async () => {
    let fail = true;
    const load = vi.fn(() => (fail ? Promise.reject(new Error("rede")) : Promise.resolve()));
    const warmer = createWarmer(load);
    await expect(warmer.warm("/quebrada.webp")).resolves.toBe(false);
    expect(warmer.size()).toBe(0);
    fail = false;
    await expect(warmer.warm("/quebrada.webp")).resolves.toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("nem um carregador que lança na hora escapa", async () => {
    const warmer = createWarmer(() => {
      throw new Error("sem Image");
    });
    await expect(warmer.warm("/x.webp")).resolves.toBe(false);
  });

  it("imagens já prontas, carregadas ou quebradas liberam a fila", async () => {
    const listeners: Record<string, () => void>[] = [];
    const img = (complete: boolean): ImageLike => {
      const own: Record<string, () => void> = {};
      listeners.push(own);
      return { complete, addEventListener: (type, fn) => void (own[type] = fn) };
    };
    const done = vi.fn();
    void imagesSettled([img(true), img(false), img(false)]).then(done);
    await flush();
    expect(done).not.toHaveBeenCalled();
    listeners[1].load();
    await flush();
    expect(done).not.toHaveBeenCalled();
    listeners[2].error();
    await flush();
    expect(done).toHaveBeenCalledTimes(1);
  });
});

describe("formato e densidade da arte adiantada", () => {
  const files = {
    "./art/a.avif": "/u/a.avif",
    "./art/a.webp": "/u/a.webp",
    "./art/a@2x.webp": "/u/a@2x.webp",
    "./art/b.webp": "/u/b.webp",
  };
  const index = buildArtIndex(files, ["a"], "./art/");

  it("AVIF quando o navegador lê, WebP quando não", () => {
    expect(pickArtUrl(index.get("a")!, 1, true)).toBe("/u/a.avif");
    expect(pickArtUrl(index.get("a")!, 1, false)).toBe("/u/a.webp");
  });

  it("sem AVIF daquele nome, fica o WebP; sem 2× do formato, continua no 1× (como o <picture>)", () => {
    expect(pickArtUrl(index.get("b")!, 1, true)).toBe("/u/b.webp");
    expect(pickArtUrl(index.get("a")!, 2, true)).toBe("/u/a.avif");
    expect(pickArtUrl(index.get("a")!, 2, false)).toBe("/u/a@2x.webp");
  });

  it("economia de dados e 2G não adiantam arte; 3G e 4G sim", () => {
    expect(saveDataOn(undefined)).toBe(false);
    expect(saveDataOn({ saveData: true, effectiveType: "4g" })).toBe(true);
    expect(saveDataOn({ effectiveType: "2g" })).toBe(true);
    expect(saveDataOn({ effectiveType: "3g" })).toBe(false);
  });

  it("ocioso: usa requestIdleCallback quando existe e cancela pelo mesmo caminho", () => {
    const cancelIdle = vi.fn();
    const host = { requestIdleCallback: vi.fn(() => 7), cancelIdleCallback: cancelIdle, setTimeout: vi.fn(() => 1), clearTimeout: vi.fn() };
    const cancel = whenIdle(() => {}, host);
    expect(host.requestIdleCallback).toHaveBeenCalled();
    expect(host.setTimeout).not.toHaveBeenCalled();
    cancel();
    expect(cancelIdle).toHaveBeenCalledWith(7);
  });

  it("sem requestIdleCallback, cai num setTimeout", () => {
    const host = { setTimeout: vi.fn(() => 3), clearTimeout: vi.fn() };
    const cancel = whenIdle(() => {}, host, 150);
    expect(host.setTimeout).toHaveBeenCalledWith(expect.any(Function), 150);
    cancel();
    expect(host.clearTimeout).toHaveBeenCalledWith(3);
  });
});

describe("primeira tela da cidade", () => {
  it("adianta o mapa e cada lote visível, todos com arquivo 1× em AVIF e WebP", () => {
    const keys = townFirstFrame();
    expect(keys[0]).toBe("litoral");
    expect(keys.length).toBeGreaterThan(5);
    for (const key of keys) {
      const set = townArt.get(key);
      expect(set, key).toBeDefined();
      expect(Object.keys(set!.x1).sort(), key).toEqual(["avif", "webp"]);
    }
  });

  it("lotes com 2× liberado têm o 2× nos dois formatos (o AVIF nunca fica preso no 1×)", () => {
    for (const key of townFirstFrame().filter((k) => k.startsWith("lotes/"))) {
      const set = townArt.get(key)!;
      if (set.x2) expect(Object.keys(set.x2).sort(), key).toEqual(["avif", "webp"]);
    }
  });
});

describe("código sob demanda", () => {
  it("carrega uma vez, guarda o resultado e tenta de novo depois de uma falha", async () => {
    let calls = 0;
    const mod = preloadable(() => (++calls === 1 ? Promise.reject(new Error("offline")) : Promise.resolve("ok")));
    await expect(mod.load()).rejects.toThrow("offline");
    expect(mod.current()).toBeUndefined();
    await expect(mod.load()).resolves.toBe("ok");
    await mod.load();
    expect(calls).toBe(2);
    expect(mod.current()).toBe("ok");
  });

  it("aquecer vários módulos nunca rejeita", async () => {
    const ok = preloadable(() => Promise.resolve(1));
    const bad = preloadable(() => Promise.reject(new Error("x")));
    await expect(warmModules([ok, bad])).resolves.toEqual([true, false]);
  });

  it("já carregada, a tela desenha na hora, sem cartão de carregamento", async () => {
    const mod = preloadable(() => Promise.resolve((({ name }: { name: string }) => <p>Olá, {name}</p>) as ComponentType<{ name: string }>));
    await mod.load();
    const Screen = lazyScreen(mod, "Teste");
    render(<LoadBoundary><Screen name="Ana" /></LoadBoundary>);
    expect(screen.getByText("Olá, Ana")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("enquanto o código não chega, mostra o cartão de carregamento e depois a tela", async () => {
    const consoleError = vi.spyOn(console, "error");
    const consoleWarn = vi.spyOn(console, "warn");
    let resolve!: (c: ComponentType<object>) => void;
    const mod = preloadable(() => new Promise<ComponentType<object>>((r) => (resolve = r)));
    const Screen = lazyScreen(mod, "Teste");
    await act(async () => {
      render(<LoadBoundary label="Carregando a partida…"><Screen /></LoadBoundary>);
    });
    expect(screen.getByRole("status").textContent).toBe("Carregando a partida…");
    await act(async () => resolve(() => <p>Partida</p>));
    expect(await screen.findByText("Partida")).toBeTruthy();
    expect(consoleError).not.toHaveBeenCalled();
    expect(consoleWarn).not.toHaveBeenCalled();
  });

  it("se a rede falhar, aparece 'Tentar de novo' no lugar da tela, e a nova tentativa carrega", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let online = false;
    const mod = preloadable(() =>
      online ? Promise.resolve((() => <p>Cidade</p>) as ComponentType<object>) : Promise.reject(new Error("offline")),
    );
    const Screen = lazyScreen(mod, "Teste");
    await act(async () => {
      render(
        <div>
          <p>Fora da tela</p>
          <LoadBoundary><Screen /></LoadBoundary>
        </div>,
      );
    });
    expect((await screen.findByRole("alert")).textContent).toMatch(/Não foi possível carregar/);
    expect(screen.getByText("Fora da tela")).toBeTruthy();
    online = true;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    });
    expect(await screen.findByText("Cidade")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("build", () => {
  it("arte raster não é embutida no JavaScript (só os esboços de ~1 kB vão para o CSS)", () => {
    const config = readFileSync("vite.config.ts", "utf8");
    expect(config).toMatch(/assetsInlineLimit/);
    const esboco = readFileSync("src/assets/menu/litoral-esboco.webp");
    expect(esboco.length).toBeLessThan(2048);
  });
});
