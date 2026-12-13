import type { HtmlTagDescriptor } from "vite";

export function transformVibeJamHtml(html: string, gameId?: string): string | { html: string; tags: HtmlTagDescriptor[] } {
  if (!gameId?.trim()) return html;
  if (/[^A-Za-z0-9_-]/.test(gameId)) {
    throw new Error("VITE_VIBEJAM_GAME_ID inválido: use apenas letras ASCII, números, hífen e sublinhado ([A-Za-z0-9_-]).");
  }

  return {
    html,
    tags: [{
      tag: "script",
      attrs: { src: "https://vibejam.dev/sdk/v1/vibejam.js", "data-game": gameId, defer: true },
      injectTo: "head",
    }],
  };
}
