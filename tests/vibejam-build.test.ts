import { describe, expect, it } from "vitest";
import { transformVibeJamHtml } from "../vite.vibejam";

const html = "<!doctype html><html><head></head><body></body></html>";

describe("SDK da VibeJam no HTML", () => {
  it.each([undefined, "", " \t\n "])("mantém o HTML quando o ID é %j", (id) => {
    expect(transformVibeJamHtml(html, id)).toBe(html);
  });

  it("injeta uma tag de script com defer e com o ID no atributo data-game", () => {
    expect(transformVibeJamHtml(html, "Jogo_1-2")).toEqual({
      html,
      tags: [{
        tag: "script",
        attrs: { src: "https://vibejam.dev/sdk/v1/vibejam.js", "data-game": "Jogo_1-2", defer: true },
        injectTo: "head",
      }],
    });
  });

  it.each(['abc" defer="', "a&b", "é", "abc ", "abc\n"])("rejeita o ID %j", (id) => {
    expect(() => transformVibeJamHtml(html, id)).toThrow(/VITE_VIBEJAM_GAME_ID inválido.*\[A-Za-z0-9_-\]/);
  });
});
