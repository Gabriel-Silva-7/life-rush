import balance from "../content/balance.json";
import { runBots } from "./bots";
import { newGame, step } from "./engine";
import type { Seat } from "./engine";
import type { Action, GameEvent, GameState, WeatherId, WeekSummary } from "./types";
import { viewFor } from "./view";
import type { GameView } from "./view";

// Hot-seat: vários humanos no MESMO aparelho, passando o turno, sem revelar informação secreta alheia.
// TS puro e serializável (nada de DOM): a sessão é um dado (`Session`), as transições são funções puras e a interface só
// lê `screenOf(session)`, que é o ÚNICO lugar que decide o que a tela pode mostrar em cada momento. Nenhuma regra de
// jogo nova: cada humano joga pelo mesmo `step` (com `by`) e os bots pelo mesmo `runBots`.

/** Os lugares da partida, na ordem do turno: exatamente `seatCount` (4), nenhum vago. */
export type Seats = readonly Seat[];

/** Por que uma configuração de lugares não vale. */
export type SeatsRefusal = "wrong_count" | "no_human" | "empty_name" | "name_too_long" | "duplicate_name" | "bad_profile";

/** Por que uma transição da sessão foi recusada (a sessão volta idêntica). */
export type SessionRefusal = SeatsRefusal | "wrong_phase";

/**
 * `setup`: configurando os lugares. `playing`: um humano (o `holder`) joga o turno dele. `summary`: a semana fechou e o
 * resumo PÚBLICO é mostrado antes da passagem (só com 2+ humanos). `passing`: tela de passagem; nada do próximo jogador
 * existe na tela até ele confirmar.
 */
export type SessionPhase = "setup" | "playing" | "summary" | "passing";

/** Para quem o aparelho vai (e de quem vem). `reason`: início da partida, fim de turno ou fechamento de semana. */
export interface Handoff {
  readonly to: number;
  readonly from: number | null;
  readonly reason: "start" | "turn" | "week";
}

export interface Session {
  readonly phase: SessionPhase;
  readonly seats: Seats;
  readonly seed: number;
  /** `null` em `setup`. */
  readonly game: GameState | null;
  /** Humano com o aparelho na mão (quem vê a tela). Em `playing` é sempre o jogador ativo; `null` em `setup`. */
  readonly holder: number | null;
  /** Em `summary` e `passing`: o destino da passagem. */
  readonly handoff: Handoff | null;
}

export interface SessionResult {
  readonly session: Session;
  readonly events: readonly GameEvent[];
  /** Presente só quando a transição foi recusada (a sessão volta idêntica). */
  readonly refusal?: SessionRefusal;
}

const hotSeat = balance.hotSeat;
const botNames = hotSeat.botNames as Readonly<Record<string, string>>;

/** Quantos lugares tem a partida: exatamente 4; nenhum lugar vago. */
export const seatCount = hotSeat.participants;

/** A partida solo de sempre: `balance.solo.players` (humano "Você" + `bot_grana` + `bot_zen` + `bot_estudo`). */
export function soloSeats(): Seats {
  return balance.solo.players.map((entry) => ({ name: entry.name, kind: entry.kind as Seat["kind"], profile: entry.profile }));
}

/** Nome-padrão de um humano no lugar `slot` (0-based): "Jogador 1", "Jogador 2"… */
export function defaultHumanName(slot: number): string {
  return `${hotSeat.defaultHumanName} ${slot + 1}`;
}

/** Nome-padrão de um bot pelo perfil ("Bot Grana"…). */
export function defaultBotName(profile: string | null): string {
  return (profile && botNames[profile]) || "Bot";
}

const isDefaultBotName = (name: string) => name === "" || Object.values(botNames).includes(name);

/**
 * Dá o perfil de bot a cada bot, na ORDEM dos lugares (`balance.hotSeat.botOrder`): com até 3 bots os três perfis
 * existentes nunca se repetem (o solo padrão usa os três). Um nome que ainda é o padrão (ou vazio) acompanha o perfil;
 * um nome digitado fica. Humanos não têm perfil. Com mais bots que perfis (só numa configuração inválida, sem humano)
 * os perfis voltam ao começo da lista.
 */
export function assignBots(seats: Seats): Seats {
  let rank = 0;
  return seats.map((seat, slot) => {
    if (seat.kind === "human") return { ...seat, profile: null, name: seat.name.trim() === "" ? defaultHumanName(slot) : seat.name };
    const profile = hotSeat.botOrder[rank++ % hotSeat.botOrder.length];
    return { ...seat, profile, name: isDefaultBotName(seat.name) ? defaultBotName(profile) : seat.name };
  });
}

