// @vitest-environment jsdom

import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { fresh } from "./helpers";
import { devText } from "./dev-text";
import { nextWeek } from "./ui";
import map from "../content/map.json";
import { townLabelOf } from "../viewkit/town";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 30_000 });

const hud = (label: RegExp) => screen.getByLabelText(label).textContent;
// Valor do atributo no HUD (o rótulo acessível também diz os pontos; aqui só interessa o valor).
const stat = (name: string) => document.querySelector(`.ts-meter[aria-label^="${name}"]`)?.getAttribute("aria-label")?.split(",")[0];
const dialog = () => screen.getByRole("dialog");
const menuTitle = () => within(dialog()).getByRole("heading", { level: 3 }).textContent;
const mapButton = (label: string) => screen.findByRole("button", { name: new RegExp(`^${label}, (?:[^,]+, )?(caminhar|local atual)`) }, { timeout: 10_000 });
const open = () => render(<App search="" seed={1} initialState={fresh(1)} animate={false} />);

describe("menu do lugar", () => {
  it("abre sozinho ao chegar, mostra nome e as opções reais, e fecha sem gastar", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await mapButton("Mercado"));
    expect(menuTitle()).toBe("Mercado");
    expect(within(dialog()).getAllByRole("button", { name: /^Cesta/ })).toHaveLength(3);
    expect(within(dialog()).getByRole("button", { name: "Cesta da semana, 1 h, $30" })).toBeTruthy();
    expect(hud(/Horas restantes/)).toBe("58 h");
    // Sem geladeira a vitrine existe, mas cada cesta explica por que está bloqueada e como comprar.
    expect(within(dialog()).getByRole("button", { name: "Cesta da semana, 1 h, $30" }).getAttribute("aria-disabled")).toBe("true");
    expect(within(dialog()).getAllByText(/Você ainda não tem onde guardar comida.*geladeira usada na Loja de móveis \(\$90 e 1 h\)/)).toHaveLength(1);
    expect(within(dialog()).getAllByText("Precisa de geladeira.")).toHaveLength(3);
    expect(within(dialog()).getByText("ainda não tem")).toBeTruthy();
    // A vitrine é o conteúdo principal: sem arte genérica, uma única faixa de horas/dinheiro/geladeira.
    expect(dialog().querySelector(".pm-art")).toBeNull();
    expect(dialog().querySelectorAll(".pm-wallet").length).toBe(1);
    expect(dialog().querySelector(".pm-offers.is-shop")).toBeTruthy();

    await user.click(within(dialog()).getByRole("button", { name: "Voltar ao mapa" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(hud(/Horas restantes/)).toBe("58 h");
    expect(hud(/^Mão:/)).toBe("120");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Menu de Mercado" }));

    await user.click(screen.getByRole("button", { name: "Menu de Mercado" }));
    expect(menuTitle()).toBe("Mercado");
    expect(hud(/Horas restantes/)).toBe("58 h");
  });

  it("Escape e a cortina fecham; o menu do apartamento abre antes da primeira caminhada", async () => {
    const user = userEvent.setup();
    open();
    await mapButton("Apartamento");
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Menu de Apartamento" }));
    expect(menuTitle()).toBe("Apartamento");
    expect(within(dialog()).getByRole("img", { name: /Interior do apartamento inicial/ })).toBeTruthy();
    expect(dialog().querySelector(".pm-art")?.getAttribute("data-stage")).toBe("inicial");
    expect(dialog().querySelector(".pm-fridge-badge")).toBeNull();
    expect(stat("Geladeira")).toBeUndefined(); // o HUD só mostra a geladeira onde importa; aqui já aparece como "Sem geladeira"
    // Nada se vende no apartamento: só o descanso e a indicação de onde comprar.
    expect(within(dialog()).queryByRole("button", { name: /Comprar|Geladeira usada|Cama/ })).toBeNull();
    expect(within(dialog()).queryByRole("button", { name: /Preparar e comer/ })).toBeNull();
    expect(within(dialog()).getByRole("button", { name: "Descansar, 4 h, grátis" })).toBeTruthy();
    expect(within(dialog()).getByRole("note").textContent).toMatch(/Loja de móveis \(\$90 e 1 h\)/);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Menu de Apartamento" }));
    const scrim = document.querySelector(".place-scrim")!;
    await user.pointer({ target: scrim, keys: "[MouseLeft]" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(hud(/Horas restantes/)).toBe("60 h");
  });

  it("clicar no lugar atual no mapa abre o menu em vez de recusar", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await mapButton("Apartamento"));
    expect(menuTitle()).toBe("Apartamento");
    expect(hud(/Horas restantes/)).toBe("60 h");
  });

  it("a Loja de móveis é alcançável pelo mapa e pela lista; os bens têm card, preço e estado de compra", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await mapButton("Loja de móveis"));
    expect(menuTitle()).toBe("Loja de móveis");
    expect(hud(/Horas restantes/)).toBe("59 h"); // a loja fica na zona da torre: 1 h
    const items = [...dialog().querySelectorAll(".pm-offers .pm-offer:not([data-action^='buy_pet_'])")];
    expect(items.map((li) => li.querySelector("h4")?.textContent)).toEqual(["Geladeira usada", "Cama simples", "Cama luxuosa"]);
    expect(dialog().querySelector(".pm-art")).toBeNull(); // sem arte decorativa gigante: só os cards
    expect(within(dialog()).getByRole("button", { name: "Geladeira usada, 1 h, $90" })).toBeTruthy();
    expect(within(dialog()).getByRole("button", { name: "Cama simples, 1 h, $120" })).toBeTruthy();
    expect(within(dialog()).getByRole("button", { name: "Cama luxuosa, 2 h, $280" }).getAttribute("aria-disabled")).toBe("true");
    expect(dialog().querySelector(".pm-owns")?.textContent).toMatch(/Seus bens: nenhum ainda\./);
    expect(within(dialog()).getByText(/Só vale morando na cobertura/, { exact: false })).toBeTruthy();
    // a mesma loja pela lista de Destinos
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Destinos" }));
    const list = screen.getByRole("dialog", { name: "Destinos" });
    expect([...list.querySelectorAll("li button")].some((b) => b.textContent?.startsWith("Loja de móveis"))).toBe(true);
  });

  it("comprar geladeira na loja → apartamento (arte) → mercado → compra → volta → preparar e comer → descanso, com saldo, horas e estoque reais", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await mapButton("Loja de móveis"));
    await user.click(within(dialog()).getByRole("button", { name: "Geladeira usada, 1 h, $90" }));
    expect(hud(/Horas restantes/)).toBe("58 h");
    expect(hud(/^Mão:/)).toBe("30"); // uma cobrança
    expect(within(dialog()).getByRole("status").textContent).toBe("Geladeira usada: −1 h, −$90. Comprado: geladeira usada.");
    const owned = within(dialog()).getByRole("button", { name: "Geladeira usada, 1 h, $90, já comprada" });
    expect(owned.getAttribute("aria-disabled")).toBe("true");
    await user.click(owned);
    expect(hud(/^Mão:/)).toBe("30");
    expect(hud(/Horas restantes/)).toBe("58 h");

    await user.keyboard("{Escape}");
    await user.click(await mapButton("Apartamento"));
    expect(hud(/Horas restantes/)).toBe("57 h");
    // a geladeira aparece no cenário (2º estágio: só a geladeira) e o selo mostra o estoque
    expect(dialog().querySelector(".pm-art")?.getAttribute("data-stage")).toBe("geladeira");
    expect(within(dialog()).getByRole("img", { name: /geladeira velha cor de creme/ })).toBeTruthy();
    expect(dialog().querySelectorAll(".pm-art img")).toHaveLength(1);
    expect(within(dialog()).getByRole("img", { name: "Geladeira: 0 de 14 refeições" })).toBeTruthy();
    // preparar e comer aparece agora, mas com a geladeira vazia explica o motivo e não cobra
    const cook = within(dialog()).getByRole("button", { name: "Preparar e comer, 2 h, grátis" });
    expect(cook.getAttribute("aria-disabled")).toBe("true");
    const cookReason = cook.closest("li")!.querySelector(".pm-reason")!;
    expect(cookReason.textContent).toBe("A geladeira está vazia. Compre refeições no Mercado.");
    expect(cook.getAttribute("aria-describedby")).toContain(cookReason.id);
    await user.click(cook);
    expect(hud(/Horas restantes/)).toBe("57 h");
    // indisponível: o clique não chega às regras, então não há “Nada mudou” depois
    expect(within(dialog()).getByRole("status").textContent).not.toMatch(/Nada mudou/);

    await user.keyboard("{Escape}");
    await user.click(await mapButton("Mercado"));
    expect(hud(/Horas restantes/)).toBe("55 h");
    await user.click(within(dialog()).getByRole("button", { name: "Cesta da semana, 1 h, $30" }));
    expect(hud(/Horas restantes/)).toBe("54 h");
    expect(hud(/^Mão:/)).toBe("0");
    expect(stat("Geladeira")).toBe("Geladeira: 4 de 14 refeições");
    expect(within(dialog()).getByRole("status").textContent).toBe("Cesta da semana: −1 h, −$30, geladeira +4 (agora 4/14).");

    await user.keyboard("{Escape}");
    await user.click(await mapButton("Apartamento"));
    expect(hud(/Horas restantes/)).toBe("52 h");
    await user.click(within(dialog()).getByRole("button", { name: "Preparar e comer, 2 h, grátis" }));
    expect(hud(/Horas restantes/)).toBe("50 h");
    expect(stat("Geladeira")).toBe("Geladeira: 3 de 14 refeições");
    await user.click(within(dialog()).getByRole("button", { name: "Descansar, 4 h, grátis" }));
    expect(hud(/Horas restantes/)).toBe("46 h");
    expect(stat("Saúde")).toBe("Saúde: 72 de 100"); // colchão: descanso fraco
    expect(stat("Estresse")).toBe("Estresse: 16 de 100");
    expect(document.querySelector(".ts-sleep")).toBeNull(); // sem bônus de tempo
    expect(hud(/^Mão:/)).toBe("0");
  });

  it("falta de dinheiro e geladeira cheia recusam sem alterar o estado", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await mapButton("Loja de móveis"));
    await user.click(within(dialog()).getByRole("button", { name: "Geladeira usada, 1 h, $90" }));
    await user.keyboard("{Escape}");
    await user.click(await mapButton("Mercado"));
    const hours = hud(/Horas restantes/);
    // $30 não paga a cesta cheia ($54): recusa sem tocar em nada.
    const full = within(dialog()).getByRole("button", { name: "Cesta cheia, 2 h, $54" });
    expect(full.closest("li")!.querySelector(".pm-reason")?.textContent).toBe("Falta dinheiro em mão: faltam $24.");
    await user.click(full);
    expect(hud(/^Mão:/)).toBe("30");
    expect(hud(/Horas restantes/)).toBe(hours);
    expect(within(dialog()).getByRole("status").textContent).not.toMatch(/Nada mudou/);
    // Renda (o turno temporário do #4 virou o emprego do #5): candidatura de atendente na Agência, um turno de 6 h × $5
    // no Lanchonete ($30), volta e compra; a 2ª cesta cheia não cabe (8+8 > 14).
    await user.keyboard("{Escape}");
    await user.click(await mapButton("Agência de empregos"));
    await user.click(within(dialog()).getByRole("button", { name: "Candidatar-se: Atendente, 1 h, grátis" }));
    await user.keyboard("{Escape}");
    await user.click(await mapButton("Lanchonete"));
    await user.click(within(dialog()).getByRole("button", { name: "Turno de Atendente, 6 h, grátis" }));
    expect(hud(/^Mão:/)).toBe("60");
    await user.keyboard("{Escape}");
    await user.click(await mapButton("Mercado"));
    await user.click(within(dialog()).getByRole("button", { name: "Cesta cheia, 2 h, $54" }));
    expect(stat("Geladeira")).toBe("Geladeira: 8 de 14 refeições");
    expect(hud(/^Mão:/)).toBe("6");
    const afterHours = hud(/Horas restantes/);
    const again = within(dialog()).getByRole("button", { name: "Cesta cheia, 2 h, $54" });
    expect(again.closest("li")!.querySelector(".pm-reason")?.textContent).toContain("Não cabe na geladeira");
    await user.click(again);
    expect(hud(/^Mão:/)).toBe("6");
    expect(hud(/Horas restantes/)).toBe(afterHours);
  });

  it("cama simples sem geladeira: a arte certa, o descanso melhora, o bônus de tempo vale e aparece no HUD com o custo cobrado", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await mapButton("Loja de móveis"));
    await user.click(within(dialog()).getByRole("button", { name: "Cama simples, 1 h, $120" }));
    expect(hud(/^Mão:/)).toBe("0");
    expect(within(dialog()).getByRole("status").textContent).toBe("Cama simples: −1 h, −$120. Comprado: cama simples.");
    await user.keyboard("{Escape}");
    await user.click(await mapButton("Apartamento"));
    expect(dialog().querySelector(".pm-art")?.getAttribute("data-stage")).toBe("cama"); // cama, sem geladeira
    expect(within(dialog()).getByRole("img", { name: /cama simples de madeira.*vazio/ })).toBeTruthy();
    expect(dialog().querySelector(".pm-fridge-badge")).toBeNull();
    expect(dialog().querySelector(".pm-sleep")?.textContent).toContain("Cama simples");
    await user.click(within(dialog()).getByRole("button", { name: "Descansar, 4 h, grátis" }));
    expect(stat("Saúde")).toBe("Saúde: 72 de 100");
    expect(stat("Estresse")).toBe("Estresse: 11 de 100");
    const hudSleep = document.querySelector(".ts-sleep")!;
    expect(hudSleep.getAttribute("aria-label")).toMatch(/−1 h nas próximas 2 ações ou caminhadas de mais de 1 h/);
    expect(within(dialog()).getByRole("status").textContent).toMatch(/Sono: cama simples, −1 h nas próximas 2 ações/);
    const before = Number(hud(/Horas restantes/)!.replace(" h", ""));
    // a caminhada ao Mercado custa 2 h normalmente: o banner mostra 1 h, e 1 h é o cobrado
    await user.keyboard("{Escape}");
    await user.hover(await mapButton("Mercado"));
    expect(document.querySelector(".town-banner-cost")?.getAttribute("aria-label")).toBe("Custo: 1 horas");
    await user.click(await mapButton("Mercado"));
    expect(hud(/Horas restantes/)).toBe(`${before - 1} h`);
    expect(document.querySelector(".proto-cost")?.textContent ?? "").toMatch(/1 h/);
    expect(document.querySelector(".ts-sleep")!.getAttribute("aria-label")).toMatch(/−1 h na próxima ação ou caminhadas/);
    await user.keyboard("{Escape}");
    // Preparar e comer não aparece no apartamento sem geladeira
    await user.click(await mapButton("Apartamento"));
    expect(within(dialog()).queryByRole("button", { name: /Preparar e comer/ })).toBeNull();
  });

  it("mudanças persistem ao virar a semana (bônus não) e zeram ao reiniciar", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await mapButton("Loja de móveis"));
    await user.click(within(dialog()).getByRole("button", { name: "Cama simples, 1 h, $120" }));
    await user.keyboard("{Escape}");
    await user.click(await mapButton("Apartamento"));
    await user.click(within(dialog()).getByRole("button", { name: "Descansar, 4 h, grátis" }));
    expect(document.querySelector(".ts-sleep")).toBeTruthy();
    await user.keyboard("{Escape}");
    await nextWeek(user); // encerra o turno, os bots jogam, resumo e evento da semana 2
    expect(document.querySelector(".ts-sleep")).toBeNull(); // o bônus acaba na virada
    await user.click(screen.getByRole("button", { name: "Menu de Apartamento" }));
    expect(dialog().querySelector(".pm-art")?.getAttribute("data-stage")).toBe("cama");
    // o saldo persiste ($0 depois da cama); o evento da semana 2 (semente fixa, 1ª escolha) não mexe no dinheiro
    // (com 4 participantes a abertura da semana gasta uma amostra a mais, então o evento sorteado mudou de $40 para nada)
    expect(hud(/^Mão:/)).toBe("0");
    // reiniciar (nova instância do app = newGame) volta ao apartamento caidinho
    cleanup();
    open();
    await user.click(screen.getByRole("button", { name: "Menu de Apartamento" }));
    expect(dialog().querySelector(".pm-art")?.getAttribute("data-stage")).toBe("inicial");
    expect(hud(/^Mão:/)).toBe("120");
  }, 60_000);

  it("cada um dos 20 destinos abre o menu certo ao chegar, com ações reais ou visita sem ação", async () => {
    const user = userEvent.setup();
    open();
    for (const place of map.places) {
      if (place.id === "home") continue;
      const name = townLabelOf(place.id)!;
      await nextWeek(user); // horas cheias a cada trecho
      await user.click(await mapButton(name));
      // trecho longo (3 h): a escolha de viagem abre; a pé é confirmado no botão “Ir para …”
      const goOnFoot = screen.queryByRole("button", { name: /^Ir para .*, \d h$/ });
      if (goOnFoot) await user.click(goOnFoot);
      expect(menuTitle(), place.id).toBe(name);
      expect(dialog().textContent, place.id).not.toMatch(/GDD/);
      expect(dialog().textContent, place.id).not.toMatch(devText);
      const actions = within(dialog()).queryAllByRole("button").filter((b) => b.classList.contains("pm-do"));
      if (actions.length === 0) {
        expect(within(dialog()).getByText("Visita sem ação.")).toBeTruthy();
      } else {
        expect(within(dialog()).queryByText("Visita sem ação.")).toBeNull();
      }
      await user.keyboard("{Escape}");
    }
  }, 60_000);

  it("a cobertura é distinta: visita mostra interior e como conquistar, sem descanso de luxo nem geladeira grátis", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await mapButton("Cobertura"));
    expect(dialog().querySelector(".pm-fridge-badge")).toBeNull();
    expect(within(dialog()).getByRole("img", { name: /Interior da cobertura.*sofá/ })).toBeTruthy();
    expect(dialog().querySelector(".pm-art")?.getAttribute("data-stage")).toBe("inicial");
    // visitante: nada de Descansar nem Preparar; só a mudança (locação, não compra de bem) e como conquistar
    expect(within(dialog()).queryByRole("button", { name: /Descansar|Preparar e comer/ })).toBeNull();
    expect(within(dialog()).getByRole("note").textContent).toMatch(/só visita.*Compre a cama luxuosa na Loja de móveis/);
    const move = within(dialog()).getByRole("button", { name: "Mudar-se para a cobertura, 3 h, $360" });
    expect(move.getAttribute("aria-disabled")).toBe("true");
    expect(move.closest("li")!.querySelector(".pm-reason")?.textContent).toBe("Falta dinheiro em mão: faltam $240.");
    await user.click(move);
    expect(hud(/^Mão:/)).toBe("120");
    expect(hud(/Horas restantes/)).toBe("60 h"); // mesmo prédio: subir não custa horas
    expect(within(dialog()).getByRole("status").textContent).not.toMatch(/Nada mudou/);
  });

  it("a agência oferece só as vagas dos dados; a educação mínima bloqueia e candidatar-se dá o emprego", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await mapButton("Agência de empregos"));
    expect(within(dialog()).queryByText("Visita sem ação.")).toBeNull();
    const applies = [...dialog().querySelectorAll<HTMLElement>('.pm-offer[data-action="apply_job"]')];
    expect(applies).toHaveLength(5);
    expect(dialog().querySelector('.pm-offer[data-action="apply_job"][data-blocked="education_required"] .pm-reason')?.textContent).toMatch(/Precisa de Educação 20/);
    await user.click(within(dialog()).getByRole("button", { name: /^Candidatar-se: Atendente, 1 h/ }));
    expect(within(dialog()).getByRole("status").textContent).toMatch(/Candidatar-se: Atendente: −1 h/);
    expect(hud(/Horas restantes/)).toBe("57 h");
    const mine = within(dialog()).getByRole("button", { name: /^Candidatar-se: Atendente.*seu emprego atual/ });
    expect(mine.getAttribute("aria-disabled")).toBe("true");
    await user.click(mine);
    expect(hud(/Horas restantes/)).toBe("57 h");
    expect(within(dialog()).getByRole("status").textContent).not.toMatch(/Nada mudou/);
  });

  it("com animação, o menu só abre depois que o boneco chega", async () => {
    render(<App search="" seed={1} initialState={fresh(1)} />);
    const target = await mapButton("Mercado");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    act(() => target.click());
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => vi.advanceTimersByTime(10_000));
    expect(menuTitle()).toBe("Mercado");
  });

  it("prende o Tab dentro do menu aberto", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Menu de Apartamento" }));
    const items = [...dialog().querySelectorAll<HTMLElement>("button")];
    items.at(-1)!.focus();
    await user.tab();
    expect(dialog().contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(items[0]);
  });
});

