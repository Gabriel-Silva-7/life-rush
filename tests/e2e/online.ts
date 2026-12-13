import { expect, test } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";

export const names = ["Ana", "Bia", "Caio", "Davi"];
const ownTurn = (page: Page) => page.getByText("Sua vez", { exact: true });
export const away = (page: Page) => page.getByRole("list", { name: "Quem está fora" });

export async function activePlayer(pages: Page[]): Promise<number> {
  let active: boolean[] = [];
  await expect.poll(async () => {
    active = await Promise.all(pages.map((page) => !page.isClosed() && ownTurn(page).isVisible()));
    return active.filter(Boolean).length;
  }, {
    message: "Apenas um jogador deve ver «Sua vez».",
    timeout: 20_000,
    intervals: [50, 100, 250, 500],
  }).toBe(1);
  return active.indexOf(true);
}

export async function finishTurn(page: Page) {
  const end = page.getByRole("button", { name: "Encerrar semana", exact: true });
  const buttons = [
    page.getByRole("button", { name: "Começar a minha vez" }),
    page.getByRole("dialog", { name: "Escolha seu papel" }).getByRole("button", { name: /^Escolher / }).first(),
    page.getByRole("dialog", { name: "Última chance" }).getByRole("button", { name: "Continuar" }),
    page.getByRole("list", { name: "Escolhas" }).locator('button:not([aria-disabled="true"])').first(),
    page.getByRole("dialog").getByRole("button", { name: "Entendi", exact: true }),
    end,
  ];

  for (let step = 0; step < 10; step++) {
    let next = -1;
    await expect.poll(async () => {
      const visible = await Promise.all(buttons.map((button) => button.isVisible()));
      next = visible.indexOf(true);
      return next;
    }).toBeGreaterThanOrEqual(0);

    const button = buttons[next];
    await button.click();
    if (button === end) {
      const confirm = page.getByRole("button", { name: "Encerrar mesmo assim" });
      if (await confirm.isVisible()) await confirm.click();
      await expect(ownTurn(page)).toBeHidden();
      return;
    }
    await expect(button).toBeHidden();
  }
  throw new Error("Os avisos da vez não terminaram.");
}

export function guestContexts(browser: Browser, baseURL: string | undefined) {
  return Promise.all(names.map((_, index) => browser.newContext({
    baseURL,
    reducedMotion: "reduce",
    viewport: index === 3 ? { width: 375, height: 667 } : { width: 1280, height: 720 },
  })));
}

export async function startRoom(pages: Page[]) {
  const host = pages[0];

  await test.step("criar a sala e reunir os quatro convidados", async () => {
    await host.goto("/");
    await host.getByRole("button", { name: /Convidar amigos/ }).click();
    await host.getByLabel("Seu nome").fill(names[0]);
    await host.getByRole("button", { name: "Criar sala" }).click();
    await expect(host.getByRole("heading", { name: "Saguão" })).toBeVisible();
  });
  const invite = await host.getByLabel("Link da sala").inputValue();

  await test.step("entrar pelo convite e começar pelo anfitrião", async () => {
    await Promise.all(pages.slice(1).map((guest) => guest.goto(invite)));
    for (let index = 1; index < pages.length; index++) {
      const guest = pages[index];
      await guest.getByLabel("Seu nome").fill(names[index]);
      await guest.getByRole("button", { name: "Entrar", exact: true }).click();
      await expect(guest.getByRole("heading", { name: "Saguão" })).toBeVisible();
    }
    const seats = host.getByRole("region", { name: /Lugares/ });
    await expect(seats.getByText("online", { exact: true })).toHaveCount(names.length);
    await host.getByRole("button", { name: "Começar a partida" }).click();
  });
  return invite;
}
