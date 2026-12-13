import { expect, test } from "@playwright/test";
import balance from "../../content/balance.json" with { type: "json" };

import { activePlayer, away, finishTurn, guestContexts, names, startRoom } from "./online.js";

test("quatro convidados jogam até o resultado e recuperam o lugar ao reabrir o link", async ({ browser, baseURL }) => {
  const contexts = await guestContexts(browser, baseURL);
  try {
    const pages = await Promise.all(contexts.map((context) => context.newPage()));
    const invite = await startRoom(pages);

    for (let week = 1; week <= balance.weeks; week++) {
      await test.step(`jogar a semana ${week}`, async () => {
        if (week > 1) {
          await Promise.all(pages.map((page) => page.getByRole("dialog", { name: `Resumo da semana ${week - 1}` })
            .getByRole("button", { name: "Continuar" }).click()));
        }
        const played = new Set<number>();
        while (played.size < names.length) {
          const index = await activePlayer(pages);
          expect(played.has(index)).toBe(false);

          if (week === 1 && played.size === 1) {
            await test.step("fechar uma aba, avançar a vez e voltar ao mesmo lugar", async () => {
              const [disconnected] = played;
              const spectator = pages.find((_, candidate) => candidate !== disconnected && candidate !== index)!;
              await pages[disconnected].close();
              await expect(away(spectator)).toContainText(`${names[disconnected]} caiu`);
              await finishTurn(pages[index]);
              await expect(away(pages[index])).toBeVisible();

              const currentName = names[await activePlayer(pages)];
              pages[disconnected] = await contexts[disconnected].newPage();
              await pages[disconnected].goto(invite);
              const watch = pages[disconnected].getByRole("complementary", { name: "Partida ao vivo" });
              await expect(watch.getByRole("status")).toHaveText(`Vez de ${currentName}`);
              await expect(watch.getByText(/^Semana 1 de /)).toBeVisible();
              await expect(away(pages[index])).toHaveCount(0);
            });
          } else {
            await finishTurn(pages[index]);
          }
          played.add(index);
        }
      });
    }

    await test.step("ver a classificação final nas quatro telas", async () => {
      await Promise.all(pages.map(async (page, index) => {
        const ranking = page.getByRole("dialog", { name: "Fim de jogo" }).getByRole("list", { name: "Classificação final" });
        await expect(ranking.getByRole("listitem")).toHaveCount(names.length);
        for (const name of names) await expect(ranking.getByText(name === names[index] ? `${name} (você)` : name, { exact: true })).toBeVisible();
      }));
    });
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
