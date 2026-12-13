// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import manifest from "../content/character-art.json";
import copy from "../content/venue-dialogue.json";
import { places, step, viewFor } from "../rules";
import type { GameEvent } from "../rules";
import { StageCounter } from "../views/town/PlaceHud";
import { PlaceMenu } from "../views/town/PlaceMenu";
import { portraitFile } from "../views/town/Portrait";
import { at, fresh } from "./helpers";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const menu = (state: ReturnType<typeof viewFor>, events: readonly GameEvent[] = [], dispatch = vi.fn()) => (
  <PlaceMenu state={state} events={events} dispatch={dispatch} onClose={vi.fn()} />
);
const character = () => document.querySelector<HTMLElement>(".pm-character")!;
const speech = () => document.querySelector<HTMLElement>(".pm-speech")!;
const gesture = () => character().querySelector<HTMLElement>(".pm-character-pose")!;

describe("palco do local", () => {
  it("os locais têm palco e reação, inclusive quando a visita não tem ações", () => {
    for (const place of places) {
      const { unmount } = render(menu(viewFor(at(fresh(1), place.id, { portraitId: "02" }), 0)));
      expect(screen.getByRole("dialog").querySelector(".pm-art")?.contains(character())).toBe(true);
      expect(character().dataset.mood).toBe("neutro");
      expect(character().querySelector('.portrait[data-portrait="02"]')).toBeTruthy();
      expect(speech().textContent).toBeTruthy();
      unmount();
    }
  });

  it("comer troca a pose, avança o relógio e deixa os recursos reais acessíveis durante o retorno", () => {
    const initial = at(fresh(1), "fastfood", { portraitId: "01" });
    const { rerender } = render(menu(viewFor(initial, 0)));
    const spent = () => document.querySelector('.pm-clock [data-slice="spent"]');
    expect(spent()).toBeNull();
    expect(character().querySelector(".pm-bust img")?.getAttribute("src")).toBe(portraitFile("retrato-01--neutro-g.webp"));
    expect(speech().dataset.speaker).toBe("attendant");
    const result = step(initial, { type: "DoAction", actionId: "eat_fast", placeId: "fastfood" });
    rerender(menu(viewFor(result.state, 0), result.events));
    expect(character().dataset.mood).toBe("feliz");
    expect(character().querySelector(".pm-bust img")?.getAttribute("src")).toBe(portraitFile("retrato-01--feliz-g.webp"));
    expect(gesture().dataset.gesture).toBe("bite");
    expect(copy.places.fastfood.eat).toContain(speech().textContent);
    expect(spent()?.getAttribute("data-hours")).toBe(String(initial.players[0].hours - result.state.players[0].hours));
    expect(document.querySelector(".pm-clock [role=img]")?.getAttribute("aria-label")).not.toMatch(/\d/);
    const money = document.querySelector('.pm-wallet [data-wallet="cash"] .sr-only');
    expect(money?.textContent).toBe(`$${result.state.players[0].cash}`);
    fireEvent.animationEnd(gesture());
    expect(character().dataset.mood).toBe("neutro");
  });

  it("uma recusa já conhecida não despacha e duas tentativas seguidas mudam a fala", () => {
    const state = viewFor(at(fresh(1), "fastfood", { cash: 0, portraitId: "01" }), 0);
    const dispatch = vi.fn();
    render(menu(state, [], dispatch));
    const action = within(screen.getByRole("dialog")).getByRole("button", { name: "Comer no balcão, $9" });
    fireEvent.click(action);
    const first = speech().textContent;
    expect(copy.lines.money).toContain(first);
    expect(character().dataset.mood).toBe("preocupado");
    expect(gesture().dataset.gesture).toBe("wince");
    fireEvent.click(action);
    expect(copy.lines.money).toContain(speech().textContent);
    expect(speech().textContent).not.toBe(first);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("uma ação recusada por falta de tempo mostra bocejo, inclusive no retrato sem busto", () => {
    const initial = at(fresh(1), "universidade", { portraitId: "02" }, 1);
    const { rerender } = render(menu(viewFor(initial, 0)));
    const result = step(initial, { type: "DoAction", actionId: "study", placeId: "universidade" });
    rerender(menu(viewFor(result.state, 0), result.events));
    expect(copy.lines.time).toContain(speech().textContent);
    expect(character().dataset.mood).toBe("cansado");
    expect(gesture().dataset.gesture).toBe("yawn");
    expect(gesture().querySelector(".pm-emote")?.textContent).toBe("Zz");
  });

  it.each([
    { portraitId: "01", jobId: null, file: "retrato-01--neutro-g.webp" },
    { portraitId: "01", jobId: "atendente", file: "retrato-01--neutro-g.webp" },
    { portraitId: "01", jobId: "instrutor", file: "retrato-01--neutro--social-g.webp" },
    { portraitId: "01", jobId: "produtor", file: "retrato-01--neutro--social-g.webp" },
    { portraitId: "02", jobId: "produtor", file: "retrato-02-g.webp" },
  ])("exibe $file para o retrato $portraitId com emprego $jobId", ({ portraitId, jobId, file }) => {
    const state = at(fresh(), "home", { portraitId, job: jobId ? { jobId, xp: 6, promoted: true } : null });
    render(menu(viewFor(state, 0)));
    expect(character().querySelector("img")?.getAttribute("src")).toBe(portraitFile(file));
  });

  it("ao conseguir um emprego de nível 2, troca o busto e adianta os quatro humores do traje", () => {
    const request = vi.spyOn(HTMLImageElement.prototype, "src", "set");
    const initial = at(fresh(), "agencia", { portraitId: "01", education: 20 });
    const { rerender } = render(menu(viewFor(initial, 0)));
    request.mockClear();
    const result = step(initial, { type: "DoAction", placeId: "agencia", actionId: "apply_job", params: { jobId: "instrutor" } });
    expect(result.state.players[0].job?.jobId).toBe("instrutor");
    rerender(menu(viewFor(result.state, 0), result.events));
    expect(character().querySelector("img")?.getAttribute("src")).toMatch(/--social-g\.webp$/);
    const busts = request.mock.calls.flat().filter((url) => url.includes("/retratos/") && url.endsWith(".avif")).sort();
    expect(busts).toEqual(Object.values(manifest.moods["01"]).map((base) =>
      portraitFile(`${base}--social-g${window.devicePixelRatio > 1 ? "@2x" : ""}.avif`),
    ).sort());
  });

  it("o contador percorre a diferença e o leitor de tela já recebe o valor final", () => {
    const queue: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => queue.push(callback));
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    vi.spyOn(performance, "now").mockReturnValue(0);
    const { container, rerender } = render(<StageCounter value={120} prefix="$" />);
    const shown = () => container.querySelector(".pm-count")?.textContent;
    rerender(<StageCounter value={90} prefix="$" />);
    expect(shown()).toBe("$120");
    expect(container.querySelector(".sr-only")?.textContent).toBe("$90");
    act(() => queue.shift()?.(675));
    expect(shown()).toBe("$105");
    act(() => queue.shift()?.(1000));
    expect(shown()).toBe("$90");
    expect(queue).toHaveLength(0);
  });

  it("cada pose do manifesto tem as duas densidades e os dois formatos em P e G", () => {
    expect(manifest.social.slice().sort()).toEqual(["01", "03", "04", "05", "06", "10"]);
    for (const id of manifest.social) expect(manifest.moods).toHaveProperty(id);
    for (const [id, poses] of Object.entries(manifest.moods)) {
      expect(Object.keys(poses).sort()).toEqual(["cansado", "feliz", "neutro", "preocupado"]);
      const bases = Object.values(poses);
      if (manifest.social.includes(id)) bases.push(...bases.map((base) => `${base}--social`));
      for (const base of bases) {
        for (const size of ["p", "p@2x", "g", "g@2x"]) {
          for (const ext of ["avif", "webp"]) {
            const file = `${base}-${size}.${ext}`;
            expect(portraitFile(file), file).toBeTruthy();
          }
        }
      }
    }
  });
});
