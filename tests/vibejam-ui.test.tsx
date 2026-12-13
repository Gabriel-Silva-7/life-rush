// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import balance from "../content/balance.json";
import { viewFor } from "../rules";
import type { GameState } from "../rules";
import { PROTOCOL_VERSION } from "../rules/online";
import { App } from "../src/App";
import { emptyMatch, matchReduce } from "../viewkit/live";
import { OnlineGame } from "../views/online/OnlineGame";
import { endWeek, fresh, patch } from "./helpers";

const lastWeek = { ...fresh(), week: balance.weeks };
const soloEnd = endWeek(lastWeek);
const hotSeatEnd = endWeek(patch(lastWeek, { kind: "human" }, 1));

function localGame(state = soloEnd) {
  return <App search="?view=null" seed={1} initialState={state} animate={false} />;
}

function onlineGame(game: GameState, seq = 1) {
  const { match } = matchReduce(emptyMatch, {
    kind: "message",
    message: {
      v: PROTOCOL_VERSION, type: "game", reason: "update", seq, you: 0, host: 0,
      view: viewFor(game, 0), clock: null, live: null, catchUp: null, autoTurns: [],
      seats: game.players.map(({ name, kind }) => ({ name, kind, connected: kind === "human" ? true : null, auto: false, left: false })),
    },
  });
  return <OnlineGame code="ABCDEF" match={match!} clockReceivedAt={performance.now()} dispatch={() => undefined} send={() => true} onExit={() => undefined} connection={null} notice={null} search="?view=null" animate={false} />;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("avaliação da VibeJam ao fim da partida", () => {
  it.each([
    ["solo", () => localGame()],
    ["hot-seat", () => localGame(hotSeatEnd)],
    ["online", () => onlineGame(hotSeatEnd)],
  ] as const)("abre uma vez no resultado %s, após 1,5 s", (_, game) => {
    vi.stubEnv("VITE_VIBEJAM_GAME_ID", "jogo-de-teste");
    const openReview = vi.fn();
    vi.stubGlobal("VibeJam", { openReview });
    const { rerender } = render(<StrictMode>{game()}</StrictMode>);
    expect(screen.getByRole("list", { name: "Classificação final" })).toBeTruthy();

    vi.advanceTimersByTime(1_499);
    expect(openReview).not.toHaveBeenCalled();
    rerender(<StrictMode>{game()}</StrictMode>);
    vi.advanceTimersByTime(1);
    expect(openReview).toHaveBeenCalledTimes(1);
    rerender(<StrictMode>{game()}</StrictMode>);
    vi.advanceTimersByTime(3_000);
    expect(openReview).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, "", "  "])("mantém a avaliação desligada com ID %j", (id) => {
    vi.stubEnv("VITE_VIBEJAM_GAME_ID", id);
    const openReview = vi.fn();
    vi.stubGlobal("VibeJam", { openReview });
    render(localGame());
    expect(screen.getByRole("list", { name: "Classificação final" })).toBeTruthy();
    vi.advanceTimersByTime(3_000);
    expect(openReview).not.toHaveBeenCalled();
  });

  it("espera o resultado online e preserva o placar quando o SDK falha", async () => {
    vi.stubEnv("VITE_VIBEJAM_GAME_ID", "jogo-de-teste");
    const openReview = vi.fn().mockRejectedValue(new Error("SDK indisponível"));
    vi.stubGlobal("VibeJam", { openReview });
    const { rerender } = render(onlineGame(lastWeek));
    vi.advanceTimersByTime(3_000);
    expect(openReview).not.toHaveBeenCalled();

    rerender(onlineGame(soloEnd, 2));
    await vi.advanceTimersByTimeAsync(1_500);
    expect(openReview).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog", { name: "Fim de jogo" })).toBeTruthy();
  });

  it("cancela a avaliação pendente ao sair do resultado", () => {
    vi.stubEnv("VITE_VIBEJAM_GAME_ID", "jogo-de-teste");
    const openReview = vi.fn();
    vi.stubGlobal("VibeJam", { openReview });
    render(localGame());
    fireEvent.click(screen.getByRole("button", { name: "Novo jogo" }));
    vi.advanceTimersByTime(3_000);
    expect(openReview).not.toHaveBeenCalled();
  });
});
