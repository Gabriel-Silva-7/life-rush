import { assignBots } from "../rules";
import type { Seat, Seats } from "../rules";

// O que cada botão do menu inicial pede da tela "Quem joga?". TS puro: só monta os lugares; quem joga, quantos humanos
// e os nomes continuam editáveis na configuração. Os nomes dos bots ficam com o padrão das regras (não mexemos aqui).

/** Modo escolhido no menu: sozinho (1 humano + 3 bots) ou com amigos neste aparelho (2 humanos já marcados). */
export type MenuMode = "solo" | "friends";

const kindsOf: Readonly<Record<MenuMode, readonly Seat["kind"][]>> = {
  solo: ["human", "bot", "bot", "bot"],
  friends: ["human", "human", "bot", "bot"],
};

/**
 * Lugares para o modo, como se o jogador trocasse Humano/Bot na configuração: um lugar que segue do mesmo tipo guarda o
 * nome que tinha (o humano digitado, o bot sorteado); um lugar que muda de tipo fica sem nome e recebe o padrão (humano)
 * ou um nome sorteado com `seed` (bot). Voltar ao menu e trocar de modo não apaga o que o jogador escreveu.
 */
export function seatsForMode(mode: MenuMode, current: Seats, seed: number): Seats {
  return assignBots(
    kindsOf[mode].map((kind, slot) => ({ kind, profile: null, name: current[slot]?.kind === kind ? current[slot].name : "" })),
    seed,
  );
}
