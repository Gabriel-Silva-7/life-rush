import balance from "../content/balance.json";
import { places } from "./core";
import { newGame } from "./engine";
import { eventById, recentEventLimit } from "./events";
import { humanSlots, normalizeSeats, validateSeats } from "./hotseat";
import type { Session } from "./hotseat";
import { objectiveIds } from "./objectives";

// Formato do salvamento local (TS puro, sem DOM e sem armazenamento: quem grava e lê é `viewkit/save`).
// Só a partida solo off-line (exatamente 1 humano + 3 bots) é salva e retomada. Partidas com 2+
// humanos (hot-seat hoje, qualquer multiplayer futuro) nunca são gravadas. Um save é a `Session` serializável da partida
// solo mais o único estado de tela que muda o que o jogador vê ao voltar (`seenWeek`). Nada daqui calcula regra:
// `decodeSave` só confere o formato e a coerência da sessão.

/** Versão do formato. Muda só quando o formato muda de jeito incompatível; uma versão que não é esta é recusada. */
export const SAVE_SCHEMA_VERSION = 1;

export interface SaveEnvelope {
  readonly schemaVersion: typeof SAVE_SCHEMA_VERSION;
  /** Última semana cujo resumo o jogador já viu: ele não reaparece ao continuar. */
  readonly seenWeek: number;
  readonly session: Session;
}

/**
 * Por que um save não abre: texto que não é um save (`corrupt`), versão que esta build não lê, conteúdo (regras/mapa/
 * eventos) de outra versão ou uma partida com 2+ humanos (`not_solo`: só a solo é retomável; um save assim só pode
 * ter vindo de uma versão anterior deste recurso).
 */
export type SaveRefusal = "corrupt" | "unknown_version" | "content_changed" | "not_solo";

export type SaveParse = { readonly ok: true; readonly session: Session; readonly seenWeek: number } | { readonly ok: false; readonly refusal: SaveRefusal };

/** O que a tela inicial pode dizer de um save: só a semana (o modo é sempre solo). Nunca nomes, eventos nem objetivos. */
export interface SaveInfo {
  readonly week: number;
  readonly weeks: number;
  readonly ended: boolean;
}

/** `true` só para a partida solo: exatamente 1 humano (e os outros lugares, bots). */
export const isSolo = (session: Pick<Session, "seats">): boolean => humanSlots(session.seats).length === 1;

/** Texto do save da partida solo, em andamento ou concluída; `null` na configuração e em QUALQUER partida com 2+ humanos (nunca é gravada). */
export function encodeSave(session: Session, seenWeek: number): string | null {
  if (session.phase === "setup" || session.game === null || !isSolo(session)) return null;
  const envelope: SaveEnvelope = { schemaVersion: SAVE_SCHEMA_VERSION, seenWeek, session };
  return JSON.stringify(envelope);
}

export function saveInfo(session: Session): SaveInfo {
  return { week: session.game?.week ?? 0, weeks: balance.weeks, ended: session.game?.phase === "ended" };
}

type Rec = Record<string, unknown>;
const rec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const int = (value: unknown, min: number, max: number): value is number => typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
const num = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

let currentContent: string | undefined;
/** As versões de conteúdo desta build (as mesmas que `newGame` grava em todo jogo). */
const contentOf = (value: unknown) => JSON.stringify(rec(value) ? ["balance", "map", "catalog", "events", "jobs"].map((key) => value[key]) : null);
const currentContentKey = () => (currentContent ??= contentOf(newGame(0).contentVersion));

const statKeys = ["money", "health", "education", "happiness", "stress"] as const;
/** Campos do relatório de manutenção que a tela do resumo lê (número ou verdadeiro/falso). */
const maintenanceKeys = [
  "mealsMissing", "hungerHealth", "hungerStress", "leisureHappiness", "stressHealth", "stressHappiness", "burnout", "clothesWear", "wearHealth", "wearHappiness", "cityStress",
  "rentPaid", "passWeeksLeft", "passExpired", "sleepExpired", "hospital", "hospitalCost", "nextHours",
] as const;

const statsOk = (value: unknown): boolean => rec(value) && statKeys.every((key) => num(value[key]));
const str = (value: unknown): value is string => typeof value === "string";

/** Lugar de `Session.seats`: tipos conferidos ANTES de chamar `validateSeats`/`normalizeSeats` (que supõem strings). */
const seatOk = (seat: unknown): boolean => rec(seat) && str(seat.name) && (seat.kind === "human" || seat.kind === "bot") && (seat.profile === null || str(seat.profile));

function playerOk(player: unknown, seat: Rec): boolean {
  if (!rec(player)) return false;
  if (player.name !== seat.name || player.kind !== seat.kind || player.profile !== seat.profile) return false;
  if (!str(player.placeId) || !places.some((place) => place.id === player.placeId)) return false;
  if (!int(player.hours, 0, 10_000) || !statsOk(player) || !statsOk(player.weekStart)) return false;
  if (typeof player.debt !== "boolean" || !int(player.hospitalCount, 0, 10_000)) return false;
  if (player.pendingEvent !== null && (!str(player.pendingEvent) || !eventById(player.pendingEvent))) return false;
  const recent = player.recentEvents;
  if (!Array.isArray(recent) || recent.length > recentEventLimit || new Set(recent).size !== recent.length ||
      !recent.every((id) => str(id) && eventById(id))) return false;
  if (!rec(player.objective) || !objectiveIds.includes(player.objective.id as never)) return false;
  return ["housing", "equipment", "transport", "tripLog"].every((key) => rec(player[key]));
}

