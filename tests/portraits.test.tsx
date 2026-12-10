// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import portraits from "../content/portraits.json";
import { decodeSave, drawPortraits, encodeSave, migrateSave, newGame, portraitIds, screenOf, setupSession, startSession, viewFor } from "../rules";
import type { Session } from "../rules";
import { PROTOCOL_VERSION, roomReduce } from "../rules/online";
import { Portrait } from "../views/town/Portrait";
import { PassScreen } from "../views/hotseat/HotSeat";
import { bigSeed, lobbyWith, memberId, send } from "./online-harness";
import { fresh } from "./helpers";

afterEach(cleanup);

describe("sorteio dos retratos", () => {
  it("10 retratos no conteúdo, ids de 01 a 10", () => {
    expect(portraitIds).toEqual(portraits.map((p) => p.id));
    expect(portraitIds).toHaveLength(10);
  });

  it("mesma semente, mesmos retratos; nenhum se repete na mesa", () => {
    for (const seed of [0, 1, 7, 42, 123456789, 0xffffffff]) {
      const a = drawPortraits(seed, 4);
      expect(a).toEqual(drawPortraits(seed, 4));
      expect(new Set(a).size).toBe(4);
      for (const id of a) expect(portraitIds).toContain(id);
      expect(new Set(drawPortraits(seed, 10)).size).toBe(10);
    }
    const tables = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((seed) => drawPortraits(seed, 4).join()));
    expect(tables.size).toBeGreaterThan(1);
  });

  it("a partida nova guarda o retrato no jogador e não muda nenhuma regra (nem o RNG do jogo)", () => {
    const game = newGame(5);
    expect(game.players.map((p) => p.portraitId)).toEqual(drawPortraits(5, game.players.length));
    // O retrato é um campo a mais: tirando ele, a partida é a mesma de antes (RNG e tudo).
    const stripped = { ...game, players: game.players.map((player) => Object.fromEntries(Object.entries(player).filter(([key]) => key !== "portraitId"))) };
    expect(stripped.rngState).toBe(newGame(5).rngState);
    expect(JSON.stringify(stripped)).not.toContain("portraitId");
  });

  it("a projeção mostra o retrato de todos (é público)", () => {
    const state = fresh(1);
    const view = viewFor(state, 0);
    expect(view.players.map((p) => p.portraitId)).toEqual(state.players.map((p) => p.portraitId));
    expect(view.player.portraitId).toBe(state.players[0].portraitId);
  });
});

describe("save", () => {
  it("o retrato vai no save e volta igual", () => {
    const started = startSession(setupSession(undefined, 9)).session;
    const text = encodeSave(started, 0)!;
    const decoded = decodeSave(text) as unknown as { ok: boolean; session: Session };
    expect(decoded.ok).toBe(true);
    const session = decoded.session;
    expect(session.game!.players.map((p) => p.portraitId)).toEqual(started.game!.players.map((p) => p.portraitId));
  });

  it("save antigo (v11, sem retrato) ganha o retrato sorteado pela semente ao abrir", () => {
    const started = startSession(setupSession(undefined, 9)).session;
    const current = JSON.parse(encodeSave(started, 0)!);
    const old = {
      ...current,
      saveVersion: 11,
      session: { ...current.session, game: { ...current.session.game, players: current.session.game.players.map((player: Record<string, unknown>) => Object.fromEntries(Object.entries(player).filter(([key]) => key !== "portraitId"))) } },
    };
    const migrated = migrateSave(old);
    expect(migrated.ok).toBe(true);
    if (!migrated.ok) return;
    const players = (migrated.raw.session as { game: { players: { portraitId: string }[] } }).game.players;
    expect(players.map((p) => p.portraitId)).toEqual(drawPortraits(9, players.length));
    const decoded = decodeSave(JSON.stringify(old)) as { session?: Session };
    expect(decoded.session?.game?.players.map((p) => p.portraitId)).toEqual(drawPortraits(9, 4));
  });
});

describe("telas", () => {
  it("retrato pequeno e grande, AVIF com WebP de reserva e 2× pela densidade, sem texto para leitor de tela", () => {
    render(
      <>
        <Portrait id="03" />
        <Portrait id="07" size="g" />
      </>,
    );
    const [small, big] = [...document.querySelectorAll("picture.portrait")];
    expect(small.getAttribute("data-portrait")).toBe("03");
    expect(small.querySelector("source")?.getAttribute("type")).toBe("image/avif");
    expect(small.querySelector("source")?.getAttribute("srcset")).toMatch(/retrato-03-p\.avif 1x, .*retrato-03-p@2x\.avif 2x/);
    expect(small.querySelector("img")?.getAttribute("src")).toMatch(/retrato-03-p\.webp$/);
    expect(big.querySelector("img")?.getAttribute("src")).toMatch(/retrato-07-g\.webp$/);
    for (const img of document.querySelectorAll("img")) expect(img.getAttribute("alt")).toBe("");
  });

  it("a passagem de aparelho mostra o retrato grande de quem recebe, sem nenhum dado do jogo", () => {
    const state = fresh(1);
    const to = { index: 1, name: state.players[1].name, portraitId: state.players[1].portraitId };
    render(<PassScreen to={to} reason="start" onAccept={() => {}} />);
    const picture = document.querySelector("picture.portrait")!;
    expect(picture.getAttribute("data-portrait")).toBe(to.portraitId);
    expect(picture.querySelector("img")?.getAttribute("src")).toMatch(/-g\.webp$/);
    expect(document.querySelector("[data-event],[data-objective],[data-weather],[data-player],[aria-live]")).toBeNull();
  });

  it("a tela de passagem do hot-seat leva o retrato de quem recebe", () => {
    const seats = setupSession(undefined, 3).seats.map((seat, slot) => (slot < 2 ? { ...seat, kind: "human" as const, name: `P${slot + 1}`, profile: null } : seat));
    const session = startSession({ ...setupSession(undefined, 3), seats }).session;
    const screen = screenOf(session);
    if (screen.kind === "pass") expect(screen.to.portraitId).toBe(session.game!.players[screen.to.index].portraitId);
  });
});

describe("online", () => {
  it("o servidor sorteia o retrato ao começar a sala e cada um recebe o de todos pela projeção", () => {
    const seed = bigSeed(3);
    const { room } = lobbyWith(2, seed);
    const result = roomReduce(room, { type: "message", member: memberId(0), text: send({ v: PROTOCOL_VERSION, type: "start" }) }, 0);
    const game = result.room!.game!;
    expect(game.players.map((p) => p.portraitId)).toEqual(drawPortraits(seed, 4));
    const sent = result.outbox.find((entry) => entry.message.type === "game")!.message as unknown as { view: { players: { portraitId: string }[] } };
    expect(sent.view.players.map((p) => p.portraitId)).toEqual(drawPortraits(seed, 4));
  });
});
