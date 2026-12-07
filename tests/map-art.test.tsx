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

  it("com economia de dados ou conexão lenta, fica no 1×", () => {
    expect(lightNetwork(undefined)).toBe(false);
    expect(lightNetwork({ effectiveType: "4g" })).toBe(false);
    expect(lightNetwork({ saveData: true, effectiveType: "4g" })).toBe(true);
    for (const t of ["slow-2g", "2g", "3g"]) expect(lightNetwork({ effectiveType: t })).toBe(true);
  });
});
