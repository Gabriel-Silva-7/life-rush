// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { step, viewFor } from "../rules";
import { destinationsFor } from "../viewkit";
import { weekSpoken } from "../viewkit/hours";
import { PlaceMenu } from "../views/town/PlaceMenu";
import { TownHud } from "../views/town/TownHud";
import TownView from "../views/town/TownView";
import { WeekClock } from "../views/town/WeekClock";
import { at, fresh, housing, patch } from "./helpers";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function buyCat() {
  const state = at(fresh(), "shopping", { cash: 500 });
  return step(state, { type: "DoAction", placeId: "shopping", actionId: "buy_pet_gato" }).state;
}

it("o peão usa o emprego do jogador da vez e o retrato do HUD continua redondo", () => {
  const first = patch(fresh(), { portraitId: "01", job: { jobId: "monitor", xp: 0, promoted: false } }, 0);
  const game = patch(first, { portraitId: "03", job: { jobId: "repositor", xp: 0, promoted: false } }, 1);
  const map = (viewer: number) => {
    const state = viewFor(game, viewer);
    return <>
      <TownHud state={state} outfit="a" cost={null} />
      <TownView state={state} destinations={destinationsFor(state)} events={[]} dispatch={vi.fn()} walk={null} outfit="a" />
    </>;
  };
  const { container, rerender } = render(map(0));
  const face = () => container.querySelector(".actor-pawn-face img")?.getAttribute("src");
  const hud = () => container.querySelector(".hud-who .hud-portrait img")?.getAttribute("src");
  expect(face()).toMatch(/retrato-01--neutro--social-p\.webp$/);
  expect(hud()).toMatch(/retrato-01-p\.webp$/);
  rerender(map(1));
  expect(face()).toMatch(/retrato-03--neutro-p\.webp$/);
  expect(hud()).toMatch(/retrato-03-p\.webp$/);
});

describe("pet junto do jogador", () => {
  it("o HUD e o peão mostram o pet e o peão o leva pelo mesmo caminho", () => {
    const original = viewFor(fresh(), 0);
    const withCat = buyCat();
    const before = viewFor(withCat, 0);
    const after = viewFor(at(withCat, "home"), 0);
    const map = (state: typeof before, walk: Parameters<typeof TownView>[0]["walk"] = null) => <>
      <TownHud state={state} outfit="a" cost={null} />
      <TownView state={state} destinations={destinationsFor(state)} events={[]} dispatch={vi.fn()} walk={walk} outfit="a" />
    </>;
    const { container, rerender } = render(map(original));
    expect(container.querySelector("[data-pet]")).toBeNull();

    rerender(map(before));
    const portrait = screen.getByRole("button", { name: /Ficha de .*pet: Gato/ });
    expect(portrait.querySelector('.hud-companion [data-pet="gato"]')).toBeTruthy();
    const pawn = screen.getByRole("img", { name: /aqui, com Gato/ });
    const companion = pawn.querySelector('.actor-pawn-pet[data-pet="gato"]');
    expect(companion).toBeTruthy();
    const origin = pawn.getAttribute("style");
    const walk = { id: 1, from: "shopping", to: "home", startedAt: 0, durationMs: 1000, pausedAt: 500 };

    rerender(map(after, walk));
    const halfway = pawn.getAttribute("style");
    expect(pawn.getAttribute("data-moving")).toBe("true");
    expect(halfway).not.toBe(origin);
    expect(companion?.parentElement).toBe(pawn);

    rerender(map(after));
    expect(pawn.getAttribute("style")).not.toBe(halfway);
    expect(companion?.parentElement).toBe(pawn);
  });

  it("a cena da moradia mantém o pet com texto alternativo", () => {
    render(<PlaceMenu state={viewFor(at(buyCat(), "home"), 0)} events={[]} dispatch={vi.fn()} onClose={vi.fn()} />);
    const scene = screen.getByRole("img", { name: /Gato rajado ergue a cauda/ });
    expect(scene.closest("figure")?.querySelector('.pm-pet[data-pet="gato"]')).toBeTruthy();
  });
});

