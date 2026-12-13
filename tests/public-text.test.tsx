// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { eventDefs } from "../rules";
import { maintenanceLines } from "../viewkit/flow";
import balance from "../content/balance.json";
import catalog from "../content/catalog.json";
import city from "../content/city.json";
import events from "../content/events.json";
import jobs from "../content/jobs.json";
import map from "../content/map.json";
import town from "../content/town.json";
import venues from "../content/venues.json";
import { devText } from "./dev-text";
import { chooseFirstEvent, findEventDialog, endWeek } from "./ui";
import { fresh, patch } from "./helpers";

// Textos de desenvolvimento não chegam ao jogador: nem nos dados de apresentação, nem nas telas que os mostram.

vi.mock("../views/c/CView", () => ({ default: () => <div data-testid="c-stub" /> }));
vi.setConfig({ testTimeout: 20_000 });

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

/** Chaves de dado que nunca são desenhadas na tela: comentários de arquivo e rótulos de origem (`"source": "provisional"`). */
const internalKeys = new Set(["note", "placesNote", "moneyPerPointNote", "source"]);

function visibleStrings(value: unknown, path = ""): { path: string; text: string }[] {
  if (typeof value === "string") return [{ path, text: value }];
  if (Array.isArray(value)) return value.flatMap((item, index) => visibleStrings(item, `${path}[${index}]`));
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, item]) => (internalKeys.has(key) ? [] : visibleStrings(item, `${path}.${key}`)));
  }
  return [];
}

describe("textos de apresentação em content/", () => {
  const files = { venues, events, catalog, jobs, city, town, map, balance };
  for (const [name, data] of Object.entries(files)) {
    it(`${name}.json não traz texto de desenvolvimento em campos visíveis`, () => {
      const hits = visibleStrings(data).filter((entry) => devText.test(entry.text));
      expect(hits).toEqual([]);
    });
  }

  it("nenhum destino guarda o campo `future`", () => {
    for (const [id, venue] of Object.entries(venues.places)) expect(venue, id).not.toHaveProperty("future");
  });

  it("o rótulo de origem do dado (`source`) fica nos dados e não é lido pela interface", () => {
    expect(events.events.every((event) => event.source === "provisional")).toBe(true);
  });
});

describe("eventos da semana", () => {
  it("nenhum evento mostra texto provisório nem rodapé de rascunho", async () => {
    for (const def of eventDefs) {
      render(<App search="?view=null" seed={1} animate={false} initialState={patch(fresh(1), { pendingEvent: def.id })} />);
      const panel = screen.getByRole("region", { name: "Evento da semana" });
      expect(panel.textContent, def.id).not.toMatch(devText);
      expect(within(panel).getAllByRole("button").length, def.id).toBeGreaterThan(0);
      cleanup();
    }
  }, 60_000);

  it("o diálogo do evento na cidade só tem título, texto e escolhas", async () => {
    render(<App search="" seed={1} animate={false} initialState={patch(fresh(1), { pendingEvent: "gripe" })} />);
    const dialog = await findEventDialog();
    expect(dialog.textContent).not.toMatch(devText);
    expect(dialog.querySelector(".fl-small")).toBeNull();
  });
});

describe("roupa fora da interface", () => {
  it("o resumo da semana não lista a roupa", () => {
    const report = { restStress: 0, mealsMissing: 0, hungerHealth: 0, hungerStress: 0, leisureHappiness: 0, stressHealth: 0, stressHappiness: 0, burnout: false, clothesWear: -4, wearHealth: -5, wearHappiness: -8, cityStress: 2, rentPaid: 0, rentLate: false, rentFine: 0, rentToDebt: 0, evictionNotice: false, evicted: false, homelessNow: false, homelessHealth: 0, interestFrozen: false, interest: 0, passWeeksLeft: 0, passExpired: false, sleepExpired: false, hospital: false, hospitalCost: 0, nextHours: 60 };
    const text = maintenanceLines(report).join("\n");
    expect(text).not.toMatch(/roupa/i);
    expect(text).toContain("Desgaste: Saúde −5, Felicidade −8.");
  });

  it("depois de encerrar a semana, o resumo, o placar e o HUD não falam de roupa", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} animate={false} initialState={fresh(1)} />);
    await screen.findByRole("button", { name: "Encerrar semana" });
    await endWeek(user);
    const summary = await screen.findByRole("dialog", { name: /Resumo da semana 1/ });
    expect(summary.textContent).toMatch(/Desgaste/);
    expect(summary.textContent).not.toMatch(/roupa/i);
    await user.click(within(summary).getByRole("button", { name: "Continuar" }));
    await chooseFirstEvent(user);
    await user.click(screen.getByRole("button", { name: "Placar" }));
    const board = await screen.findByRole("dialog", { name: "Placar" });
    expect(board.textContent).not.toMatch(/roupa/i);
    expect(document.body.textContent).not.toMatch(/roupa/i);
  });
});

describe("opções da demonstração só com ?debug", () => {
  const optionsButton = () => screen.queryByRole("button", { name: "Opções da demonstração" });
  const noOptionsInDom = () => {
    expect(optionsButton()).toBeNull();
    expect(document.getElementById("proto-options")).toBeNull();
    for (const label of ["Roupa A", "Roupa B", "A · Aquarela", "C · Diorama"]) expect(screen.queryByRole("button", { name: label }), label).toBeNull();
  };

  it("cidade sem ?debug: nem o botão nem o painel existem", async () => {
    render(<App search="" seed={1} animate={false} initialState={fresh(1)} />);
    await screen.findByRole("button", { name: "Encerrar semana" });
    noOptionsInDom();
  });

  it("cidade com ?debug: botão e painel (vista e roupa) existem", async () => {
    render(<App search="?debug" seed={1} animate={false} initialState={fresh(1)} />);
    expect(await screen.findByRole("button", { name: "Opções da demonstração" })).toBeTruthy();
    expect(document.getElementById("proto-options")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Roupa B" })).toBeTruthy();
  });

  it("?view=a continua funcionando sem ?debug, com o botão de encerrar a semana fora do painel", async () => {
    const user = userEvent.setup();
    render(<App search="?view=a" seed={1} animate={false} initialState={fresh(1)} />);
    await screen.findByRole("button", { name: /^Casa, (?:[^,]+, )?(caminhar|local atual)/ }, { timeout: 10_000 });
    expect(document.querySelector('[data-view="a"]')).toBeTruthy();
    noOptionsInDom();
    await endWeek(user);
    expect(await screen.findByText(/Resumo da semana 1/)).toBeTruthy();
  });

  it("?view=c continua funcionando sem ?debug", async () => {
    render(<App search="?view=c" seed={1} animate={false} initialState={fresh(1)} />);
    expect(await screen.findByTestId("c-stub")).toBeTruthy();
    noOptionsInDom();
  });

  it("?view=a&debug mostra o painel e trocar de vista mantém ?debug e ?seed", async () => {
    const user = userEvent.setup();
    render(<App search="?view=a&debug&seed=7" seed={7} animate={false} initialState={fresh(1)} />);
    await user.click(await screen.findByRole("button", { name: "C · Diorama" }));
    expect(await screen.findByTestId("c-stub")).toBeTruthy();
    const params = new URLSearchParams(window.location.search);
    expect(params.get("view")).toBe("c");
    expect(params.has("debug")).toBe(true);
    expect(params.get("seed")).toBe("7");
  });

  it("a vista Null não tem o painel", () => {
    render(<App search="?view=null" seed={1} animate={false} initialState={fresh(1)} />);
    noOptionsInDom();
  });
});
