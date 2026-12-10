// Estratégias de bot do harness de dominância (só para medir; não fazem parte do jogo).
// Os perfis do conteúdo (Grana, Zen, Estudo) são usados como são. As demais são perfis de peso definidos aqui, fora do
// conteúdo: mexer neles não invalida saves nem muda a partida solo.
import balance from "../content/balance.json";
import { botChoose, botChooseWeighted } from "../rules";
import type { BotChoice, BotOptions, BotWeights, GameState, PlayerState } from "../rules";

interface StrategyBase {
  readonly id: string;
  readonly label: string;
}

/** Estratégia que o harness consegue jogar hoje. */
export interface AvailableStrategy extends StrategyBase {
  readonly available: true;
  /** Perfil do conteúdo (`balance.bots.profiles`), quando a estratégia é um deles. */
  readonly profile?: string;
  /** Pesos base ×10 (dinheiro / saúde / educação / felicidade / estresse), quando a estratégia é só um perfil de peso. */
  readonly weights?: BotWeights;
  /**
   * Pesos do modo de trabalho (só estratégias do harness): quando `worksWhen` diz que o jogador precisa de dinheiro, a
   * decisão usa estes pesos no lugar de `weights`.
   */
  readonly workWeights?: BotWeights;
  readonly worksWhen?: (player: PlayerState) => boolean;
  readonly note: string;
}

/** Gancho desativado: a mecânica ainda não existe e nenhum comportamento é inventado. */
export interface UnavailableStrategy extends StrategyBase {
  readonly available: false;
  readonly reason: string;
}

export type Strategy = AvailableStrategy | UnavailableStrategy;

export const STRATEGIES: readonly Strategy[] = [
  { id: "grana", label: "Grana", available: true, profile: "bot_grana", note: "perfil do conteúdo" },
  { id: "zen", label: "Zen", available: true, profile: "bot_zen", note: "perfil do conteúdo" },
  { id: "estudo", label: "Estudo", available: true, profile: "bot_estudo", note: "perfil do conteúdo" },
  {
    id: "equilibrado", label: "Equilibrado", available: true, note: "pesos iguais em todas as categorias",
    weights: { money: 7, health: 7, education: 7, happiness: 7, stress: 7 },
  },
  {
    id: "so_estudar", label: "Só estudar", available: true, note: "peso só em Educação; o resto fica no mínimo para as regras duras (fome, aluguel, saúde) ainda funcionarem",
    weights: { money: 2, health: 2, education: 10, happiness: 0, stress: 2 },
  },
  {
    id: "so_trabalhar", label: "Só trabalhar", available: true, note: "peso só em Dinheiro; o resto fica no mínimo para as regras duras ainda funcionarem",
    weights: { money: 10, health: 2, education: 0, happiness: 0, stress: 2 },
  },
  { id: "so_sorte", label: "Só sorte", available: false, reason: "indisponível nesta versão (não há mecânica de sorte)" },
  { id: "so_sabotar", label: "Só sabotar", available: false, reason: "indisponível nesta versão como estratégia própria (a sabotagem entra como regra fixa de compra em todos os bots em content/sabotage.json › bots)" },
  { id: "so_investir", label: "Só investir", available: false, reason: "indisponível nesta versão (não há mecânica de investimento)" },
];

export const AVAILABLE = STRATEGIES.filter((strategy): strategy is AvailableStrategy => strategy.available);
export const UNAVAILABLE = STRATEGIES.filter((strategy): strategy is UnavailableStrategy => !strategy.available);

const knownProfiles = new Set(Object.keys(balance.bots.profiles));

export function strategyById(id: string): AvailableStrategy {
  const found = AVAILABLE.find((strategy) => strategy.id === id);
  if (!found) throw new Error(`Estratégia indisponível ou desconhecida: ${id}`);
  return found;
}

/**
 * Decisão do turno atual para quem joga a estratégia dada. O pet dos bots vem da tabela de content/pets.json pelo
 * perfil ou, nas estratégias sem perfil do conteúdo, pelo id da estratégia.
 */
export function chooseFor(strategy: AvailableStrategy, state: GameState, options: BotOptions = {}): BotChoice {
  if (strategy.profile) {
    if (!knownProfiles.has(strategy.profile)) throw new Error(`Perfil de bot desconhecido: ${strategy.profile}`);
    return botChoose(state, strategy.profile, options);
  }
  if (!strategy.weights) throw new Error(`Estratégia sem perfil nem pesos: ${strategy.id}`);
  const working = strategy.workWeights && strategy.worksWhen?.(state.players[state.turn]);
  return botChooseWeighted(state, working ? strategy.workWeights! : strategy.weights, { petProfile: strategy.id, ...options });
}