/** Os lugares de uma lista de tipos (humano ou bot por lugar), com os nomes e perfis-padrão. */
export function seatsOfKinds(kinds: readonly Seat["kind"][], names: readonly (string | undefined)[] = []): Seats {
  return assignBots(kinds.map((kind, slot) => ({ kind, profile: null, name: names[slot] ?? "" })));
}

/** O que a configuração mostra ao abrir: 1 humano ("Jogador 1") + 3 bots, a partida solo de sempre. */
export function defaultSeats(): Seats {
  return seatsOfKinds(soloSeats().map((seat) => seat.kind));
}

/** Limpa os nomes (espaços das pontas e repetidos); nome vazio vira o padrão do lugar. */
export function normalizeSeats(seats: Seats): Seats {
  return seats.map((seat, slot) => {
    const name = seat.name.trim().replace(/\s+/g, " ");
    return { ...seat, name: name === "" ? (seat.kind === "human" ? defaultHumanName(slot) : defaultBotName(seat.profile)) : name };
  });
}

/** Confere uma configuração (já normalizada). `null` = vale: exatamente 4 lugares e ao menos 1 humano. */
export function validateSeats(seats: Seats): SeatsRefusal | null {
  if (seats.length !== seatCount) return "wrong_count";
  if (seats.filter((seat) => seat.kind === "human").length < hotSeat.minHumans) return "no_human";
  const known = Object.keys(balance.bots.profiles).filter((key) => key !== "note");
  const names = new Set<string>();
  for (const seat of seats) {
    if (seat.name.trim() === "") return "empty_name";
    if (seat.name.length > hotSeat.nameMaxLength) return "name_too_long";
    if (names.has(seat.name.toLocaleLowerCase("pt-BR"))) return "duplicate_name";
    names.add(seat.name.toLocaleLowerCase("pt-BR"));
    if (seat.kind === "bot" ? seat.profile === null || !known.includes(seat.profile) : seat.profile !== null) return "bad_profile";
  }
  return null;
}

/** Lugares ocupados por humanos, na ordem do turno (a fila de passagem). */
export function humanSlots(seats: Seats): readonly number[] {
  return seats.flatMap((seat, slot) => (seat.kind === "human" ? [slot] : []));
}

/** Os lugares de uma partida em andamento (nomes, tipos e perfis dos jogadores do estado). */
export function seatsOfGame(game: GameState): Seats {
  return game.players.map((player) => ({ name: player.name, kind: player.kind, profile: player.profile }));
}

/** Configuração aberta: a escolha de lugares (o padrão é a partida solo) e a semente da próxima partida. */
export function setupSession(seats: Seats = defaultSeats(), seed = 0): Session {
  return { phase: "setup", seats, seed, game: null, holder: null, handoff: null };
}

/** Troca os lugares na configuração (só em `setup`). Não valida: `startSession` é quem recusa. */
export function configureSeats(session: Session, seats: Seats): Session {
  return session.phase === "setup" ? { ...session, seats } : session;
}

/**
 * Depois de qualquer mudança no jogo: onde está o aparelho. Com 1 humano o próximo jogador é sempre o mesmo e nunca
 * há passagem. Com 2+ humanos, o próximo humano é outro: passagem direta (fim de turno) ou, se a semana fechou, o
 * resumo público primeiro. Bots no meio da fila não pedem nada.
 */
function settle(session: Session, game: GameState, events: readonly GameEvent[]): Session {
  const holder = session.holder;
  if (game.phase === "ended" || holder === null) return { ...session, phase: "playing", game, handoff: null };
  const next = game.turn;
  if (next === holder) return { ...session, phase: "playing", game, handoff: null };
  const week = events.some((event) => event.type === "WeekEnded");
  return { ...session, phase: week ? "summary" : "passing", game, handoff: { to: next, from: holder, reason: week ? "week" : "turn" } };
}

/**
 * Começa a partida com os lugares e a semente da sessão (a configuração mais a semente de `?seed=N`). A mesma
 * semente e os mesmos lugares dão a mesma partida. Com 2+ humanos abre na tela de passagem para o primeiro humano a
 * jogar (o evento da semana 1 é pessoal); com 1 humano abre direto, como a partida solo de sempre.
 */
