// @vitest-environment jsdom

// Decisão de produto (09/12): o tempo fica escondido do jogador. As regras contam horas, mas nenhuma carta, prévia, botão,
// barra ou mensagem mostra um número de horas; a ação que não cabe segue tocável e responde "Não dá mais tempo esta semana".
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import balance from "../content/balance.json";
import { findOffer, viewFor } from "../rules";
import type { GameState } from "../rules";
import { App } from "../src/App";
import { previewOf } from "../viewkit/actionPreview";
import { TIME_UP, TIME_UP_END, somethingFits } from "../viewkit/time";
import { ActionPreview } from "../views/town/ActionPreview";
import { PlaceMenu } from "../views/town/PlaceMenu";
import { WeekClock } from "../views/town/WeekClock";
import { at, fresh } from "./helpers";
import { weekLeft } from "./ui";

afterEach(cleanup);
vi.setConfig({ testTimeout: 30_000 });

/** Um número de horas escrito: “4 h”, “−2 h”, “3 horas”, “1 hora”, “x/30”. */
const HOURS = /\d+\s?h\b|\d+\s?horas?\b|\d+\s?\/\s?30\b/i;

/** Todo texto que o jogador lê ou ouve dentro de `root`: o texto visível e os rótulos acessíveis. */
function spoken(root: Element): string {
  const labels = [...root.querySelectorAll("[aria-label]")].map((el) => el.getAttribute("aria-label") ?? "");
  return [root.textContent ?? "", ...labels].join(" | ");
}

describe("sem horas nas cartas, na prévia e na barra", () => {
  it("as cartas do menu e os botões não mostram horas (em lugares de ação, compra, banco e Banca)", () => {
    for (const placeId of ["universidade", "academia", "parque", "mercado", "shopping", "terminal", "banco", "agencia", "home", "fastfood", "revenda"]) {
      render(<PlaceMenu state={viewFor(at(fresh(1), placeId), 0)} events={[]} dispatch={vi.fn()} onClose={vi.fn()} />);
      expect(spoken(screen.getByRole("dialog")), placeId).not.toMatch(HOURS);
      cleanup();
    }
  });

  it("a prévia de uma ação, vinda de outro lugar e sem tempo, não mostra horas nem o requisito de tempo", () => {
    const offer = findOffer("universidade", "study")!;
    const state = viewFor(at(fresh(1), "home", {}, 1), 0);
    render(<ActionPreview preview={previewOf(state, offer)} offer={offer} state={state} label={offer.label} />);
    const card = screen.getByRole("region", { name: `Prévia: ${offer.label}` });
    expect(spoken(card)).not.toMatch(HOURS);
    expect(card.querySelector('[data-req="hours"]')).toBeNull();
    expect(card.textContent).toContain("longo");
  });

  it("a barra da semana não tem número; muda de cor nos últimos 20%", () => {
    render(<WeekClock left={balance.hoursPerWeek} />);
    const full = document.querySelector(".week-clock")!;
    expect(spoken(full)).not.toMatch(/\d/);
    expect(full.getAttribute("data-low")).toBeNull();
    cleanup();
    render(<WeekClock left={Math.floor(balance.hoursPerWeek * 0.2)} />);
    const low = document.querySelector(".week-clock")!;
    expect(low.getAttribute("data-low")).toBe("true");
    expect(within(low as HTMLElement).getByRole("img").getAttribute("aria-label")).toBe("A semana está acabando.");
  });

  it("esgotamento e internação deixam a semana menor: o começo da barra vem bloqueado, sem número", () => {
    render(<WeekClock left={balance.hours.burnoutNext} player={{ hospitalNext: false, burnoutNext: true }} />);
    const bar = document.querySelector(".week-clock")!;
    expect(bar.getAttribute("data-short")).toBe("true");
    const blocked = bar.querySelector('[data-slice="blocked"]');
    expect(blocked).not.toBeNull();
    expect(Number(blocked!.getAttribute("data-hours"))).toBe(balance.hoursPerWeek - balance.hours.burnoutNext);
    expect(spoken(bar)).not.toMatch(/\d/);
    expect(spoken(bar)).toContain("Semana mais curta: esgotamento.");
  });

  it("no mapa, a doca da semana e a lista de destinos não mostram horas", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} initialState={fresh(1)} animate={false} />);
    const dock = document.querySelector(".town-end-dock")!;
    expect(spoken(dock)).not.toMatch(HOURS);
    await user.click(screen.getByRole("button", { name: "Destinos" }));
    expect(spoken(screen.getByRole("dialog", { name: "Destinos" }))).not.toMatch(HOURS);
  });
});

describe("quando a ação não cabe", () => {
  const study = (state: GameState) => render(<App search="" seed={1} initialState={state} animate={false} />);

  it("a ação segue à vista e tocável; ao tocar, diz “Não dá mais tempo esta semana” e nada é gasto", async () => {
    const user = userEvent.setup();
    study(at(fresh(1), "universidade", {}, 2));
    await user.click(screen.getByRole("button", { name: /^Menu de / }));
    const menu = screen.getByRole("dialog");
    const button = within(menu).getByRole("button", { name: /^Estudar, \$10$/ });
    // antes do toque: nada denuncia o limite (nem inativo, nem motivo escrito)
    expect(button.getAttribute("aria-disabled")).toBeNull();
    expect(button.closest("li")!.querySelector(".pm-reason")).toBeNull();
    const cash = () => menu.querySelector('[data-wallet="cash"] dd .sr-only')?.textContent;
    const before = cash();
    expect(before).toBe("$120");
    await user.click(button);
    expect(within(menu).getByRole("status").textContent).toContain(TIME_UP);
    expect(weekLeft()).toBe("2 h");
    expect(cash()).toBe(before);
  });

  it("sem nenhuma ação que caiba, a recusa oferece encerrar a semana", async () => {
    const user = userEvent.setup();
    const empty = at(fresh(1), "universidade", {}, 0);
    expect(somethingFits(viewFor(empty, 0))).toBe(false);
    study(empty);
    await user.click(screen.getByRole("button", { name: /^Menu de / }));
    const menu = screen.getByRole("dialog");
    await user.click(within(menu).getByRole("button", { name: /^Estudar, \$10$/ }));
    expect(within(menu).getByRole("status").textContent).toBe(`${TIME_UP} ${TIME_UP_END}`);
    expect(within(menu).getByRole("button", { name: "Encerrar semana" })).toBeTruthy();
  });

  it("no mapa, o destino que não cabe segue tocável e o clique responde sem andar", async () => {
    const user = userEvent.setup();
    study(at(fresh(1), "home", { cash: 0 }, 1));
    const uni = await screen.findByRole("button", { name: /^Universidade, (?:[^,]+, )?caminhar/ }, { timeout: 10_000 });
    expect(uni.getAttribute("aria-disabled")).toBeNull();
    await user.click(uni);
    expect(document.querySelector(".town")?.getAttribute("data-place")).toBe("home");
    expect(weekLeft()).toBe("1 h");
    expect(document.body.textContent).toContain(TIME_UP);
  });
});
