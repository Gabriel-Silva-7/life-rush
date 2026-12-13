// @vitest-environment jsdom

import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import manifest from "../content/art.json";
import venues from "../content/venues.json";
import { viewFor } from "../rules";
import { visibleOffers } from "../viewkit/venues";
import { townArt } from "../views/town/ArtPicture";
import { PlaceMenu } from "../views/town/PlaceMenu";
import { at, fresh } from "./helpers";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const PLACES = [
  { id: "parque", name: "Praça" },
  { id: "universidade", name: "Universidade" },
  { id: "agencia", name: "Agência de empregos" },
] as const;

const altOf = (id: string) => (venues.places as Record<string, { artAlt?: string }>)[id].artAlt!;

/** Arquivos baixados pelo pré-carregamento do 2× (o 1× entra pela própria tag img). */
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

/** Imagem já carregada no 1×, com a largura na tela dada (px CSS). */
function stubLoaded(img: HTMLImageElement, shown: number) {
  Object.defineProperty(img, "complete", { configurable: true, get: () => true });
  Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => 832 });
  Object.defineProperty(img, "currentSrc", { configurable: true, get: () => img.src });
  img.getBoundingClientRect = () => ({ width: shown, height: (shown * 468) / 832 }) as DOMRect;
}

async function openMenu(placeId: string, dpr: number, shown: number) {
  vi.useFakeTimers();
  const created = trackImages();
  vi.stubGlobal("devicePixelRatio", dpr);
  render(<PlaceMenu state={viewFor(at(fresh(1), placeId), 0)} events={[]} dispatch={vi.fn()} onClose={vi.fn()} />);
  const dialog = screen.getByRole("dialog");
  const img = dialog.querySelector<HTMLImageElement>(".pm-art > .art-picture img")!;
  const first = { src: img.getAttribute("src"), sources: [...dialog.querySelectorAll(".pm-art > .art-picture source")].map((s) => s.getAttribute("srcset")) };
  stubLoaded(img, shown);
  await act(async () => {
    img.dispatchEvent(new Event("load"));
    await vi.advanceTimersByTimeAsync(2000);
  });
  // O busto do personagem pré-carrega os próprios humores; a contagem aqui é só do interior.
  const interior = created.filter((url) => url.includes("/interior/"));
  const busts = created.filter((url) => url.includes("/retratos/"));
  expect(created.length, created.join()).toBe(interior.length + busts.length);
  expect(busts).toHaveLength(4);
  return { dialog, img, created: interior, busts, first };
}

describe("interiores da Praça, da Universidade e da Agência", () => {
  it("os três têm 1× e 2× nos dois formatos, liberados no manifesto", () => {
    for (const { id } of PLACES) {
      const set = townArt.get(`interior/${id}`);
      expect(manifest.dense, id).toContain(`interior/${id}`);
      expect(set?.x1.avif && set.x1.webp, id).toBeTruthy();
      expect(set?.x2?.avif && set.x2.webp, id).toBeTruthy();
    }
  });

  for (const { id, name } of PLACES) {
    it(`${name}: carrega o interior no 1×, com o texto alternativo, e não baixa o 2× numa tela de 1×`, async () => {
      const { dialog, img, created, busts, first } = await openMenu(id, 1, 530);
      expect(dialog.querySelector(".pm-art")?.classList.contains("has-art")).toBe(true);
      expect(dialog.querySelector(".pm-art-fallback")).toBeNull();
      expect(dialog.querySelector(".art-picture")?.getAttribute("data-art")).toBe(`interior/${id}`);
      // A primeira carga é o 1× nos dois formatos.
      expect(first.src).toBe(townArt.get(`interior/${id}`)!.x1.webp);
      expect(first.sources).toEqual([townArt.get(`interior/${id}`)!.x1.avif]);
      expect(within(dialog).getByRole("img", { name: altOf(id) })).toBe(img);
      expect(altOf(id).length).toBeGreaterThan(20);
      expect(created).toEqual([]);
      expect(busts.some((url) => url.includes("@2x")), busts.join()).toBe(false);
      expect(img.getAttribute("src")).toBe(first.src);
      expect(dialog.querySelector(".art-picture")?.getAttribute("data-density")).toBe("1");
    });

    it(`${name}: no celular de alta densidade troca para o 2× só depois do 1× carregado`, async () => {
      const { dialog, img, created, busts, first } = await openMenu(id, 3, 352);
      const set = townArt.get(`interior/${id}`)!;
      expect(first.src).toBe(set.x1.webp);
      expect(created).toEqual([set.x2!.webp]);
      expect(busts.every((url) => url.includes("@2x")), busts.join()).toBe(true);
      expect(img.getAttribute("src")).toBe(set.x2!.webp);
      expect(dialog.querySelector(".art-picture")?.getAttribute("data-density")).toBe("2");
    });
  }

  it("o mural da Agência é cenário: a lista mostra as vagas reais do catálogo", async () => {
    const state = viewFor(at(fresh(1), "agencia"), 0);
    const jobs = visibleOffers(state, "agencia").filter((offer) => offer.kind === "apply" && offer.job);
    expect(jobs.length).toBeGreaterThan(0);
    const { dialog } = await openMenu("agencia", 1, 530);
    const rows = [...dialog.querySelectorAll<HTMLElement>('.pm-offer[data-action="apply_job"]')].map((row) => row.dataset.job);
    expect(rows.sort()).toEqual(jobs.map((offer) => offer.job).sort());
  });
});