describe("antes e depois da moradia", () => {
  const region = () => screen.queryByRole("region", { name: "Mudança na moradia" });
  const sceneKeys = () => Array.from(region()?.querySelectorAll(".art-picture") ?? [], (el) => el.getAttribute("data-art"));

  it("compara a compra confirmada, permite pular e não repete o evento ao reabrir", () => {
    const start = at(fresh(), "shopping", { cash: 500 });
    const result = step(start, { type: "DoAction", placeId: "shopping", actionId: "buy_fridge" });
    const close = vi.fn();
    const menu = (state: typeof start, events: typeof result.events = []) =>
      <PlaceMenu state={viewFor(state, 0)} events={events} dispatch={vi.fn()} onClose={close} />;
    const { rerender, unmount } = render(menu(start));
    expect(region()).toBeNull();
    rerender(menu(result.state, result.events));
    expect(sceneKeys()).toEqual(["interior/home", "interior/home--geladeira"]);
    const skip = within(region()!).getByRole("button", { name: "Pular" });
    act(() => skip.focus());
    fireEvent.click(skip);
    expect(region()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
    expect(close).not.toHaveBeenCalled();
    unmount();
    render(menu(result.state, result.events));
    expect(region()).toBeNull();
  });

  it("usa a variante da nova moradia e fecha sozinha", () => {
    vi.useFakeTimers();
    const start = at(fresh(), "cobertura", { cash: 500, equipment: { fridge: true, bed: true, luxuryBed: true } });
    const result = step(start, { type: "DoAction", placeId: "cobertura", actionId: "move_nice" });
    const menu = (state: typeof start, events: typeof result.events = []) =>
      <PlaceMenu state={viewFor(state, 0)} events={events} dispatch={vi.fn()} onClose={vi.fn()} />;
    const { rerender } = render(menu(start));
    rerender(menu(result.state, result.events));
    expect(sceneKeys()).toEqual(["interior/home--geladeira-cama", "interior/cobertura--cama-luxuosa"]);
    expect(within(region()!).getByText("Depois · Cobertura")).toBeTruthy();
    act(() => vi.advanceTimersByTime(5000));
    expect(region()).toBeNull();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("ignora a cama comprada antes de mudar para a cobertura", () => {
    const start = at(fresh(), "shopping", { cash: 500, housing: housing("cheap") });
    const result = step(start, { type: "DoAction", placeId: "shopping", actionId: "buy_luxury_bed" });
    expect(result.events).toContainEqual(expect.objectContaining({ type: "ActionDone" }));
    const menu = (state: typeof start, events: typeof result.events = []) =>
      <PlaceMenu state={viewFor(state, 0)} events={events} dispatch={vi.fn()} onClose={vi.fn()} />;
    const { rerender } = render(menu(start));
    rerender(menu(result.state, result.events));
    expect(region()).toBeNull();
  });
});

it("o mostrador circular esvazia no gasto e enche na virada, com o mesmo rótulo em palavras", () => {
  const { rerender } = render(<WeekClock left={21} />);
  const clock = () => screen.getByRole("img", { name: weekSpoken(21, null) });
  const remaining = () => document.querySelector('.week-clock [data-slice="left"]');
  expect(clock().tagName).toBe("svg");
  expect(clock().textContent).toBe("");
  const first = remaining()?.getAttribute("d");
  expect(first).toContain("A41 41");

  rerender(<WeekClock left={0} />);
  expect(remaining()).toBeNull();
  expect(screen.getByRole("img", { name: weekSpoken(0, null) })).toBeTruthy();

  rerender(<WeekClock left={21} />);
  expect(remaining()?.getAttribute("d")).toBe(first);
  expect(clock().getAttribute("aria-label")).not.toMatch(/\d/);
});