describe("destaque do nome no topo", () => {
  it("foco por teclado persiste quando o mouse passa por outro destino e sai", async () => {
    const user = userEvent.setup();
    open();
    const mercado = await mapButton("Mercado");
    const praca = await mapButton("Praça");
    await user.keyboard("{Tab}");
    act(() => mercado.focus());
    const banner = () => document.querySelector(".town-banner h2")?.textContent;
    expect(banner()).toBe("Mercado");
    await user.hover(praca);
    expect(banner()).toBe("Praça");
    await user.unhover(praca);
    expect(banner()).toBe("Mercado");
    act(() => mercado.blur());
    expect(banner()).toBe("Apartamento");
  });

  it("passar o mouse mostra o nome e sair o remove, sem mudar horas nem posição", async () => {
    const user = userEvent.setup();
    open();
    const names = ["Mercado", "Lanchonete", "Apartamento", "Cobertura"];
    for (const name of names) {
      await user.hover(await mapButton(name));
      expect(document.querySelector(".town-banner h2")?.textContent).toBe(name);
      await user.unhover(await mapButton(name));
      expect(document.querySelector(".town-banner h2")?.textContent).toBe("Apartamento");
      expect(hud(/Horas restantes/)).toBe("60 h");
      expect(document.querySelector(".town")?.getAttribute("data-place")).toBe("home");
    }
  });
});
