// Papéis no harness (só para medir): a escolha normal de cada lugar ou um papel fixo por lugar.
import { botRoleChoice } from "../rules";
import type { GameState, RoleId } from "../rules";
import { nextRandom } from "../rules/rng";
import type { AvailableStrategy } from "./bot-strategies";

/** O perfil que a estratégia usa para escolher o papel (as estratégias fora da tabela sorteiam). */
const profileOf = (strategy: AvailableStrategy) => strategy.profile ?? strategy.id;

const SALT_FORCED = 0x2545f491;

/** Dá a cada lugar o papel pedido (`fixed`) ou o da escolha normal do bot entre os 2 oferecidos. */
export function withRoles(state: GameState, lineup: readonly AvailableStrategy[], seed: number, fixed: ReadonlyMap<number, RoleId>): GameState {
  let rng = nextRandom((seed ^ SALT_FORCED) >>> 0);
  const players = state.players.map((player, seat) => {
    const forced = fixed.get(seat);
    if (forced) return { ...player, role: { ...player.role, id: forced, offer: [forced, ...player.role.offer.filter((id) => id !== forced)].slice(0, 2) } };
    const choice = botRoleChoice(profileOf(lineup[seat]), player.role.offer, rng);
    rng = choice.rngState;
    return { ...player, role: { ...player.role, id: choice.role } };
  });
  return { ...state, players };
}

/** Escolha normal para todos os lugares (a rodada livre e o relatório de dominância). */
export function freeRoles(lineup: readonly AvailableStrategy[], seed: number) {
  return (state: GameState) => withRoles(state, lineup, seed, new Map());
}

