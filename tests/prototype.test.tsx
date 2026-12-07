// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { fresh } from "./helpers";
import { endWeek } from "./ui";

// WebGL não existe no jsdom: a vista C é substituída por um stub que só lê as props.
vi.mock("../views/c/CView", () => ({
  default: ({ state, outfit }: { state: { placeId: string; hours: number }; outfit: string }) => (
    <div data-testid="c-stub" data-place={state.placeId} data-outfit={outfit} />
  ),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

const hours = () => screen.getByLabelText("Horas restantes").textContent;
const placeHeading = () => screen.getByRole("heading", { level: 2 }).textContent;
// A vista A é carregada sob demanda (lazy): a primeira busca espera o chunk.
vi.setConfig({ testTimeout: 20_000 });
const walkTo = (label: string) =>
  screen.findByRole("button", { name: new RegExp(`^${label}, (?:[^,]+, )?(caminhar|local atual)`) }, { timeout: 10_000 });

// Trecho longo (3 h a pé): há outra forma de ir (ônibus), então selecionar abre a escolha de viagem e a pé é confirmado
// no botão “Ir para …” (nada é cobrado antes). Trechos de 1 h e 2 h seguem direto.
const confirmFoot = async (user: ReturnType<typeof userEvent.setup>, place: string, h: number) => {
  await user.click(await screen.findByRole("button", { name: `Ir para ${place}, ${h} h` }));
};

describe("protótipo A vs C", () => {
  it("caminha ao clicar no prédio e desconta as horas uma única vez", async () => {
    const user = userEvent.setup();
    render(<App search="?view=a" seed={1} initialState={fresh(1)} animate={false} />);
    expect(hours()).toBe("60 h");

    await user.click(await walkTo("Universidade"));
    expect(hours()).toBe("57 h");
    expect(placeHeading()).toBe("Universidade");
    expect(screen.getByLabelText("Custo da caminhada: 3 horas")).toBeTruthy();
    expect(screen.getAllByRole("status").some((s) => s.textContent?.includes("Custo: 3 h"))).toBe(true);
    expect(document.querySelector('.a-view')?.getAttribute("data-place")).toBe("universidade");
  });

  it("encerra a semana pelo menu de opções e repõe as horas", async () => {
    const user = userEvent.setup();
    render(<App search="?view=a" seed={1} initialState={fresh(1)} animate={false} />);
    await user.click(await walkTo("Universidade"));
    expect(hours()).toBe("57 h");
    await endWeek(user);
    expect(hours()).toBe("60 h");
    expect(screen.getAllByRole("status").some((s) => s.textContent === "Semana 2 iniciada.")).toBe(true);
  });

  it("aciona o prédio pelo teclado", async () => {
    const user = userEvent.setup();
    render(<App search="?view=a" seed={1} initialState={fresh(1)} animate={false} />);
    (await walkTo("Agência de empregos")).focus();
    await user.keyboard("{Enter}");
    expect(hours()).toBe("58 h");
  });

  it("recusa a ação inválida sem mudar horas nem posição", async () => {
    const user = userEvent.setup();
    render(<App search="?view=a" seed={1} initialState={fresh(1)} animate={false} />);
    await user.click(await walkTo("Casa"));
    expect(hours()).toBe("60 h");
    expect(screen.getAllByRole("status").some((s) => s.textContent === "Você já está em Casa.")).toBe(true);

    for (let trip = 0; trip < 10; trip++) {
      await user.click(await walkTo("Universidade"));
      await user.click(await walkTo("Casa"));
    }
    expect(hours()).toBe("0 h");
    await user.click(await walkTo("Universidade"));
    expect(hours()).toBe("0 h");
    expect(screen.getAllByRole("status").some((s) => s.textContent?.includes("Horas insuficientes"))).toBe(true);
    expect(placeHeading()).toBe("Casa");
  });

  it("guarda vista e roupa num menu acessível que fecha com Escape", async () => {
    const user = userEvent.setup();
    render(<App search="?view=a&debug" seed={1} initialState={fresh(1)} animate={false} />);
    await walkTo("Casa");
    const toggle = screen.getByRole("button", { name: "Opções da demonstração" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById("proto-options")?.classList.contains("is-open")).toBe(true);
    await user.keyboard("{Escape}");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(toggle);
  });

  it("troca de roupa pela interface setOutfit na vista A", async () => {
    const user = userEvent.setup();
    render(<App search="?view=a&debug" seed={1} initialState={fresh(1)} animate={false} />);
    await walkTo("Casa");
    const root = () => document.querySelector('[data-character="boneco"]')!;
    const layer = (name: string) => document.querySelector<SVGGElement>(`[data-layer="${name}"]`)!;
    expect(root().getAttribute("data-outfit")).toBe("a");
    expect(layer("roupa_b").style.display).toBe("none");

    await user.click(screen.getByRole("button", { name: "Roupa B" }));
    expect(root().getAttribute("data-outfit")).toBe("b");
    expect(layer("roupa_a").style.display).toBe("none");
    expect(layer("roupa_b").style.display).toBe("");
  });

  it("preserva estado, posição e roupa ao alternar A e C", async () => {
    const user = userEvent.setup();
    render(<App search="?view=a&debug" seed={1} initialState={fresh(1)} animate={false} />);
    await user.click(await walkTo("Agência de empregos"));
    await user.click(screen.getByRole("button", { name: "Roupa B" }));

    await user.click(screen.getByRole("button", { name: "C · Diorama" }));
    const stub = await screen.findByTestId("c-stub");
    expect(stub.getAttribute("data-place")).toBe("agencia");
    expect(stub.getAttribute("data-outfit")).toBe("b");
    expect(hours()).toBe("58 h");
    expect(window.location.search).toBe("?view=c&debug=");

    await user.click(screen.getByRole("button", { name: "A · Aquarela" }));
    await walkTo("Agência de empregos");
    expect(document.querySelector('.a-view')?.getAttribute("data-place")).toBe("agencia");
    expect(document.querySelector('[data-character="boneco"]')?.getAttribute("data-outfit")).toBe("b");
    expect(hours()).toBe("58 h");
    expect(window.location.search).toBe("?view=a&debug=");
  });

  it("anima a caminhada, ignora cliques durante ela e libera ao chegar", async () => {
    render(<App search="?view=a" seed={1} initialState={fresh(1)} />);
    const target = await walkTo("Agência de empregos");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    act(() => target.click());
    expect(hours()).toBe("58 h");
    expect(placeHeading()).toBe("Agência de empregos");
    expect(screen.getByText("Caminhando para")).toBeTruthy();

    act(() => screen.getByRole("button", { name: /^Universidade, (?:[^,]+, )?caminhar/ }).click());
    expect(hours()).toBe("58 h");
    expect(screen.getAllByRole("status").some((s) => s.textContent === "Aguarde o boneco chegar.")).toBe(true);

    act(() => vi.advanceTimersByTime(2000));
    expect(placeHeading()).toBe("Agência de empregos");
    expect(screen.getByText("Você está em")).toBeTruthy();
    act(() => screen.getByRole("button", { name: /^Universidade, (?:[^,]+, )?caminhar/ }).click());
    expect(hours()).toBe("56 h");
  });

  it("a entrada normal abre a cidade aprovada; ?view=null abre a vista Null", async () => {
    const { unmount } = render(<App search="" seed={1} initialState={fresh(1)} animate={false} />);
    await walkTo("Apartamento");
    expect(document.querySelector(".town")?.getAttribute("data-place")).toBe("home");
    expect(placeHeading()).toBe("Apartamento");
    expect(screen.getByRole("button", { name: "Encerrar semana" })).toBeTruthy();
    unmount();

    render(<App search="?view=null" seed={1} initialState={fresh(1)} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Life Rush");
    expect(document.querySelector(".town")).toBeNull();
    expect(screen.queryByRole("button", { name: "C · Diorama" })).toBeNull();
  });
});

describe("cidade aprovada", () => {
  it("tem mais de 9 destinos selecionáveis por nome e um único boneco", async () => {
    render(<App search="" seed={1} initialState={fresh(1)} animate={false} />);
    await walkTo("Apartamento");
    const hits = [...document.querySelectorAll<HTMLButtonElement>(".town-hit")];
    expect(hits.length).toBeGreaterThan(9);
    for (const name of ["Apartamento", "Cobertura", "Mercado", "Lanchonete", "Praça", "Terminal", "Cinema", "Academia", "Clínica"]) {
      expect(screen.getByRole("button", { name: new RegExp(`^${name}`) })).toBeTruthy();
    }
    expect(document.querySelectorAll('[data-character="boneco"]').length).toBe(1);
    expect(document.querySelectorAll(".town-pawn").length).toBe(1);
  });

  it("troca entre apartamento e cobertura (mesmo prédio) sem custo de horas em cada trecho", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} initialState={fresh(1)} animate={false} />);
    await user.click(await walkTo("Cobertura"));
    expect(hours()).toBe("60 h");
    expect(placeHeading()).toBe("Cobertura");
    await user.click(await walkTo("Apartamento"));
    expect(hours()).toBe("60 h");
    expect(placeHeading()).toBe("Apartamento");
    await user.keyboard("{Escape}"); // o menu do lugar abriu ao chegar; fechado, o texto do status volta ao mapa
    expect(screen.getAllByRole("status").some((s) => s.textContent === "Você foi de Cobertura para Apartamento, no mesmo prédio. Sem custo de deslocamento.")).toBe(true);
  });

  it("mercado, lanchonete e um destino distante cobram a fórmula de zonas", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} initialState={fresh(1)} animate={false} />);
    await user.click(await walkTo("Mercado")); // zona 0 -> 1: 2 h
    expect(hours()).toBe("58 h");
    await user.click(await walkTo("Lanchonete")); // 1 -> 2: 2 h
    expect(hours()).toBe("56 h");
    await user.click(await walkTo("Lavanderia")); // 2 -> 2: 1 h
    expect(hours()).toBe("55 h");
    await user.click(await walkTo("Cafe".replace("e", "é"))); // 2 -> 0: 3 h (há ônibus: escolha de viagem)
    expect(hours()).toBe("55 h"); // selecionar não gasta nada
    await confirmFoot(user, "Café", 3);
    expect(hours()).toBe("52 h");
    expect(placeHeading()).toBe("Café");
  });

  it("cobra uma única vez por caminhada e ignora cliques enquanto o boneco anda", async () => {
    render(<App search="" seed={1} initialState={fresh(1)} />);
    const target = await walkTo("Mercado");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    act(() => target.click());
    expect(hours()).toBe("58 h");
    expect(screen.getByText("Caminhando para")).toBeTruthy();
    act(() => screen.getByRole("button", { name: /^Lanchonete, (?:[^,]+, )?caminhar/ }).click());
    act(() => screen.getByRole("button", { name: /^Mercado, (?:[^,]+, )?(caminhar|local atual)/ }).click());
    expect(hours()).toBe("58 h");
    act(() => vi.advanceTimersByTime(10_000));
    expect(document.querySelector(".town-banner-kicker")?.textContent).toBe("Você está em");
    expect(hours()).toBe("58 h");
  });

  it("a lista de destinos é uma navegação alternativa completa e acessível por teclado", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} initialState={fresh(1)} animate={false} />);
    await walkTo("Apartamento");
    const open = screen.getByRole("button", { name: "Destinos" });
    expect(open.getAttribute("aria-expanded")).toBe("false");
    await user.click(open);
    const dialog = screen.getByRole("dialog", { name: "Destinos" });
    expect(dialog.querySelectorAll("li button").length).toBe(21);
    await user.click(await screen.findByRole("button", { name: /^Terminal.*\d h$/ }));
    expect(screen.queryByRole("dialog", { name: "Destinos" })).toBeNull(); // a lista fecha e a escolha abre no mapa
    expect(hours()).toBe("60 h"); // selecionar não gasta nada
    await confirmFoot(user, "Terminal", 3);
    expect(hours()).toBe("57 h");
    expect(placeHeading()).toBe("Terminal");
    expect(screen.queryByRole("dialog", { name: "Destinos" })).toBeNull();
    await user.keyboard("{Escape}"); // fecha o menu do Terminal, aberto ao chegar

    await user.click(screen.getByRole("button", { name: "Destinos" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Destinos" }));
  });

  it("encerra a semana e mantém roupa e horas na cidade", async () => {
    const user = userEvent.setup();
    render(<App search="?debug" seed={1} initialState={fresh(1)} animate={false} />);
    await user.click(await walkTo("Cobertura"));
    await user.click(screen.getByRole("button", { name: "Roupa B" }));
    await endWeek(user);
    expect(hours()).toBe("60 h");
    expect(document.querySelector(".town-status")?.textContent).toContain("Semana2");
    expect(document.querySelector('[data-character="boneco"]')?.getAttribute("data-outfit")).toBe("b");
  });
  it("mapa sem chips sobre os prédios; status com retrato, semana e relógio das horas", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} initialState={fresh(1)} animate={false} />);
    await walkTo("Apartamento");
    expect(document.querySelectorAll("[data-chip], .town-chip").length).toBe(0);
    const status = document.querySelector(".town-status")!;
    // o retrato fica no botão que abre a ficha (o nome acessível é o do botão)
    expect(status.querySelector(".hud-who .hud-portrait svg")).not.toBeNull();
    expect(screen.getByRole("button", { name: /^Ficha de / })).toBeTruthy();
    expect(status.textContent).toContain("Semana1");
    expect(hours()).toBe("60 h");
    const dock = document.querySelector(".town-end-dock")!;
    const left = () => Number(dock.querySelector('.week-clock [data-slice="left"]')?.getAttribute("data-hours"));
    expect(status.querySelector(".town-hours-bar")).toBeNull();
    expect(left()).toBe(60);
    await user.click(await walkTo("Mercado"));
    expect(hours()).toBe("58 h");
    expect(left()).toBe(58);
    // Nada de painel grande: só os botões de canto.
    expect(document.querySelector(".proto-panel")).toBeNull();
  });

  it("foco por teclado mostra o nome e o custo do destino na faixa do topo; Enter caminha", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} initialState={fresh(1)} animate={false} />);
    const mercado = await walkTo("Mercado");
    expect(document.querySelector(".town-banner h2")?.textContent).toBe("Apartamento");
    act(() => mercado.focus());
    const banner = document.querySelector(".town-banner")!;
    expect(banner.querySelector("h2")?.textContent).toBe("Mercado");
    expect(banner.textContent).toContain("2 h");
    expect(document.querySelector('[data-highlight="mercado"]')).toBeTruthy();
    expect(document.querySelectorAll("[data-highlight]").length).toBe(1);
    await user.keyboard("{Enter}");
    expect(hours()).toBe("58 h");
    expect(document.querySelector(".town")?.getAttribute("data-place")).toBe("mercado");
  });

  it("toque: o primeiro toque só seleciona; caminhar exige o botão Ir (sem toque duplo acidental)", async () => {
    render(<App search="" seed={1} initialState={fresh(1)} animate={false} />);
    const mercado = await walkTo("Mercado");
    fireEvent.pointerDown(mercado, { pointerType: "touch" });
    fireEvent.click(mercado);
    expect(hours()).toBe("60 h");
    expect(document.querySelector(".town-banner h2")?.textContent).toBe("Mercado");
    fireEvent.pointerDown(mercado, { pointerType: "touch" });
    fireEvent.click(mercado); // segundo toque no mesmo prédio não caminha
    expect(hours()).toBe("60 h");
    const go = screen.getByRole("button", { name: "Ir para Mercado, 2 h" });
    fireEvent.click(go);
    expect(hours()).toBe("58 h");
    expect(screen.queryByRole("button", { name: /^Ir para/ })).toBeNull();
  });

  it("apartamento e cobertura têm destaque e pino próprios na mesma torre", async () => {
    render(<App search="" seed={1} initialState={fresh(1)} animate={false} />);
    const cob = await walkTo("Cobertura");
    expect(document.querySelectorAll('[data-pin="home"], [data-pin="cobertura"]').length).toBe(2);
    act(() => cob.focus());
    const rect = (id: string) => document.querySelector(`[data-highlight="${id}"] rect`)!.getAttribute("y");
    expect(document.querySelector('[data-highlight="cobertura"]')).toBeTruthy();
    const yCob = rect("cobertura");
    act(() => screen.getByRole("button", { name: /^Apartamento, / }).focus());
    expect(document.querySelector('[data-highlight="home"]')).toBeTruthy();
    expect(rect("home")).not.toBe(yCob);
  });
});
