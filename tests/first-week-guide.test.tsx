// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { App } from "../src/App";
import { objectiveDefs, viewFor } from "../rules";
import { ScorePanel } from "../views/flow/Score";
import { HudDock } from "../views/town/hud/HudDock";
import { MemoryStorage } from "./audio-doubles";
import { fresh, patch } from "./helpers";

beforeEach(() => vi.stubGlobal("localStorage", new MemoryStorage()));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("guia da primeira semana", () => {
  const guide = () => screen.getByRole("complementary", { name: "Guia da primeira semana" });
  const button = () => within(guide()).getByRole("button", { name: "Entendi a dica" });
  const status = () => within(guide()).getByRole("status");

  it("anuncia cada dica, mantém o foco durante a leitura e o devolve ao jogo no fim", async () => {
    const user = userEvent.setup();
    const game = render(<App seed={1} initialState={fresh(1)} search="" animate={false} />);
    const entry = screen.getByRole("button", { name: "Destinos" });
    expect(document.activeElement).toBe(entry);
    expect(status().getAttribute("aria-atomic")).toBe("true");
    const steps = [/lugar do mapa/, /tempo da semana/, /3 refeições/, /use Encerrar/];
    for (const [index, tip] of steps.entries()) {
      expect(document.getElementById(button().getAttribute("aria-describedby")!)).toBe(status());
      expect(status().textContent).toMatch(tip);
      if (index === 0) {
        for (let tab = 0; tab < 20 && document.activeElement !== button(); tab++) await user.tab();
      }
      expect(document.activeElement).toBe(button());
      await user.keyboard("{Enter}");
    }
    expect(screen.queryByRole("complementary", { name: "Guia da primeira semana" })).toBeNull();
    expect(document.activeElement).toBe(entry);
    game.unmount();
    render(<App seed={2} initialState={fresh(2)} search="" animate={false} />);
    expect(screen.queryByRole("complementary", { name: "Guia da primeira semana" })).toBeNull();
  });

  it("retoma na dica seguinte em outra partida do mesmo navegador", async () => {
    const user = userEvent.setup();
    const first = render(<App seed={1} initialState={fresh(1)} search="" animate={false} />);
    await user.click(button());
    first.unmount();
    render(<App seed={2} initialState={fresh(2)} search="" animate={false} />);
    expect(status().textContent).toMatch(/tempo da semana/);
  });

  it("não abre na semana 2", () => {
    render(<App seed={1} initialState={{ ...fresh(1), week: 2 }} search="" animate={false} />);
    expect(screen.queryByRole("complementary", { name: "Guia da primeira semana" })).toBeNull();
  });

  it("apresenta as dicas sem animação mesmo com movimento reduzido", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)", addEventListener() {}, removeEventListener() {},
    }));
    render(<App seed={1} initialState={fresh(1)} search="" animate={false} />);
    expect(status().textContent).toMatch(/lugar do mapa/);
    expect(readFileSync("views/town/first-week-guide.css", "utf8")).not.toMatch(/\b(?:animation|transition)\s*:/);
  });
});

describe("objetivo secreto na doca", () => {
  it("mostra a meta revelada da semana 4 em diante e atualiza o progresso", () => {
    const seed = fresh(1);
    const value = (week: number, education: number) => viewFor({ ...patch(seed, {
      objective: { id: "sage", revealed: week >= 4, done: false },
      education,
    }, 0), week }, 0);
    const draw = (week: number, education: number) => <HudDock state={value(week, education)} preview={null} endWeek={<button>Encerrar</button>} />;
    const ui = render(draw(3, 10));
    expect(screen.queryByRole("progressbar")).toBeNull();
    ui.rerender(draw(4, 10));
    const progress = screen.getByRole<HTMLProgressElement>("progressbar", { name: /Progresso do objetivo secreto/ });
    expect(progress.value).toBe(10);
    expect(progress.max).toBe(objectiveDefs.sage.threshold);
    ui.rerender(draw(5, 95));
    expect(progress.value).toBe(objectiveDefs.sage.threshold);
    expect(progress.getAttribute("aria-valuetext")).toBe(`95 de ${objectiveDefs.sage.threshold}`);
  });
});

it("o texto de pontuação no placar explica só o objetivo secreto na categoria Missões", async () => {
  const user = userEvent.setup();
  render(<ScorePanel view={viewFor(fresh(1), 0)} />);
  await user.click(screen.getByRole("button", { name: "Como se ganha" }));
  const methods = screen.getByRole("region", { name: "Como se ganha" });
  expect(within(methods).getByText("20 pontos por cumprir seu objetivo secreto.")).toBeTruthy();
  expect(methods.textContent).not.toMatch(/miss(?:ão|ões) globa/i);
});
