// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import type { CameraView } from "../viewkit/camera";
import { fitChip, placeChip } from "../viewkit/pins";
import { CATEGORY_LABEL, MINIMAP, PIN_SIZE, destinations, pinTip } from "../viewkit/town";
import map from "../content/map.json";
import { MiniMap } from "../views/town/MiniMap";
import type { MapStageHandle } from "../views/town/MapStage";
import { PinChips, pinUrl, ringUrl } from "../views/town/MapPins";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("pinos por categoria", () => {
  it("todo lugar das regras tem pino com categoria conhecida e arte", () => {
    for (const place of map.places) {
      const d = destinations.find((x) => x.id === place.id);
      expect(d, place.id).toBeTruthy();
      expect(Object.keys(CATEGORY_LABEL)).toContain(d!.category);
      expect(pinUrl(d!.category)).toBeTruthy();
    }
    expect(ringUrl()).toBeTruthy();
  });

  it("segue a tabela da direção de arte (academia entra em saúde)", () => {
    const byCat = (c: string) => destinations.filter((d) => d.category === c).map((d) => d.id).sort();
    expect(byCat("casa")).toEqual(["cobertura", "home"]);
    expect(byCat("trabalho")).toEqual(["agencia"]);
    expect(byCat("estudo")).toEqual(["livraria", "universidade"]);
    expect(byCat("comida")).toEqual(["cafe", "fastfood", "mercado", "padaria"]);
    expect(byCat("lazer")).toEqual(["centro_cultural", "cinema", "parque"]);
    expect(byCat("saude")).toEqual(["academia", "clinica"]);
    expect(byCat("compras")).toEqual(["floricultura", "revenda", "shopping"]);
    expect(byCat("servicos")).toEqual(["banco", "barbearia", "lavanderia", "terminal"]);
  });

  it("a ponta do pino fica no ponto do nome do lugar, dentro do mapa", () => {
    for (const d of destinations) {
      const tip = pinTip(d);
      expect(tip.x).toBeGreaterThan(0);
      expect(tip.x).toBeLessThan(1672);
      expect(tip.y).toBeGreaterThan(0);
      expect(tip.y).toBeLessThan(941);
    }
  });

  it("alvo de toque de pelo menos 44 px e tamanhos da arte", () => {
    expect(PIN_SIZE.phone).toEqual([32, 42]);
    expect(PIN_SIZE.desktop).toEqual([36, 47]);
    const css = readFileSync("views/town/town.css", "utf8");
    expect(css).toMatch(/--pin-hit: max\(44px, calc\(var\(--pin-h\) \+ 4px\)\)/);
    expect(css).toMatch(/\.town \.town-hit \{[^}]*width: 44px;[^}]*height: var\(--pin-hit\);/s);
    // nada de filtros no mapa
    expect(css).not.toMatch(/\bfilter:/);
  });
});

