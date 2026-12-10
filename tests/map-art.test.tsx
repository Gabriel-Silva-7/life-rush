// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { statSync } from "node:fs";
import manifest from "../content/art.json";
import { artSources, missingDense } from "../viewkit/art";
import { lightNetwork, townArt } from "../views/town/ArtPicture";

describe("mapa nítido (1× e 2×)", () => {
  it("o litoral tem 1× e 2× em AVIF e WebP, liberados no manifesto", () => {
    expect(manifest.dense).toContain("litoral");
    expect(missingDense(townArt, manifest.dense)).toEqual([]);
    const set = townArt.get("litoral")!;
    expect(Object.keys(set.x1).sort()).toEqual(["avif", "webp"]);
    expect(Object.keys(set.x2 ?? {}).sort()).toEqual(["avif", "webp"]);
    // AVIF primeiro, WebP de reserva, nas duas densidades
    expect(artSources(set, 1).map((s) => s.format)).toEqual(["avif", "webp"]);
    expect(artSources(set, 2).map((s) => s.format)).toEqual(["avif", "webp"]);
  });

  it("cabe no orçamento do celular: 1× AVIF até 400 KB e 1× + 2× AVIF até 1,1 MB", () => {
    const kb = (f: string) => statSync(`src/assets/town/${f}`).size / 1024;
    expect(kb("litoral.avif")).toBeLessThanOrEqual(400);
    expect(kb("litoral.avif") + kb("litoral@2x.avif")).toBeLessThanOrEqual(1.1 * 1024);
  });

  it("os 6 interiores têm 1× e 2× em AVIF e WebP, liberados no manifesto, e cabem no peso da arte", () => {
    const scenes = ["home", "home--cama", "home--geladeira", "home--geladeira-cama", "cobertura", "cobertura--cama-luxuosa"];
    let total = 0;
    for (const scene of scenes) {
      const key = `interior/${scene}`;
      expect(manifest.dense).toContain(key);
      const set = townArt.get(key)!;
      expect(Object.keys(set.x1).sort()).toEqual(["avif", "webp"]);
      expect(Object.keys(set.x2 ?? {}).sort()).toEqual(["avif", "webp"]);
      const kb = (f: string) => statSync(`src/assets/town/${f}`).size / 1024;
      // 1× AVIF até ~270 KB e 2× AVIF até ~535 KB (nota da arte), com folga de arredondamento
      expect(kb(`${key}.avif`)).toBeLessThanOrEqual(280);
      expect(kb(`${key}@2x.avif`)).toBeLessThanOrEqual(540);
      total += kb(`${key}.avif`) + kb(`${key}@2x.avif`);
    }
    expect(total).toBeLessThanOrEqual(2.9 * 1024);
  });

  it("com economia de dados ou conexão lenta, fica no 1×", () => {
    expect(lightNetwork(undefined)).toBe(false);
    expect(lightNetwork({ effectiveType: "4g" })).toBe(false);
    expect(lightNetwork({ saveData: true, effectiveType: "4g" })).toBe(true);
    for (const t of ["slow-2g", "2g", "3g"]) expect(lightNetwork({ effectiveType: t })).toBe(true);
  });
});
