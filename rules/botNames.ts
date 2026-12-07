import balance from "../content/balance.json";
import names from "../content/names.json";
import { drawBelow, nextRandom } from "./rng";
import type { Seat } from "./engine";

// Nomes dos bots: cada bot recebe um primeiro nome de `content/names.json`, sorteado com a semente da partida. O
// sorteio usa um fluxo próprio do PRNG (derivado da semente e do lugar), separado do `rngState` do jogo: os nomes não
// mudam nenhuma jogada, e a mesma semente com os mesmos lugares dá os mesmos nomes.

/** Os nomes que um bot pode receber. */
export const botNamePool: readonly string[] = names.names;

/** Nomes antigos dos bots ("Bot Grana"…), de partidas salvas antes dos nomes sorteados. */
const legacyNames: readonly string[] = Object.values(balance.hotSeat.botNames as Readonly<Record<string, string>>);

const keyOf = (name: string) => name.trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
const poolKeys = new Set(botNamePool.map(keyOf));
const legacyKeys = new Set(legacyNames.map(keyOf));

/** Dica do estilo de jogo de um perfil de bot, em texto de jogador ("Joga pelo dinheiro"…). */
export function botStyle(profile: string | null): string {
  return (profile && (names.styles as Readonly<Record<string, string>>)[profile]) || "";
}

/** O nome é um dos sorteáveis (da lista ou um nome antigo de bot): trocar o lugar de tipo não o preserva. */
export function isDrawnBotName(name: string): boolean {
  const key = keyOf(name);
  return key === "" || poolKeys.has(key) || legacyKeys.has(key);
}

/** Estado inicial do fluxo de nomes de um lugar: mistura a semente e o lugar e descarta os primeiros passos do LCG. */
function streamOf(seed: number, slot: number): number {
  let state = (seed ^ 0x6e6f6d65) >>> 0;
  state = nextRandom((state + Math.imul(slot + 1, 0x9e3779b9)) >>> 0);
  return nextRandom(nextRandom(state));
}

/** Um nome livre da lista para o bot do lugar `slot` (nenhum dos `taken`, comparados sem caixa). */
export function drawBotName(seed: number, slot: number, taken: ReadonlySet<string>): string {
  const free = botNamePool.filter((name) => !taken.has(keyOf(name)));
  if (free.length === 0) return botNamePool[slot % botNamePool.length];
  return free[drawBelow(streamOf(seed, slot), free.length).value];
}

/**
 * Dá nome aos bots que precisam: nome vazio, nome antigo ("Bot Grana"…) ou nome da lista que bate com o de um humano
 * (ou de um bot anterior). Um nome digitado (fora da lista) fica como está. Humanos não mudam. Os sorteados nunca se
 * repetem entre si nem com nenhum nome da mesa. Com `fillEmpty: false` um bot de nome vazio fica vazio (o campo que o
 * jogador está editando na configuração).
 */
export function nameBots(seats: readonly Seat[], seed: number, options: { readonly fillEmpty?: boolean } = {}): Seat[] {
  const fillEmpty = options.fillEmpty ?? true;
  const taken = new Set<string>();
  const redraw = new Set<number>();
  for (const seat of seats) if (seat.kind === "human") taken.add(keyOf(seat.name));
  seats.forEach((seat, slot) => {
    if (seat.kind !== "bot") return;
    const key = keyOf(seat.name);
    if (key === "" && !fillEmpty) return;
    if (key === "" || legacyKeys.has(key) || (poolKeys.has(key) && taken.has(key))) redraw.add(slot);
    else taken.add(key);
  });
  return seats.map((seat, slot) => {
    if (!redraw.has(slot)) return seat;
    const name = drawBotName(seed, slot, taken);
    taken.add(keyOf(name));
    return { ...seat, name };
  });
}

/** Partida nova: todo bot com nome sorteado recebe outro sorteio (pela semente nova); nomes digitados ficam. */
export function redrawBotNames(seats: readonly Seat[], seed: number): Seat[] {
  return nameBots(seats.map((seat) => (seat.kind === "bot" && isDrawnBotName(seat.name) ? { ...seat, name: "" } : seat)), seed);
}
