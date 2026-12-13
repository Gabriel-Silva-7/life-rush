// @vitest-environment jsdom

import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { renderTown } from "./town-ui";
import { jobs, newGame, seatsOfKinds, viewFor } from "../rules";
import { jobStatus } from "../viewkit/hud";
import type { GameState, PlayerState } from "../rules";
import { pendingItems } from "../viewkit/hudCorners";
import { TownHud } from "../views/town/TownHud";
import { at, fresh, housing, patch, withChosenRoles } from "./helpers";
import { endWeek, weekLeft } from "./ui";

afterEach(cleanup);
vi.setConfig({ testTimeout: 30_000 });

function hud(fields: Partial<PlayerState> = {}) {
  const view = viewFor(at(fresh(1), "home", fields), 0);
  render(<TownHud state={view} outfit="a" cost={null} />);
  return document.querySelector<HTMLElement>(".town-status")!;
}

describe("HUD da cidade: nomes visíveis", () => {
  it("os números mostram o nome no texto (mão, banco, dívida e os atributos), não só no aria-label", () => {
    const status = hud();
    const visible = (status.textContent ?? "").replace(/\s+/g, " ");
    for (const name of ["Mão", "Banco", "Dívida", "Saúde", "Educação", "Felicidade", "Estresse"]) expect(visible).toContain(name);
    expect(status.querySelector('.ts-meter[data-stat="health"] .ts-meter-label')?.textContent).toBe("Saúde");
    // o nome acessível continua completo
    expect(status.querySelector('.ts-meter[data-stat="health"]')?.getAttribute("aria-label")).toBe("Saúde: 70 de 100");
    // no cartão fechado, cada mini-barra é um botão com o nome e o número no rótulo
    expect(status.querySelector('.hud-bar[data-stat="health"]')?.getAttribute("aria-label")).toBe("Saúde 70");
  });

  it("os nomes não dependem de abreviação que quebre palavra: cada um é um único trecho sem hífen", () => {
    const status = hud();
    for (const el of status.querySelectorAll(".ts-meter-label")) expect(el.textContent).toMatch(/^[A-Za-zÀ-ú]+$/);
  });
});

describe("HUD da cidade: emprego", () => {
  it("sem emprego, orienta a ir à Agência", () => {
    const chip = hud().querySelector(".ts-job")!;
    expect(chip.textContent).toBe("Sem emprego · vá à Agência");
    expect(chip.getAttribute("data-job")).toBe("none");
  });

  it("com emprego, mostra cargo, local e o progresso até a promoção", () => {
    const chip = hud({ job: { jobId: "atendente", xp: 2, promoted: false } }).querySelector(".ts-job")!;
    expect(chip.textContent).toBe("Atendente · Lanchonete · 2/6 turnos para promoção");
    expect(chip.getAttribute("data-job")).toBe("job");
  });

  it("promovido: o chip diz que foi promovido", () => {
    const chip = hud({ job: { jobId: "atendente", xp: 7, promoted: true } }).querySelector(".ts-job")!;
    expect(chip.textContent).toBe("Atendente · Lanchonete · promovido");
    expect(chip.getAttribute("data-promoted")).toBe("true");
  });
});

describe("HUD da cidade: emprego mais longo", () => {
  it("o maior cargo + local do conteúdo vai inteiro no texto e no title (o CSS corta com reticências no fim, se faltar largura)", () => {
    const texts = jobs.map((job) => jobStatus({ jobId: job.id, xp: 0, promoted: false }).text);
    const longest = texts.reduce((a, b) => (b.length > a.length ? b : a));
    expect(longest).toBe("Produtor · Centro cultural · 0/6 turnos para promoção");
    const chip = hud({ job: { jobId: "produtor", xp: 0, promoted: false } }).querySelector(".ts-job")!;
    expect(chip.getAttribute("title")).toBe(longest);
    expect(chip.querySelector(".ts-job-text")?.textContent).toBe(longest);
  });
});

describe("HUD da cidade: geladeira", () => {
  it("o estoque da geladeira leva o nome visível; sem geladeira, é pendência (canto de baixo), não fica na ficha", () => {
    const owned = hud({ equipment: { fridge: true, bed: false, luxuryBed: false }, fridge: 4 });
    expect(owned.querySelector(".ts-fridge")?.textContent).toBe("Geladeira 4/14");
    cleanup();
    expect(hud().querySelector(".ts-fridge")).toBeNull();
    expect(pendingItems(viewFor(at(fresh(1), "home"), 0)).map((p) => p.pill)).toContain("Sem geladeira");
  });
});

