import { setTimeout as delay } from "node:timers/promises";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import online from "../../content/online.json" with { type: "json" };
import type { ServerMessage } from "../../rules/online/index.js";
import { activePlayer, away, finishTurn, guestContexts, names, startRoom } from "./online.js";
import { test } from "./restart-api.js";

type GameMessage = Extract<ServerMessage, { type: "game" }>;

function watchRoom(page: Page) {
  let game: GameMessage | undefined;
  let welcome: { game: GameMessage; receivedAt: number } | undefined;
  let restarting = false;
  page.on("websocket", (socket) => {
    if (!socket.url().endsWith("/ws")) return;
    socket.on("framereceived", ({ payload }) => {
      const message = JSON.parse(payload.toString()) as ServerMessage;
      if (message.type === "restarting") restarting = true;
      if (message.type === "game") {
        game = message;
        if (message.reason === "welcome") welcome = { game, receivedAt: Date.now() };
      }
    });
  });
  return { game: () => game, welcome: () => welcome, restarting: () => restarting };
}

const spectator = (page: Page) => page.getByRole("complementary", { name: "Partida ao vivo" });
const timer = (page: Page) => page.getByRole("timer", { name: online.clockText.remaining });

async function displayedSeconds(page: Page) {
  const match = (await timer(page).innerText()).match(/(\d+):(\d{2})/);
  if (!match) throw new Error("O relógio deve exibir minutos e segundos.");
  return Number(match[1]) * 60 + Number(match[2]);
}

test("quatro convidados retomam os lugares, a vez e o relógio após reiniciar a API", async ({ api, browser, baseURL }) => {
  test.setTimeout(120_000);
  const contexts = await guestContexts(browser, baseURL);
  try {
    const pages = await Promise.all(contexts.map((context) => context.newPage()));
    const connections = pages.map(watchRoom);
    const invite = await startRoom(pages);
    const code = new URL(invite).searchParams.get("sala")!;

    const active = await test.step("avançar a vez e deixar o relógio contar", async () => {
      const first = await activePlayer(pages);
      await finishTurn(pages[first]);
      const next = await activePlayer(pages);
      expect(next).not.toBe(first);
      await expect(timer(pages[next])).toBeVisible();
      await expect.poll(() => displayedSeconds(pages[next]), { timeout: 20_000 })
        .toBeLessThanOrEqual(online.clock.options.normal - 5);
      return next;
    });

    const currentPage = pages[active];
    const before = connections.map((connection) => connection.game()!);
    const seat = before[active].you;
    expect(new Set(before.map(({ you }) => you)).size).toBe(names.length);
    for (const [index, game] of before.entries()) {
      expect(game.seats[game.you].name).toBe(names[index]);
      expect(game.view).toMatchObject({ turn: seat, week: 1 });
    }

    const remaining = await test.step("desligar normalmente e ler o último checkpoint", async () => {
      await api.stop();
      await Promise.all(pages.map(async (page, index) => {
        expect(connections[index].restarting()).toBe(true);
        await expect(page.getByText(online.restarting, { exact: true })).toBeVisible();
      }));
      const { checkpoint, updated_at } = await api.checkpoint(code);
      expect(checkpoint.game).toMatchObject({ turn: seat, week: 1 });
      expect(checkpoint.clock).toBe("normal");
      const turnClock = checkpoint.turnClock!;
      expect(turnClock.readyAt).toEqual(expect.any(Number));
      const startedAt = Math.min(turnClock.readyAt!, turnClock.startedAt + online.readyGraceSeconds * 1_000);
      const saved = online.clock.options.normal * 1_000 - (updated_at.getTime() - startedAt);
      expect(saved).toBeGreaterThan(0);
      expect(saved).toBeLessThanOrEqual((online.clock.options.normal - 5) * 1_000);
      return saved;
    });

    await test.step("reconectar as quatro abas à mesma sala e continuar o relógio", async () => {
      // A indisponibilidade precisa ser maior que a margem usada nas comparações do relógio.
      await delay(6_000);
      const bootStartedAt = Date.now();
      await api.start();
      await Promise.all(pages.map(async (page, index) => {
        const connection = connections[index];
        await expect.poll(() => connection.welcome()?.receivedAt ?? 0, { timeout: 25_000 }).toBeGreaterThanOrEqual(bootStartedAt);
        const { game, receivedAt } = connection.welcome()!;
        expect(game.you).toBe(before[index].you);
        expect(game.seats.map(({ name }) => name)).toEqual(before[index].seats.map(({ name }) => name));
        expect(game.view).toMatchObject({ turn: seat, week: 1 });
        expect(game.clock).toMatchObject({ player: seat, limitMs: online.clock.options.normal * 1_000, running: true });
        const resumed = game.clock!.remainingMs!;
        expect(resumed).toBeLessThanOrEqual(remaining + 100);
        expect(resumed).toBeGreaterThanOrEqual(remaining - (receivedAt - bootStartedAt) - 100);

        await expect(page.getByText(online.restarting, { exact: true })).toBeHidden();
        await expect(away(page)).toHaveCount(0, { timeout: 25_000 });
        const visibleSeconds = await displayedSeconds(page);
        const expectedSeconds = Math.ceil((resumed - (Date.now() - receivedAt)) / 1_000);
        expect(Math.abs(visibleSeconds - expectedSeconds)).toBeLessThanOrEqual(2);
        if (index !== active) {
          await expect(spectator(page).getByRole("status")).toHaveText(`Vez de ${names[active]}`);
          await expect(spectator(page).getByText(new RegExp(`^Semana 1 de .* · sala ${code}$`))).toBeVisible();
        }
      }));
      expect(await activePlayer(pages)).toBe(active);
    });

    await test.step("encerrar a vez retomada e jogar a próxima", async () => {
      await finishTurn(currentPage);
      const next = await activePlayer(pages);
      expect(next).not.toBe(active);
      await Promise.all(pages.filter((_, index) => index !== next).map((page) =>
        expect(spectator(page).getByRole("status")).toHaveText(`Vez de ${names[next]}`)));
      await finishTurn(pages[next]);
      expect([active, next]).not.toContain(await activePlayer(pages));
    });
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
