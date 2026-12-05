import { screen } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

/** Responde o evento pendente com a primeira escolha disponível (as indisponíveis levam aria-disabled). */
export async function chooseFirstEvent(user: UserEvent): Promise<void> {
  await screen.findByRole("dialog", { name: /O que vai ser/ });
  const choice = document.querySelector<HTMLElement>('.fl-choice:not([aria-disabled="true"])');
  if (!choice) throw new Error("nenhuma escolha disponível");
  await user.click(choice);
}

/** Encerra o turno do humano, dispensa o resumo da semana e responde o evento da semana seguinte. */
export async function nextWeek(user: UserEvent): Promise<void> {
  await user.click(screen.getByRole("button", { name: "Encerrar semana" }));
  // Depois da semana 12 a partida acaba: segue com um novo jogo (que também abre com um evento).
  const again = screen.queryByRole("button", { name: "Novo jogo" });
  if (again) {
    await user.click(again);
  } else {
    await user.click(await screen.findByRole("button", { name: "Continuar" }));
  }
  await chooseFirstEvent(user);
}
