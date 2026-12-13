import { act, render, screen, within } from "@testing-library/react";
import type { RenderResult } from "@testing-library/react";
import type { ReactElement } from "react";

/**
 * Monta o app com a cidade já carregada: a vista é importada sob demanda, então o módulo é resolvido antes, dentro do
 * `act`, e o primeiro quadro já traz o mapa (sem esperar por tempo real enquanto a vista carrega).
 */
export async function renderTown(ui: ReactElement): Promise<RenderResult> {
  let result: RenderResult | undefined;
  await act(async () => {
    await import("../views/town/TownView");
    result = render(ui);
  });
  return result!;
}

/** O botão de um destino no mapa (pelo nome e pelo modo: caminhar ou local atual). */
export function mapButton(label: string): HTMLElement {
  const map = screen.getByLabelText("Mapa", { selector: "section" });
  return within(map).getByRole("button", { name: new RegExp(`^${label}, (?:[^,]+, )?(caminhar|local atual)`) });
}