describe("HUD da cidade: contadores da semana", () => {
  it("refeições e lazer saem da ficha e viram pílulas de pendência, só enquanto pendentes", () => {
    const status = hud({ mealsThisWeek: 2, leisureThisWeek: 0 });
    expect(status.querySelector("[data-counter]")).toBeNull();
    const pills = pendingItems(viewFor(at(fresh(1), "home", { mealsThisWeek: 2, leisureThisWeek: 0 }), 0)).map((p) => p.pill);
    expect(pills).toContain("Refeições 2/3");
    expect(pills).toContain("Lazer 0");
  });

  it("refeições cumpridas e lazer feito: as pílulas somem", () => {
    const pills = pendingItems(viewFor(at(fresh(1), "home", { mealsThisWeek: 3, leisureThisWeek: 3 }), 0)).map((p) => p.id);
    expect(pills).not.toContain("meals");
    expect(pills).not.toContain("leisure");
  });
});

describe("HUD da cidade: efeitos ativos", () => {
  it("sem efeito, não há lista de efeitos", () => {
    expect(hud().querySelector(".ts-effects")).toBeNull();
  });

  it("cada efeito mostra ícone e nome escrito, com o detalhe para leitor de tela e no title; nada de roupa no HUD", () => {
    const status = hud({ burnoutNext: true, hospitalNext: true, debt: 3 });
    const list = within(status).getByRole("list", { name: "Efeitos ativos" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((el) => el.getAttribute("data-effect"))).toEqual(["hospital", "burnout", "debt"]);
    const names = ["Internado", "Esgotado", "Em dívida"];
    items.forEach((item, index) => {
      expect(item.querySelector("svg")).not.toBeNull();
      // o nome é texto visível (não só tooltip)
      expect(item.querySelector("span:not(.sr-only)")?.textContent).toBe(names[index]);
      expect(item.getAttribute("title")).toBe(item.querySelector(".sr-only")?.textContent?.replace(/^\. /, ""));
    });
    expect(items[0].textContent).toContain("esta semana é mais curta");
    expect(items[1].textContent).toContain("esta semana é mais curta");
    expect(items[0].textContent).not.toMatch(/\d h\b/);
    expect(status.textContent).not.toMatch(/roupa/i);
  });
});

describe("HUD privado no hot-seat", () => {
  it("o emprego e os efeitos do jogador seguinte só aparecem depois que ele confirma a passagem", async () => {
    const user = userEvent.setup();
    const base = withChosenRoles(newGame(5, seatsOfKinds(["human", "human", "bot", "bot"])));
    let game: GameState = { ...base, weather: "normal", players: base.players.map((p) => ({ ...p, pendingEvent: null, hours: 60 })) };
    game = patch(game, { job: { jobId: "monitor", xp: 4, promoted: false }, burnoutNext: true, mealsThisWeek: 1 }, 1);
    render(<App search="" seed={5} animate={false} initialState={game} />);

    const first = document.querySelector(".town-status")!;
    expect(first.querySelector(".ts-job")?.textContent).toBe("Sem emprego · vá à Agência");
    expect(first.querySelector(".ts-effects")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Monitor|Esgotado/);

    await endWeek(user);
    const pass = await screen.findByRole("dialog", { name: /Passe o aparelho/ });
    // durante a passagem não há HUD de ninguém
    expect(document.querySelector(".town-status")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Monitor|Esgotado|Sem emprego|Refeições/);

    await user.click(within(pass).getByRole("button", { name: "Sou eu" }));
    const second = document.querySelector(".town-status")!;
    expect(second.querySelector(".ts-job")?.textContent).toBe("Monitor · Universidade · 4/6 turnos para promoção");
    expect(second.querySelector('[data-effect="burnout"]')).toBeTruthy();
    expect(document.querySelector('.hud-pill[data-pending-id="meals"]')?.textContent).toBe("Refeições 1/3");
  });
});

describe("barra de baixo e mapa", () => {
  it("os botões da barra têm texto visível: Local, Destinos, Placar e Som; Encerrar semana fica ao lado, com o resumo", () => {
    render(<App search="" seed={1} initialState={fresh(1)} animate={false} />);
    const corner = document.querySelector(".town-corner")!;
    const texts = [...corner.querySelectorAll("button")].map((b) => b.querySelector("span")?.textContent ?? "");
    for (const name of ["Local", "Destinos", "Placar"]) expect(texts).toContain(name);
    const end = document.querySelector(".town-end-dock .end-week-button")!;
    expect(end.querySelector("strong")?.textContent).toBe("Encerrar semana");
    expect(end.querySelector("small")?.textContent).toMatch(/tempo sobrando$/);
  });

  it("cada destino tem um pino da categoria com nome e categoria no rótulo; o nome só aparece no pino ativo", async () => {
    await renderTown(<App search="" seed={1} initialState={fresh(1)} animate={false} />);
    const map = within(screen.getByLabelText("Mapa", { selector: "section" }));
    const mercado = map.getByRole("button", { name: /^Mercado, comida, caminhar/ });
    const pins = [...document.querySelectorAll("[data-pin]")];
    expect(pins).toHaveLength(21);
    for (const name of ["Apartamento, moradia", "Cobertura, moradia", "Lanchonete, comida", "Agência de empregos, trabalho", "Praça, lazer"]) {
      expect(map.getByRole("button", { name: new RegExp(`^${name}, `) })).toBeTruthy();
    }
    // lugar atual: anel no pino, sem chip de nome
    expect(document.querySelector('[data-pin="home"]')?.getAttribute("data-current")).toBe("true");
    expect(document.querySelector('[data-pin="home"] .town-pin-ring')).not.toBeNull();
    expect(document.querySelectorAll(".town-chip")).toHaveLength(0);
    // foco por teclado: o pino fica ativo e o chip com o nome aparece (fora do leitor de tela)
    act(() => mercado.focus());
    expect(document.querySelector('[data-pin="mercado"]')?.getAttribute("data-selected")).toBe("true");
    const chips = document.querySelector(".town-chips")!;
    expect(chips.getAttribute("aria-hidden")).toBe("true");
    expect([...chips.querySelectorAll(".town-chip")].map((c) => c.textContent)).toEqual(["Mercado"]);
    // os nomes fixos sob os prédios saíram do mapa
    expect(document.querySelector(".town-labels")).toBeNull();
  });
});

describe("HUD da cidade: aluguel", () => {
  it("selo escrito VENCE, PAGO ou ATRASADO, com a frase completa para leitor de tela", () => {
    const seal = () => document.querySelector<HTMLElement>(".ts-rent");
    hud();
    expect(seal()).toBeNull();
    cleanup();
    hud({ housing: housing("couch", 1) });
    expect(seal()?.querySelector(".ts-rent-seal")?.textContent).toBe("VENCE");
    cleanup();
    hud({ housing: housing("couch", 4, { rentLast: "paid" }) });
    expect(seal()?.querySelector(".ts-rent-seal")?.textContent).toBe("PAGO");
    cleanup();
    hud({ housing: housing("couch", 4, { rentLast: "late" }) });
    expect(seal()?.getAttribute("data-rent")).toBe("late");
    expect(seal()?.querySelector(".ts-rent-seal")?.textContent).toBe("ATRASADO");
    expect(seal()?.getAttribute("aria-label")).toMatch(/multa/);
  });

  it("a carta do aluguel abre na semana do vencimento e fecha com Entendi, sem gastar nada", async () => {
    const user = userEvent.setup();
    const start = fresh(1);
    const due: GameState = { ...start, players: start.players.map((p) => ({ ...p, housing: housing("couch", 1, { rentNotice: true }) })) };
    render(<App search="" seed={1} initialState={due} animate={false} />);
    const card = await screen.findByRole("dialog", { name: "Aluguel vence esta semana" });
    expect(card.textContent).toContain("$80");
    await user.click(within(card).getByRole("button", { name: "Entendi" }));
    expect(screen.queryByRole("dialog", { name: "Aluguel vence esta semana" })).toBeNull();
    expect(document.querySelector(".ts-rent-seal")?.textContent).toBe("VENCE");
    expect(weekLeft()).toBe("30 h");
  });
});

describe("HUD da cidade: despejo", () => {
  const evicted = { rentLast: "late" as const, rentArrears: 88, evicted: true, homeless: true };

  it("sem-teto: selo SEM-TETO e o fundo de caixa de papelão no retrato", () => {
    const status = hud({ debt: 88, housing: housing("couch", 2, evicted) });
    expect(status.getAttribute("data-homeless")).toBe("true");
    expect(status.querySelector(".ts-rent")?.getAttribute("data-rent")).toBe("homeless");
    expect(status.querySelector(".ts-rent-seal")?.textContent).toBe("SEM-TETO");
    expect(status.querySelector(".ts-rent")?.getAttribute("aria-label")).toMatch(/\$88/);
  });

  it("aviso de despejo: selo DESPEJO", () => {
    const status = hud({ debt: 88, housing: housing("couch", 3, { rentLast: "late", rentArrears: 88, evictionNotice: 1 }) });
    expect(status.getAttribute("data-homeless")).toBeNull();
    expect(status.querySelector(".ts-rent-seal")?.textContent).toBe("DESPEJO");
  });

  it("a carta do despejo vem antes da do aluguel; Entendi fecha uma de cada vez", async () => {
    const user = userEvent.setup();
    const start = fresh(1);
    const both: GameState = patch(start, { debt: 88, housing: housing("couch", 1, { rentLast: "late", rentArrears: 88, evictionNotice: 1, evictionCard: true, rentNotice: true }) });
    render(<App search="" seed={1} initialState={both} animate={false} />);
    const card = await screen.findByRole("dialog", { name: "Aviso de despejo" });
    expect(card.textContent).toMatch(/Renegociar dívida/);
    expect(card.textContent).toMatch(/sem-teto/);
    await user.click(within(card).getByRole("button", { name: "Entendi" }));
    const rent = await screen.findByRole("dialog", { name: "Aluguel vence esta semana" });
    await user.click(within(rent).getByRole("button", { name: "Entendi" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