describe("chip com o nome", () => {
  const base = { pinHeight: 42, width: 120, height: 24, viewWidth: 390, viewHeight: 844 };

  it("fica 6 px acima do pino, centralizado", () => {
    expect(placeChip({ ...base, tipX: 200, tipY: 400 })).toEqual({ left: 140, top: 400 - 42 - 6 - 24, below: false });
  });

  it("vai para baixo da ponta quando falta espaço no topo", () => {
    const at = placeChip({ ...base, tipX: 200, tipY: 50 });
    expect(at.below).toBe(true);
    expect(at.top).toBe(56);
  });

  it("não sai pelas bordas (o nome nunca fica cortado)", () => {
    expect(placeChip({ ...base, tipX: 5, tipY: 400 }).left).toBe(8);
    expect(placeChip({ ...base, tipX: 388, tipY: 400 }).left).toBe(390 - 8 - 120);
    expect(placeChip({ ...base, tipX: 200, tipY: 2000 }).top).toBe(844 - 8 - 24);
  });

  it("em 375×667, reposiciona um nome quando outro nome ou um peão ocupa seu lugar", () => {
    const mobile = { ...base, viewWidth: 375, viewHeight: 667, tipX: 185, tipY: 260 };
    const previous = { left: 120, top: 185, right: 245, bottom: 214 };
    const pawn = { left: 145, top: 258, right: 215, bottom: 310 };
    const at = fitChip(mobile, [previous, pawn]);
    expect(at).toEqual({ left: 215, top: 227, below: false });
    expect(fitChip(mobile, [previous, pawn, { left: 205, top: 220, right: 342, bottom: 257 }, { left: 30, top: 220, right: 158, bottom: 257 }])).toBeUndefined();
  });

  it("mostra nomes sem foco para os pinos visíveis e os reposiciona quando a câmera se move", () => {
    const town = document.createElement("div");
    let move: (view: CameraView) => void = () => {};
    const view = { x: 0, y: 0, s: 1 };
    const ref = { current: {
      view: () => view,
      target: () => view,
      focus: vi.fn(),
      subscribe(listener: typeof move) {
        move = listener;
        listener(view);
        return () => {};
      },
    } };
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(96);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(22);
    const { container } = render(<PinChips stage={ref} town={{ current: town }} selectedId={null} phone width={375} height={667}
      items={[
        { id: "home", label: "Apartamento", x: 160, y: 250 },
        { id: "banco", label: "Banco", x: 480, y: 260 },
      ]}
    />);
    const visible = () => [...container.querySelectorAll("[data-placed]")].map((el) => el.textContent);
    expect(visible()).toEqual(["Apartamento"]);
    move({ ...view, x: -220 });
    expect(visible()).toEqual(["Banco"]);
    expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("mini-mapa", () => {
  function fakeStage(view: CameraView) {
    const focus = vi.fn();
    const handle: MapStageHandle = {
      view: () => view,
      target: () => view,
      focus,
      subscribe: (l) => {
        l(view);
        return () => {};
      },
    };
    return { ref: { current: handle }, focus };
  }

  it("mostra a área visível e um ponto por jogador com a cor dele", () => {
    const { ref } = fakeStage({ x: -279, y: 0, s: 844 / 941 });
    const players = [0, 1, 2, 3].map((i) => ({ index: i, name: `J${i}`, placeId: i < 2 ? "home" : "mercado", self: i === 0 }));
    render(<MiniMap stage={ref} players={players} width={390} height={844} />);
    const dots = [...document.querySelectorAll<SVGCircleElement>("[data-player]")];
    expect(dots.map((d) => d.getAttribute("fill"))).toEqual(MINIMAP.playerColors.slice(0, 4));
    expect(dots.map((d) => Number(d.getAttribute("r")) * 2)).toEqual([5, 5, 5, 5]);
    // dois no mesmo lugar ficam lado a lado
    expect(dots[0].getAttribute("cx")).not.toBe(dots[1].getAttribute("cx"));
    const visor = document.querySelectorAll(".town-minimap-map rect[stroke]");
    const width = Number(visor[0].getAttribute("width"));
    // 390 px de tela a 0,897 = 435 px do mapa = 25 px no mini-mapa (menos a borda)
    expect(width).toBeCloseTo((390 / (844 / 941)) * (96 / 1672) - 2, 0);
  });

  it("tocar leva a câmera até o ponto tocado", () => {
    const { ref, focus } = fakeStage({ x: 0, y: 0, s: 1 });
    render(<MiniMap stage={ref} players={[]} width={390} height={844} />);
    const area = document.querySelector(".town-minimap-map > rect")!;
    vi.spyOn(area, "getBoundingClientRect").mockReturnValue({ left: 10, top: 700, width: 96, height: 54, right: 106, bottom: 754, x: 10, y: 700, toJSON() {} } as DOMRect);
    fireEvent.click(document.querySelector(".town-minimap")!, { clientX: 10 + 48, clientY: 700 + 27 });
    expect(focus).toHaveBeenCalledTimes(1);
    const [x, y, opts] = focus.mock.calls[0];
    expect(x).toBeCloseTo(836);
    expect(y).toBeCloseTo(470.5);
    expect(opts).toEqual({ animate: true });
  });
});