/** Resumo da semana (o que o diálogo do resumo lê): uma linha por jogador, na ordem dos lugares, com o que a tela do resumo lê. */
function summaryOk(summary: unknown, count: number): boolean {
  if (!rec(summary) || !int(summary.week, 1, balance.weeks) || !balance.weather.options.some((option) => option.id === summary.weather)) return false;
  const rows = summary.players;
  return Array.isArray(rows) && rows.length === count && rows.every((row, slot) => rec(row) && row.player === slot && str(row.name) && statsOk(row.start) && statsOk(row.end) && rec(row.maintenance) && maintenanceKeys.every((key) => ["number", "boolean"].includes(typeof (row.maintenance as Rec)[key])));
}

const maxStressPenalty = Math.floor(Math.max(0, balance.limits.attribute.max - balance.score.stress.threshold) / balance.score.stress.divisor);

/** Resultado final: uma linha de classificação por jogador, com o que a tela de resultado lê. */
function resultOk(result: unknown, count: number): boolean {
  if (!rec(result) || !int(result.winner, 0, count - 1) || !Array.isArray(result.ranking) || result.ranking.length !== count) return false;
  const seen = new Set<unknown>();
  return result.ranking.every((row) => {
    if (!rec(row) || !int(row.player, 0, count - 1) || seen.has(row.player) || !str(row.name) || !num(row.score) || !int(row.rank, 1, count) || typeof row.objectiveDone !== "boolean") return false;
    seen.add(row.player);
    return rec(row.breakdown) && ["money", "health", "education", "happiness", "objective"].every((key) => num((row.breakdown as Rec)[key]))
      && int(row.breakdown.stressPenalty, 0, maxStressPenalty);
  });
}

/** Confere o formato e a coerência da sessão solo (fase, aparelho). Não confere fórmulas de jogo. */
function sessionOk(session: unknown): session is Session {
  if (!rec(session) || !rec(session.game) || !Array.isArray(session.seats) || !session.seats.every(seatOk)) return false;
  const { phase, game, holder, handoff } = session;
  if (!int(session.seed, 0, 0xffff_ffff)) return false;
  const seats = session.seats as Session["seats"];
  if (validateSeats(seats) !== null || normalizeSeats(seats).some((seat, slot) => seat.name !== seats[slot].name)) return false;
  const { players } = game;
  if (!int(game.rngState, 0, 0xffff_ffff) || !int(game.week, 1, balance.weeks) || !int(game.turn, 0, seats.length - 1)) return false;
  if (game.phase !== "playing" && game.phase !== "ended") return false;
  if (!balance.weather.options.some((option) => option.id === game.weather)) return false;
  if (!Array.isArray(players) || players.length !== seats.length || !players.every((player, slot) => playerOk(player, seats[slot] as unknown as Rec))) return false;
  if (game.lastSummary !== null && !summaryOk(game.lastSummary, seats.length)) return false;
  if (contentOf(game.contentVersion) !== currentContentKey()) return false;
  // Solo: o único humano sempre tem o aparelho (nunca há passagem nem resumo como fase da sessão).
  const humans = humanSlots(seats);
  if (humans.length !== 1 || phase !== "playing" || handoff !== null || holder !== humans[0]) return false;
  // Partida concluída traz o resultado. Em andamento, o jogador da vez é o humano: nenhum bot espera para jogar,
  // então retomar não joga nada.
  if (game.phase === "ended") return resultOk(game.result, seats.length);
  return game.result === null && game.turn === humans[0];
}

/**
 * Lê um save. Nunca lança: texto que não é JSON, formato fora do esperado ou sessão incoerente é `corrupt`;
 * `schemaVersion` diferente da desta build é `unknown_version` (não é tentado nem migrado); conteúdo de outra versão
 * (`contentVersion`) é `content_changed`; 2+ humanos é `not_solo`. O resultado não é migrado nem corrigido: ou abre como foi gravado, ou não abre.
 */
export function decodeSave(text: string): SaveParse {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, refusal: "corrupt" };
  }
  if (!rec(raw) || typeof raw.schemaVersion !== "number") return { ok: false, refusal: "corrupt" };
  if (raw.schemaVersion !== SAVE_SCHEMA_VERSION) return { ok: false, refusal: "unknown_version" };
  if (!int(raw.seenWeek, 0, balance.weeks) || !rec(raw.session)) return { ok: false, refusal: "corrupt" };
  const seats = raw.session.seats;
  if (Array.isArray(seats) && seats.every(seatOk) && validateSeats(seats as Session["seats"]) === null && !isSolo({ seats: seats as Session["seats"] })) return { ok: false, refusal: "not_solo" };
  if (rec(raw.session.game) && contentOf(raw.session.game.contentVersion) !== currentContentKey()) return { ok: false, refusal: "content_changed" };
  if (!sessionOk(raw.session)) return { ok: false, refusal: "corrupt" };
  return { ok: true, session: raw.session, seenWeek: raw.seenWeek };
}
