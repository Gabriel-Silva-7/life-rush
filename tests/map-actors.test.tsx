// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { createRef } from "react";
import { readFileSync } from "node:fs";
import {
  MAX_PEDESTRIANS,
  PAWN_ANCHOR,
  PAWN_COLORS,
  PAWN_SIZE,
  PAWN_STEP,
  PEDESTRIAN_FRAME,
  behindLot,
  PEDESTRIANS,
  TRAFFIC,
  TRAFFIC_SPEED,
  ambientPlan,
  facingOf,
  footZ,
  headingAt,
  leaderOf,
  makeRoute,
  orderBadges,
  pawnColorOf,
  pawnMarkup,
  pawnState,
  pedestrianAt,
  pointAt,
  spreadPawns,
  trafficAt,
  vehicleArt,
} from "../viewkit/actors";
import { FrameLoop } from "../viewkit/frameLoop";
import type { FrameScheduler, MapQuality } from "../viewkit/frameLoop";
import { QUALITY, SPRITES, spriteBox } from "../viewkit/mapStage";
import { buildStreetGraph } from "../viewkit/streets";
import { MINIMAP, destinations, doorPoint } from "../viewkit/town";
import { AmbientActors, Pawn, VehicleActor } from "../views/town/Actors";
import type { VehicleHandle } from "../views/town/Actors";
import type { MapRuntime } from "../views/town/MapStage";
import TownView from "../views/town/TownView";
import { destinationsFor } from "../viewkit";
import { viewFor } from "../rules";
import { fresh } from "./helpers";
import town from "../content/town.json";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Agendador de mentira: os quadros só andam quando o teste manda. */
function fakeScheduler() {
  let hidden = false;
  let next = 1;
  const queue = new Map<number, (now: number) => void>();
  const scheduler: FrameScheduler = {
    request: (cb) => {
      const id = next++;
      queue.set(id, cb);
      return id;
    },
    cancel: (id) => queue.delete(id),
    hidden: () => hidden,
  };
  return {
    scheduler,
    pending: () => queue.size,
    setHidden(h: boolean) {
      hidden = h;
    },
    frame(now: number) {
      const cbs = [...queue.values()];
      queue.clear();
      for (const cb of cbs) cb(now);
    },
  };
}

const runtimeOf = (quality: MapQuality, reducedMotion: boolean, scheduler = fakeScheduler()) => ({
  fake: scheduler,
  runtime: { loop: new FrameLoop(scheduler.scheduler), quality, reducedMotion } satisfies MapRuntime,
});