export function startSession(session: Session, seed: number = session.seed): SessionResult {
  if (session.phase !== "setup") return { session, events: [], refusal: "wrong_phase" };
  const seats = normalizeSeats(session.seats);
  const refusal = validateSeats(seats);
  if (refusal) return { session, events: [], refusal };
  const started = runBots(newGame(seed, seats));
  const humans = humanSlots(seats);
  const first = started.state.turn;
  const base: Session = { phase: "playing", seats, seed, game: started.state, holder: first, handoff: null };
  if (humans.length < 2) return { session: base, events: started.events };
  return {
    session: { ...base, phase: "passing", holder: null, handoff: { to: first, from: null, reason: "start" } },
    events: started.events,
  };
}

/** Retoma um jogo em andamento (testes, futuro salvamento): os lugares vêm dos jogadores. Sem passagem. */
export function sessionFromGame(game: GameState, seed = 0): Session {
  const resumed = runBots(game).state;
  return { phase: "playing", seats: seatsOfGame(game), seed, game: resumed, holder: resumed.turn, handoff: null };
}

/**
 * Ação do humano que está com o aparelho (`by` é sempre o `holder`, se não vier outro). A regra é a de sempre
 * (`step`): quem não é o jogador ativo é recusado com `not_your_turn`, sem mudar nada (a sessão volta idêntica).
 * Depois, os bots jogam sozinhos e a sessão decide se há passagem.
 */
export function act(session: Session, action: Action): SessionResult {
  const game = session.game;
  if (session.phase !== "playing" || game === null || session.holder === null) return { session, events: [], refusal: "wrong_phase" };
  const result = step(game, { ...action, by: action.by ?? session.holder });
  if (result.state === game) return { session, events: result.events };
  const afterBots = runBots(result.state);
  const events = [...result.events, ...afterBots.events];
  return { session: settle(session, afterBots.state, events), events };
}

/** O resumo público da semana foi visto: segue para a tela de passagem. */
export function ackSummary(session: Session): SessionResult {
  if (session.phase !== "summary" || session.handoff === null) return { session, events: [], refusal: "wrong_phase" };
  return { session: { ...session, phase: "passing" }, events: [] };
}

/** O próximo humano confirmou ("Sou X, começar"): ele passa a ser o `holder` e a vez dele aparece. */
export function acceptHandoff(session: Session): SessionResult {
  if (session.phase !== "passing" || session.handoff === null || session.game === null) return { session, events: [], refusal: "wrong_phase" };
  if (session.game.turn !== session.handoff.to) throw new Error("A passagem não bate com o jogador ativo.");
  return { session: { ...session, phase: "playing", holder: session.handoff.to, handoff: null }, events: [] };
}

/** Novo jogo: volta à configuração mantendo a escolha de lugares (e os nomes). A semente é a da próxima partida. */
export function backToSetup(session: Session, seed: number = session.seed): Session {
  return { phase: "setup", seats: session.seats, seed, game: null, holder: null, handoff: null };
}

/** O que a tela pode mostrar. Cada caso traz só o que é seu: a passagem não carrega NADA do estado do jogo. */
export type SessionScreen =
  | { readonly kind: "setup"; readonly seats: Seats; readonly refusal: SeatsRefusal | null }
  | { readonly kind: "play"; readonly view: GameView; readonly humans: number }
  | {
      /** Resumo público da semana (os mesmos números do placar), antes da passagem. Sem objetivo, sem o próximo jogador. */
      readonly kind: "summary";
      readonly week: number;
      readonly weeks: number;
      readonly weather: WeatherId;
      readonly summary: WeekSummary;
    }
  | { readonly kind: "pass"; readonly reason: Handoff["reason"]; readonly to: { readonly index: number; readonly name: string } };

/**
 * A projeção da sessão para a interface. Em `play`, tudo vem de `viewFor(game, holder)` (o humano com o aparelho; no
 * fim da partida, com 2+ humanos, a projeção compartilhada, sem objetivo). Em `pass`, só o nome de quem recebe.
 */
export function screenOf(session: Session): SessionScreen {
  const game = session.game;
  if (session.phase === "setup" || game === null) {
    const seats = normalizeSeats(session.seats);
    return { kind: "setup", seats: session.seats, refusal: validateSeats(seats) };
  }
  if (session.phase === "passing" && session.handoff) {
    return { kind: "pass", reason: session.handoff.reason, to: { index: session.handoff.to, name: game.players[session.handoff.to].name } };
  }
  if (session.phase === "summary" && game.lastSummary) {
    return { kind: "summary", week: game.lastSummary.week, weeks: balance.weeks, weather: game.lastSummary.weather, summary: game.lastSummary };
  }
  const humans = humanSlots(session.seats).length;
  const holder = session.holder ?? game.turn;
  return { kind: "play", view: viewFor(game, holder, { shared: game.phase === "ended" && humans >= 2 }), humans };
}
