// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { viewFor } from "../rules";
import type { Equipment, GameView, Housing, PlayerState } from "../rules";
import { at, fresh, housing } from "./helpers";
import { PlaceMenu } from "../views/town/PlaceMenu";

afterEach(cleanup);

function game(
  placeId: string,
  eq: Partial<Equipment> = {},
  tier: Housing["tier"] = "couch",
  extra: Partial<PlayerState> = {},
): GameView {
  return viewFor(
    at(fresh(1), placeId, { equipment: { fridge: false, bed: false, luxuryBed: false, ...eq }, housing: housing(tier, 4), ...extra }),
    0,
  );
}

function menu(state: GameView) {
  render(<PlaceMenu state={state} events={[]} dispatch={vi.fn()} onClose={vi.fn()} />);
  return screen.getByRole("dialog");
}
const stage = (dialog: HTMLElement) => dialog.querySelector(".pm-art")?.getAttribute("data-stage");
const imgSrc = (dialog: HTMLElement) => dialog.querySelector<HTMLImageElement>(".pm-art > .art-picture img")?.getAttribute("src");

describe("apartamento: arte e ações conforme os bens (uma imagem por vez)", () => {
  it("quatro combinações independentes de geladeira e cama, cada uma com a sua arte e o alt coerente", () => {
    const cases: [Partial<Equipment>, string, RegExp][] = [
      [{}, "inicial", /colchão azul no chão.*espaço vazio/],
      [{ fridge: true }, "geladeira", /geladeira velha cor de creme.*colchão azul continua no chão/],
      [{ bed: true }, "cama", /cama simples de madeira.*vazio/],
      [{ fridge: true, bed: true }, "geladeira-cama", /geladeira velha.*cama de madeira/],
    ];
    const srcs = new Set<string | null | undefined>();
    for (const [eq, expected, alt] of cases) {
      const dialog = menu(game("home", eq));
      expect(stage(dialog)).toBe(expected);
      expect(within(dialog).getByRole("img", { name: alt })).toBeTruthy();
      expect(dialog.querySelectorAll(".pm-art > .art-picture img")).toHaveLength(1);
      srcs.add(imgSrc(dialog));
      cleanup();
    }
    expect(srcs.size).toBe(4); // quatro arquivos diferentes
  });

  it("nunca vende nada: só Descansar (e Preparar e comer com geladeira), sem nenhum botão de comprar", () => {
    const none = menu(game("home"));
    expect(within(none).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual([
      "Fechar menu",
      "Descansar, grátis",
      "Prévia: Descansar",
      "Voltar ao mapa",
    ]);
    cleanup();
    const withFridge = menu(game("home", { fridge: true }));
    expect(within(withFridge).getByRole("button", { name: "Preparar e comer, grátis" })).toBeTruthy();
    expect(within(withFridge).queryByRole("button", { name: /Comprar/ })).toBeNull();
    expect(withFridge.querySelector(".pm-offer.is-upgrade")).toBeNull();
  });

  it("o descanso mostra os efeitos do nível do sono: colchão, cama simples", () => {
    const mattress = menu(game("home"));
    const rest = mattress.querySelector('[data-action="rest"]')!;
    fireEvent.click(within(rest as HTMLElement).getByRole("button", { name: "Prévia: Descansar" }));
    // Saúde já em 70: o ganho do descanso sai pela metade, e a linha mostra o que entra de fato
    expect(rest.textContent).toMatch(/▲ \+1 Saúde \(reduzido\)/);
    expect(rest.textContent).toMatch(/▼ −4 Estresse/);
    expect(rest.textContent).toMatch(/sem bônus de tempo/);
    expect(mattress.querySelector(".pm-sleep")?.textContent).toMatch(/Colchão no chão/);
    cleanup();
    const bed = menu(game("home", { bed: true }));
    const rest2 = bed.querySelector('[data-action="rest"]')!;
    fireEvent.click(within(rest2 as HTMLElement).getByRole("button", { name: "Prévia: Descansar" }));
    expect(rest2.textContent).toMatch(/▲ \+2 Saúde \(reduzido\)/);
    expect(rest2.textContent).toMatch(/▼ −12 Estresse/);
    expect(rest2.textContent).toMatch(/o sono encurta as próximas 2 ações ou caminhadas/);
    expect(bed.querySelector(".pm-sleep")?.textContent).toMatch(/Cama simples/);
  });

  it("depois de se mudar para a cobertura o apartamento fica vazio, sem ações", () => {
    const dialog = menu(game("home", { fridge: true, bed: true }, "nice"));
    expect(stage(dialog)).toBe("inicial");
    expect(within(dialog).getByText(/Você já mora na cobertura/)).toBeTruthy();
    expect(dialog.querySelectorAll(".pm-do")).toHaveLength(0);
  });
});

describe("cobertura: visita, moradia e cama luxuosa", () => {
  it("visitante com cama luxuosa comprada continua vendo a sala (sem luxo) e só a mudança", () => {
    const dialog = menu(game("cobertura", { luxuryBed: true, fridge: true }));
    expect(stage(dialog)).toBe("inicial");
    expect(within(dialog).getByRole("img", { name: /sofá/ })).toBeTruthy();
    expect(dialog.querySelector(".pm-fridge-badge")).toBeNull(); // a geladeira de inox é cenário; o estoque não é de visita
    expect(within(dialog).queryByRole("button", { name: /Descansar|Preparar/ })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Mudar-se para a cobertura, $360" })).toBeTruthy();
    expect(dialog.querySelector(".pm-sleep")).toBeNull();
  });

  it("morando mas sem a cama luxuosa: sala normal, descanso pelo que tiver (colchão ou cama simples)", () => {
    const dialog = menu(game("cobertura", {}, "nice"));
    expect(stage(dialog)).toBe("inicial");
    expect(within(dialog).getByRole("button", { name: "Descansar, grátis" })).toBeTruthy();
    expect(dialog.querySelector(".pm-sleep")?.textContent).toMatch(/Colchão no chão/);
    expect(within(dialog).getByRole("button", { name: /você já mora aqui/ }).querySelector(".pm-action-price")?.textContent).toBe("Você mora aqui");
  });

  it("morando com a cama luxuosa: arte de cama de casal, sono perfeito, mais rápido nas próximas 3 e caminhada mais rápida", () => {
    const dialog = menu(game("cobertura", { luxuryBed: true, fridge: true }, "nice", { fridge: 5 }));
    expect(stage(dialog)).toBe("cama-luxuosa");
    expect(within(dialog).getByRole("img", { name: /cama de casal luxuosa/ })).toBeTruthy();
    expect(dialog.querySelectorAll(".pm-art > .art-picture img")).toHaveLength(1);
    expect(within(dialog).getByRole("img", { name: "Geladeira: 5 de 14 refeições" })).toBeTruthy();
    const rest = dialog.querySelector('[data-action="rest"]')!;
    fireEvent.click(within(rest as HTMLElement).getByRole("button", { name: "Prévia: Descansar" }));
    expect(rest.textContent).toMatch(/▲ \+4 Saúde \(reduzido\)/);
    expect(rest.textContent).toMatch(/▼ −20 Estresse/);
    expect(rest.textContent).toMatch(/\+2 Felicidade/);
    expect(rest.textContent).toMatch(/o sono encurta as próximas 3 ações/);
    expect(dialog.querySelector(".pm-sleep")?.textContent).toMatch(/Cama luxuosa na cobertura/);
    cleanup();
    const slept = menu(game("cobertura", { luxuryBed: true }, "nice", { restBonus: { level: "luxury", charges: 3 } }));
    expect(slept.querySelector(".pm-sleep")?.textContent).toMatch(/o sono encurta as próximas 3 ações ou caminhadas/);
  });
});

describe("loja de móveis: cards por bem", () => {
  it("mostra preço, horas e estado de cada bem; cobra só no clique e marca o que já é seu", () => {
    const fresh = menu(game("shopping"));
    const cards = [...fresh.querySelectorAll(".pm-offers .pm-offer:not([data-action^='buy_pet_'])")];
    expect(cards).toHaveLength(3);
    expect(cards.every((card) => card.querySelector("svg"))).toBe(true); // ícone por bem
    expect(within(fresh).getByRole("button", { name: "Geladeira usada, $90" }).getAttribute("aria-disabled")).toBeNull();
    expect(within(fresh).getByRole("button", { name: "Cama luxuosa, $280" }).getAttribute("aria-disabled")).toBe("true");
    expect(within(fresh).getByText("Falta dinheiro em mão: faltam $160.")).toBeTruthy();
    cleanup();

    const rich = menu(game("shopping", { fridge: true, luxuryBed: true }, "couch", { cash: 500 }));
    expect(within(rich).getByRole("button", { name: "Geladeira usada, $90, já comprada" }).getAttribute("aria-disabled")).toBe("true");
    expect(within(rich).getByText(/Entra em ação quando você morar na cobertura/)).toBeTruthy();
    expect(rich.querySelector(".pm-owns")?.textContent).toMatch(/Seus bens: geladeira usada, cama luxuosa\./);
    expect(within(rich).getByRole("button", { name: "Cama simples, $120" }).getAttribute("aria-disabled")).toBeNull();
    expect(rich.querySelector(".pm-art .pm-character")).toBeTruthy();
  });
});

describe("custo exibido igual ao cobrado", () => {
  it("com o bônus do sono, o card diz “o sono encurta” (sem horas); ações curtas ficam como são", () => {
    const state = game("universidade", { bed: true }, "couch", { restBonus: { level: "simple", charges: 2 } });
    const dialog = menu(state);
    expect(within(dialog).getByRole("button", { name: "Estudar, $10" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Prévia: Estudar" }));
    expect(dialog.querySelector(".pm-chip.is-saving")?.textContent).toBe("o sono encurta");
    cleanup();
    const meal = menu(
      game("fastfood", { bed: true }, "couch", { restBonus: { level: "simple", charges: 2 }, job: { jobId: "atendente", xp: 0, promoted: false } }),
    );
    expect(within(meal).getByRole("button", { name: "Comer no balcão, $9" })).toBeTruthy();
    fireEvent.click(within(meal).getByRole("button", { name: "Prévia: Comer no balcão" }));
    expect(meal.querySelector('[data-action="eat_fast"] .pm-chip.is-saving')).toBeNull();
    // o turno de 4 h do emprego de atendente encurta para 3 h mas paga o mesmo ($36)
    expect(within(meal).getByRole("button", { name: "Turno de Atendente, +$36" })).toBeTruthy();
    fireEvent.click(within(meal).getByRole("button", { name: "Prévia: Turno de Atendente" }));
    expect(meal.querySelector('[data-action="work_shift"] .pm-action-price')?.textContent).toBe("+$36");
    expect(meal.querySelector('[data-action="work_shift"] .pm-preview')?.textContent).toMatch(/\+\$36 no turno/);
  });
});
