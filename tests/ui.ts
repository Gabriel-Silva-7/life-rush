import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UserEvent } from "@testing-library/user-event";

/** Na semana 12 o aviso “Última chance” abre antes do resto: fecha-o com “Continuar”, se estiver aberto. */
export async function skipLastChance(user: UserEvent): Promise<void> {
  const dialog = screen.queryByRole("dialog", { name: "Última chance" });
  if (dialog) await user.click(within(dialog).getByRole("button", { name: "Continuar" }));
}

/** Escolhe o primeiro papel oferecido, se a escolha de papel estiver aberta (começo da partida). */
export async function chooseFirstRole(user: UserEvent): Promise<void> {
  const dialog = screen.queryByRole("dialog", { name: "Escolha seu papel" });
  const pick = dialog?.querySelector<HTMLElement>(".rl-pick");
  if (pick) await user.click(pick);
}

/**
 * Responde o evento pendente com a primeira escolha disponível (as indisponíveis levam aria-disabled). No começo da
 * partida, antes escolhe o primeiro papel oferecido.
 */
export async function chooseFirstEvent(user: UserEvent): Promise<void> {
  const dialog = await findEventDialog(user);
  const choice = dialog.querySelector<HTMLElement>('.fl-choice:not([aria-disabled="true"])');
  if (!choice) throw new Error("nenhuma escolha disponível");
  await user.click(choice);
  await closeRentNotice(user);
}

/** Fecha as cartas do despejo e do aluguel, se estiverem abertas (uma de cada vez). */
export async function closeRentNotice(user: UserEvent): Promise<void> {
  for (let guard = 0; guard < 3; guard++) {
    const notice = document.querySelector<HTMLElement>('[data-dialog="eviction"], [data-dialog="rent"]');
    if (!notice) return;
    await user.click(within(notice).getByRole("button", { name: "Entendi" }));
  }
}

/** Encerra a semana, confirma o aviso de pendências e avança as cartas até o resumo. */
export async function endWeek(user: UserEvent): Promise<void> {
  await skipLastChance(user);
  await user.click(screen.getByRole("button", { name: /^Encerrar semana$/ }));
  // O aviso é um diálogo na cidade e uma região na vista Null; a busca fica dentro dele (o mapa inteiro custa caro).
  const name = "Antes de encerrar a semana";
  const prompt = screen.queryByRole("dialog", { name }) ?? screen.queryByRole("region", { name });
  if (prompt) await user.click(within(prompt).getByRole("button", { name: "Encerrar mesmo assim" }));
  await passWeekEffects(user);
}

/** Encerra o turno do humano, dispensa o resumo da semana e responde o evento da semana seguinte. */
export async function nextWeek(user: UserEvent): Promise<void> {
  await endWeek(user);
  // Depois da semana 12 a partida acaba: segue com um novo jogo (que também abre com um evento).
  const result = screen.queryByRole("dialog", { name: "Fim de jogo" });
  if (result) {
    await user.click(within(result).getByRole("button", { name: "Novo jogo" }));
  } else {
    const summary = await screen.findByRole("dialog", { name: /^Resumo da semana/ });
    await user.click(within(summary).getByRole("button", { name: "Continuar" }));
  }
  await chooseFirstEvent(user);
}

/** O diálogo do evento da semana; no começo da partida, antes escolhe o primeiro papel oferecido. */
export async function findEventDialog(user = userEvent.setup()): Promise<HTMLElement> {
  await passWeekEffects(user);
  await chooseFirstRole(user);
  const dialog = await waitFor(() => {
    const current = document.querySelector<HTMLElement>('[data-dialog="event"], [data-dialog="week-news"], [data-dialog="last-chance"]');
    if (!current) throw new Error("nenhum evento ou manchete na abertura da semana");
    return current;
  });
  if (dialog.dataset.dialog === "last-chance") await skipLastChance(user);
  const news = document.querySelector<HTMLElement>('[data-dialog="week-news"]');
  if (news) await user.click(within(news).getByRole("button", { name: "Continuar" }));
  return screen.findByRole("dialog", { name: /O que vai ser/ });
}

/** Avança as cartas da virada sem consumir o resumo que vem depois. */
export async function passWeekEffects(user: UserEvent): Promise<void> {
  for (const id of ["hunger", "rent", "hospital", "promotion"]) {
    const card = document.querySelector<HTMLElement>(`[data-dialog="week-${id}"]`);
    if (card) await user.click(within(card).getByRole("button", { name: "Continuar" }));
  }
}

/**
 * Hot-seat: confirma a passagem para `name` (“Sou eu”) e, se o resumo “Desde a sua última vez” abrir, fecha-o para seguir
 * com a vez.
 */
export async function acceptPass(user: UserEvent, name: string): Promise<void> {
  const dialog = await screen.findByRole("dialog", { name: `Passe o aparelho para ${name}` });
  await user.click(within(dialog).getByRole("button", { name: "Sou eu" }));
  await passWeekEffects(user);
  const catchUp = screen.queryByRole("button", { name: "Começar a minha vez" });
  if (catchUp) await user.click(catchUp);
}

/**
 * Horas que restam na semana, lidas da barra (o tempo fica escondido do jogador: a barra não tem número, só os atributos
 * internos `data-hours` dos trechos). Soma o que sobra com a prévia (que não gasta nada). Formato "N h", só para os testes.
 */
export function weekLeft(): string | undefined {
  const group = document.querySelector<HTMLElement>('[aria-label="Tempo da semana"]');
  if (!group) return undefined;
  const bar = group.querySelector(".week-clock");
  if (!bar) return `${Number(group.getAttribute("data-hours") ?? 0)} h`;
  const left = ["walk", "action", "left"].reduce((sum, kind) => sum + Number(bar.querySelector(`[data-slice="${kind}"]`)?.getAttribute("data-hours") ?? 0), 0);
  return `${left} h`;
}
