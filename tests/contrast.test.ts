import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Contraste mínimo (4,5:1) do texto dos botões cheios: o texto deles é pequeno (13–17 px), então vale o limite de texto normal.
const css = (path: string) => readFileSync(path, "utf8");

function luminance(hex: string) {
  const channels = hex.replace("#", "").match(/../g)!.map((part) => parseInt(part, 16) / 255);
  const [r, g, b] = channels.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

function token(source: string, name: string) {
  const match = source.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
  if (!match) throw new Error(`${name} ausente`);
  return match[1];
}

function rule(source: string, selector: string) {
  const start = source.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`${selector} ausente`);
  return source.slice(start, source.indexOf("}", start));
}

describe("contraste dos botões", () => {
  it("texto branco sobre o azul dos botões de voltar e continuar", () => {
    for (const file of ["src/prototype.css", "views/town/town.css", "views/town/menu.css", "views/menu/mainmenu.css"]) {
      expect(contrast(token(css(file), "--sea"), "#ffffff"), file).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("“Jogar sozinho” e “Encerrar semana”: texto branco sobre o coral", () => {
    const menu = css("views/menu/mainmenu.css");
    expect(rule(menu, ".proto .mm-button.is-primary")).toContain("var(--coral-button)");
    expect(contrast(token(menu, "--coral-button"), "#ffffff")).toBeGreaterThanOrEqual(4.5);

    const endWeek = rule(css("views/town/hud/hud-novo.css"), '.proto[data-view="cidade"] .hud-dock .town-end-week');
    expect(contrast(endWeek.match(/background:\s*(#[0-9a-f]{6})/i)![1], "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });

  it("“Som” ligado no menu inicial usa texto escuro sobre o verde", () => {
    const menu = css("views/menu/mainmenu.css");
    const pressed = rule(menu, '.proto .mm-small[aria-pressed="true"]');
    const ink = pressed.match(/color:\s*(#[0-9a-f]{6})/i)![1];
    expect(contrast(token(css("src/prototype.css"), "--verde"), ink)).toBeGreaterThanOrEqual(4.5);
  });
});