describe("vistas dos veículos", () => {
  it("escolhe a vista e o espelho pelas 4 direções da tela", () => {
    expect(facingOf(-1, 0.5)).toEqual({ view: "sw", mirror: false }); // descendo à esquerda: de frente
    expect(facingOf(1, 0.5)).toEqual({ view: "sw", mirror: true }); // descendo à direita: espelho
    expect(facingOf(-1, -0.5)).toEqual({ view: "nw", mirror: false }); // subindo à esquerda: de costas
    expect(facingOf(1, -0.5)).toEqual({ view: "nw", mirror: true }); // subindo à direita: espelho
  });

  it("na quase horizontal ou vertical mantém a metade que não dá para decidir (nada pisca)", () => {
    const prev = { view: "nw", mirror: true } as const;
    expect(facingOf(-1, 0.05, prev)).toEqual({ view: "nw", mirror: false });
    expect(facingOf(0.05, 1, prev)).toEqual({ view: "sw", mirror: true });
    expect(facingOf(0, 0, prev)).toBe(prev);
  });

  it("tamanhos pela largura do town.json e âncora de cada arquivo", () => {
    const bus = vehicleArt("bus", "sw");
    expect(bus.file).toBe("ator-onibus-sw");
    expect(bus.size[0]).toBe(town.vehicles.bus.width);
    expect(bus.size[1]).toBeCloseTo(74.2, 1);
    expect(bus.anchor).toEqual([0.5, 0.658]);
    const car = vehicleArt("car", "nw");
    expect(car.size[0]).toBe(town.vehicles.car.width);
    expect(car.anchor).toEqual([0.5, 0.618]);
    expect(vehicleArt("taxi", "sw").size[0]).toBe(town.vehicles.car.width);
  });

  it("no DOM: as duas vistas carregadas, só a da direção aparece, e o pé não pula na troca", () => {
    const ref = createRef<VehicleHandle>();
    render(<VehicleActor ref={ref} kind="bus" />);
    const el = document.querySelector<HTMLElement>(".actor-vehicle")!;
    expect([...el.querySelectorAll("[data-art]")].map((n) => n.getAttribute("data-art"))).toEqual(["ator-onibus-sw", "ator-onibus-nw"]);
    const cases = [
      [-1, 0.5, "sw", "false"],
      [1, 0.5, "sw", "true"],
      [-1, -0.5, "nw", "false"],
      [1, -0.5, "nw", "true"],
    ] as const;
    for (const [dx, dy, view, mirror] of cases) {
      act(() => ref.current!.setPose(400, 300, dx, dy));
      expect(el.getAttribute("data-view")).toBe(view);
      expect(el.getAttribute("data-mirror")).toBe(mirror);
      // Trocar de vista não muda o pé: o transform é só a posição.
      expect(el.style.transform).toBe("translate3d(400.00px, 300.00px, 0)");
      expect(el.style.zIndex).toBe(String(footZ(300)));
    }
    // O espelho é em torno da âncora (centro em x).
    const view = el.querySelector<HTMLElement>("[data-view-art='sw']")!;
    expect(view.style.transformOrigin).toBe("50% 65.8%");
    expect(el.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("rotas do trânsito e dos pedestres", () => {
  const graph = buildStreetGraph(town.nodes as unknown as Record<string, readonly [number, number]>, town.edges as unknown as [string, string][]);
  const onStreet = (x: number, y: number) => [...graph.points.values()].some(([px, py]) => Math.hypot(px - x, py - y) <= 1.5);

  it("cada vértice das rotas está sobre a rede de ruas do mapa", () => {
    for (const r of [...TRAFFIC, ...PEDESTRIANS]) for (const p of r.route.points) expect(onStreet(p.x, p.y), `${r.id} (${p.x}, ${p.y})`).toBe(true);
  });

  it("tem ônibus e carro no trânsito, e 6 a 10 pedestres", () => {
    expect(TRAFFIC.map((t) => t.kind)).toEqual(expect.arrayContaining(["bus", "car"]));
    expect(PEDESTRIANS.length).toBeGreaterThanOrEqual(6);
    expect(PEDESTRIANS.length).toBeLessThanOrEqual(MAX_PEDESTRIANS);
  });

  it("nenhum ator passa atrás de um lote (a camada de lotes fica embaixo da de atores)", () => {
    // Um ator com o pé acima do pé do lote e a caixa sobre a dele apareceria por cima do lote: as rotas e as portas
    // ficam fora disso (folga de 6 px nas bordas da caixa do lote, que tem margem transparente).
    const lots = SPRITES.filter((s) => s.layer === "lotes").map((s) => ({ id: s.id, foot: s.y, ...spriteBox(s) }));
    const found = new Set<string>();
    const behind = (who: string, x: number, y: number, size: readonly [number, number], anchor: readonly [number, number]) => {
      const left = x - anchor[0] * size[0];
      const top = y - anchor[1] * size[1];
      for (const l of lots) {
        const overlaps = left < l.left + l.width - 6 && left + size[0] > l.left + 6 && top < l.top + l.height - 6 && top + size[1] > l.top + 6;
        if (overlaps && y < l.foot) found.add(`${who} atrás de ${l.id}`);
      }
    };
    for (const t of TRAFFIC) {
      for (let ms = 0; ms < (t.route.length / TRAFFIC_SPEED) * 1000; ms += 100) {
        const pose = trafficAt(t, ms);
        if (pose.opacity === 0) continue;
        const art = vehicleArt(t.kind, pose.facing.view);
        behind(t.id, pose.x, pose.y, art.size, art.anchor);
      }
    }
    for (const p of PEDESTRIANS) {
      for (let ms = 0; ms < (p.route.length / 18) * 2000; ms += 250) {
        const at = pedestrianAt(p, ms);
        behind(p.id, at.x, at.y, PEDESTRIAN_FRAME.size, PEDESTRIAN_FRAME.anchor);
      }
    }
    for (const d of destinations) {
      const door = doorPoint(d.id);
      // De 1 a 4 peões na fila da porta, do jeito que o mapa os põe.
      for (let n = 1; n <= 4; n++) {
        const queue = spreadPawns(Array.from({ length: n }, (_, index) => ({ index, ...door })));
        for (const q of queue) behind(`peão ${q.index + 1} de ${n} em ${d.id}`, q.x, q.y, PAWN_SIZE, PAWN_ANCHOR);
      }
    }
    expect([...found]).toEqual([]);
  });

  it("os veículos não passam atrás dos prédios altos (torre, cinema, centro cultural, terminal)", () => {
    const tall = destinations.filter((d) => ["home", "cobertura", "cinema", "centro_cultural", "terminal"].includes(d.id));
    for (const t of TRAFFIC) {
      for (let ms = 0; ms < (t.route.length / TRAFFIC_SPEED) * 1000; ms += 100) {
        const pose = trafficAt(t, ms);
        const art = vehicleArt(t.kind, pose.facing.view);
        const left = pose.x - art.anchor[0] * art.size[0];
        const top = pose.y - art.anchor[1] * art.size[1];
        for (const d of tall) {
          const [x0, y0, x1, y1] = d.rect;
          const overlaps = left < x1 && left + art.size[0] > x0 && top < y1 && top + art.size[1] > y0;
          expect(overlaps && pose.y < y1, `${t.id} atrás de ${d.id} em (${pose.x.toFixed(0)}, ${pose.y.toFixed(0)})`).toBe(false);
        }
      }
    }
  });

  it("o veículo anda a velocidade constante (~90 px/s), aparece no começo e some no fim", () => {
    const t = TRAFFIC[0];
    const loopMs = (t.route.length / TRAFFIC_SPEED) * 1000;
    const start = (1 - t.offset) * loopMs; // fase 0: começo da rota
    expect(trafficAt(t, start).opacity).toBe(0);
    expect(trafficAt(t, start + 1000).opacity).toBe(1);
    expect(trafficAt(t, start + loopMs - 1).opacity).toBeLessThan(0.05);
    // Num trecho reto, 1 s = ~90 px.
    const route = makeRoute([
      [0, 0],
      [400, 200],
    ]);
    const straight = { id: "reta", kind: "car" as const, lane: 0, offset: 0, route };
    const a = trafficAt(straight, 1000);
    const b = trafficAt(straight, 2000);
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(TRAFFIC_SPEED, 0);
    expect(a.facing).toEqual({ view: "sw", mirror: true });
  });

  it("a mão desloca o veículo para a direita do sentido; o pedestre fica sempre do mesmo lado da rua", () => {
    const route = makeRoute([
      [0, 0],
      [100, 0],
    ]);
    const right = trafficAt({ id: "x", kind: "car", lane: 7, offset: 0.5, route }, 0);
    expect(right.y).toBeCloseTo(7);
    const ped = { id: "p", look: 1, side: -1, offset: 0, route };
    expect(pedestrianAt(ped, 1000, 10, 20).y).toBeCloseTo(-20);
    // Na volta (fase > 0,5), o lado é o mesmo.
    expect(pedestrianAt(ped, 15000, 10, 20).y).toBeCloseTo(-20);
  });

  it("ponto e direção na rota", () => {
    const route = makeRoute([
      [0, 0],
      [100, 0],
      [100, 100],
    ]);
    expect(route.length).toBe(200);
    expect(pointAt(route, 150)).toEqual({ x: 100, y: 50 });
    expect(pointAt(route, 999)).toEqual({ x: 100, y: 100 });
    const h = headingAt(route, 50);
    expect(h.x).toBeCloseTo(1);
  });
});

describe("orçamento de animação e qualidade", () => {
  it("respeita o máximo de elementos animados de cada nível (60 no alto)", () => {
    for (const q of ["alta", "media", "baixa"] as const) {
      const plan = ambientPlan(q, false, 1);
      expect(plan.traffic.length + plan.pedestrians.length + 1).toBeLessThanOrEqual(QUALITY[q].maxElementosAnimados);
    }
    expect(QUALITY.alta.maxElementosAnimados).toBeLessThanOrEqual(60);
  });

  it("qualidade baixa desliga os pedestres; o trânsito segue", () => {
    const plan = ambientPlan("baixa", false);
    expect(plan.pedestrians).toEqual([]);
    expect(plan.traffic.length).toBeGreaterThan(0);
    expect(plan.moving).toBe(true);
    expect(ambientPlan("alta", false).pedestrians.length).toBe(PEDESTRIANS.length);
  });

  it("movimento reduzido: nada anda e os pedestres somem", () => {
    const plan = ambientPlan("alta", true);
    expect(plan.moving).toBe(false);
    expect(plan.pedestrians).toEqual([]);
  });
});

describe("ambiente no DOM (loop único)", () => {
  it("alta: trânsito e pedestres num único inscrito do loop, só com transform e opacidade", () => {
    const { fake, runtime } = runtimeOf("alta", false);
    render(<AmbientActors runtime={runtime} />);
    expect(document.querySelectorAll(".actor-traffic").length).toBe(TRAFFIC.length);
    expect(document.querySelectorAll(".actor-person").length).toBe(PEDESTRIANS.length);
    expect(runtime.loop.size).toBe(1);
    const bus = document.querySelector<HTMLElement>('.actor-traffic[data-vehicle="bus"]')!;
    act(() => fake.frame(1000));
    const before = bus.style.transform;
    act(() => fake.frame(2000));
    expect(bus.style.transform).not.toBe(before);
    for (const el of document.querySelectorAll<HTMLElement>(".town-ambient *")) expect(el.style.filter).toBe("");
    // Pedestres: atores decorativos, quadro a quadro em degraus.
    const person = document.querySelector<HTMLElement>(".actor-person")!;
    expect(person.getAttribute("aria-hidden")).toBe("true");
    expect(person.querySelector<HTMLElement>(".actor-person-strip")!.style.animationDuration).toBe("0.667s");
  });

  it("aba oculta: o loop para e nada anda até voltar", () => {
    const { fake, runtime } = runtimeOf("alta", false);
    render(<AmbientActors runtime={runtime} />);
    expect(runtime.loop.running).toBe(true);
    fake.setHidden(true);
    runtime.loop.visibilityChanged();
    expect(runtime.loop.running).toBe(false);
    expect(fake.pending()).toBe(0);
    fake.setHidden(false);
    runtime.loop.visibilityChanged();
    expect(runtime.loop.running).toBe(true);
  });

  it("qualidade baixa: sem pedestres", () => {
    const { runtime } = runtimeOf("baixa", false);
    render(<AmbientActors runtime={runtime} />);
    expect(document.querySelectorAll(".actor-person").length).toBe(0);
    expect(document.querySelectorAll(".actor-traffic").length).toBeGreaterThan(0);
  });

  it("movimento reduzido: veículos parados, sem pedestres e sem inscrito no loop", () => {
    const { fake, runtime } = runtimeOf("alta", true);
    render(<AmbientActors runtime={runtime} />);
    expect(runtime.loop.size).toBe(0);
    expect(fake.pending()).toBe(0);
    expect(document.querySelectorAll(".actor-person").length).toBe(0);
    const car = document.querySelector<HTMLElement>('.actor-traffic[data-vehicle="car"]')!;
    const still = car.style.transform;
    expect(still).toMatch(/^translate3d\(/);
    act(() => fake.frame(5000));
    expect(car.style.transform).toBe(still);
    expect(document.querySelector(".town-ambient")?.getAttribute("data-moving")).toBe("false");
  });
});

describe("peões", () => {
  it("cores fixas por jogador, na mesma ordem das cores do HUD", () => {
    expect(PAWN_COLORS).toEqual(["terracota", "azul", "mostarda", "salvia"]);
    expect(pawnColorOf(0)).toBe("terracota");
    expect(pawnColorOf(5)).toBe("azul");
    expect(MINIMAP.playerColors.map((c) => c.toUpperCase())).toEqual(["#E89B7A", "#5B7C99", "#F2C14E", "#7BAE7F"]);
  });

  it("tamanho pela altura do peão e pé no centro do anel", () => {
    expect(PAWN_SIZE[1]).toBe(town.pawnHeight);
    expect(PAWN_SIZE[0]).toBeCloseTo(34.2, 1);
    expect(PAWN_ANCHOR[1]).toBeCloseTo(0.89, 2);
  });

  it("estado: bot, automático, caiu, saiu e reconectando", () => {
    expect(pawnState("human")).toBeNull();
    expect(pawnState("bot")).toBe("bot");
    expect(pawnState("human", "auto")).toBe("bot");
    expect(pawnState("human", "away")).toBe("offline");
    expect(pawnState("human", "left")).toBe("offline");
    expect(pawnState("human", null, true)).toBe("reconectando");
  });

  it("o SVG vai inline sem id repetido nem título; os estados viram data-part", () => {
    const raw = readFileSync("src/assets/town/atores/peoes/peao-azul.svg", "utf8");
    const html = pawnMarkup(raw);
    expect(html).not.toMatch(/\sid="/);
    expect(html).not.toMatch(/<title>/);
    for (const part of ["bot", "offline", "reconectando", "anel", "sombra"]) expect(html).toContain(`data-part="${part}"`);
    expect(html.startsWith('<svg aria-hidden="true" focusable="false"')).toBe(true);
  });

  it("líder só sem empate; ordem só na última semana", () => {
    expect(leaderOf([{ index: 0, score: 10 }])).toBeNull();
    expect(leaderOf([{ index: 0, score: 10 }, { index: 1, score: 12 }])).toBe(1);
    expect(leaderOf([{ index: 0, score: 12 }, { index: 1, score: 12 }])).toBeNull();
    expect(orderBadges({ week: 3, weeks: 8, phase: "playing", order: [2, 0, 1] }).size).toBe(0);
    expect([...orderBadges({ week: 8, weeks: 8, phase: "playing", order: [2, 0, 1] })]).toEqual([
      [2, 1],
      [0, 2],
      [1, 3],
    ]);
    expect(orderBadges({ week: 8, weeks: 8, phase: "ended", order: [2, 0, 1] }).size).toBe(0);
  });

  it("peões na mesma porta fazem fila a partir dela, para a direita, ou para a esquerda se a direita fica atrás de um lote", () => {
    const spread = spreadPawns([
      { index: 1, x: 100, y: 50 },
      { index: 0, x: 100, y: 50 },
      { index: 2, x: 300, y: 50 },
    ]);
    expect(spread.map((p) => [p.x, p.y])).toEqual([
      [100 + PAWN_STEP[0], 50 + PAWN_STEP[1]],
      [100, 50],
      [300, 50],
    ]);
    // Com um lote logo à direita da porta, a fila vai para a esquerda.
    const lot = { id: "lote", layer: "lotes" as const, file: "x", x: 150, y: 120, anchor: [0.5, 0.93] as const, size: [60, 90] as const };
    const left = spreadPawns(
      [
        { index: 0, x: 100, y: 50 },
        { index: 1, x: 100, y: 50 },
      ],
      [lot],
    );
    expect(left.map((p) => p.x)).toEqual([100, 100 - PAWN_STEP[0]]);
    expect(behindLot(100 + PAWN_STEP[0], 50, PAWN_SIZE, PAWN_ANCHOR, [lot])).toBe("lote");
    expect(behindLot(100, 50, PAWN_SIZE, PAWN_ANCHOR, [lot])).toBeNull();
  });

  it("no DOM: estado, coroa, ordem, nome em HTML e rótulo de quem joga", () => {
    render(
      <>
        <Pawn index={0} color="terracota" x={100} y={200} self name="Ana" showName crown order={2} />
        <Pawn index={1} color="azul" x={150} y={210} name="Bot Zen" showName state="bot" />
        <Pawn index={2} color="mostarda" x={150} y={220} name="Caio" state="offline" />
      </>,
    );
    const [self, bot, away] = [...document.querySelectorAll<HTMLElement>(".actor-pawn")];
    expect(self.getAttribute("role")).toBe("img");
    expect(self.getAttribute("aria-label")).toBe("Ana, aqui");
    expect(self.querySelector('[data-badge="lider"]')).not.toBeNull();
    expect(self.querySelector('[data-badge="ordem-2"]')).not.toBeNull();
    expect(self.querySelector(".actor-name")?.textContent).toBe("Ana");
    expect(self.querySelector("[data-part='anel']")).not.toBeNull();
    expect(bot.getAttribute("aria-hidden")).toBe("true");
    expect(bot.getAttribute("data-state")).toBe("bot");
    expect(bot.querySelector(".actor-name")?.textContent).toBe("Bot Zenbot");
    expect(away.getAttribute("data-state")).toBe("offline");
    expect(away.querySelector(".actor-name")).toBeNull();
    // Ordem pelo y do pé (em degraus: o z-index não muda a cada quadro).
    expect([self, bot, away].map((p) => Number(p.style.zIndex))).toEqual([footZ(200), footZ(210), footZ(220)]);
    expect(footZ(200)).toBeLessThan(footZ(210));
    expect(footZ(201)).toBe(footZ(200));
  });
});

describe("peões no mapa da partida", () => {
  const view = viewFor(fresh(1), 0);
  const props = { state: view, events: [], destinations: destinationsFor(view), dispatch: () => undefined, walk: null, outfit: "a" as const };

  it("um peão por jogador, na porta de cada um, com a cor da mesa; sem nomes fora do online", () => {
    render(<TownView {...props} />);
    const pawns = [...document.querySelectorAll<HTMLElement>(".actor-pawn")];
    expect(pawns.map((p) => p.getAttribute("data-color"))).toEqual(["terracota", "azul", "mostarda", "salvia"]);
    expect(pawns.map((p) => p.getAttribute("data-state"))).toEqual([null, "bot", "bot", "bot"]);
    expect(document.querySelector(".actor-name")).toBeNull();
    expect(document.querySelectorAll(".actor-traffic").length).toBe(TRAFFIC.length);
  });

  it("online: quem caiu fica com o Zz, quem está no automático vira bot, e os nomes aparecem em HTML", () => {
    const presence = (i: number) => (i === 1 ? "away" : i === 2 ? "auto" : null) as "away" | "auto" | null;
    render(<TownView {...props} presence={presence} />);
    const pawns = [...document.querySelectorAll<HTMLElement>(".actor-pawn")];
    expect(pawns[1].getAttribute("data-state")).toBe("offline");
    expect(pawns[2].getAttribute("data-state")).toBe("bot");
    expect(pawns.map((p) => p.querySelector(".actor-name") !== null)).toEqual([true, true, true, true]);
  });

  it("movimento reduzido: sem pedestres e o trânsito parado", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: /reduce/.test(query), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));
    render(<TownView {...props} />);
    expect(document.querySelectorAll(".actor-person").length).toBe(0);
    expect(document.querySelector(".town-ambient")?.getAttribute("data-moving")).toBe("false");
  });
});
