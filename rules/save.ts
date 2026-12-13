import { defaultWeeks, isDuration } from "./duration";
import saveData from "../content/save.json";
import { humanSlots, normalizeSeats, validateSeats } from "./hotseat";
import type { Session } from "./hotseat";
import { adaptSession, inspectSession, isContentVersion, isCurrentContent, replacedTables, retireNews, sameContentVersion } from "./saveContent";
import type { ContentVersion, ReplacedTables, SaveProblem } from "./saveContent";
import { isRecord, migrateSave, SAVE_VERSION } from "./saveMigrations";
import { rankPlayers } from "./score";

export { adaptSession, currentContentVersion, inspectSession, replacedTables, retireNews } from "./saveContent";
export type { ContentVersion, Replacement, ReplacedTables, SaveProblem, SaveProblemKind } from "./saveContent";
export { isRecord, migrateSave, saveMigrations, SAVE_VERSION, v1ToV2, v2ToV3, v3ToV4, v4ToV5, v5ToV6, v6ToV7, v7ToV8, v8ToV9, v9ToV10, v10ToV11, v11ToV12, v12ToV13, v13ToV14, versionAfter, versionOf } from "./saveMigrations";
export type { Migration, MigrationMap, MigrationResult, RawSave } from "./saveMigrations";

// Formato do salvamento local (TS puro, sem DOM e sem armazenamento: quem grava e lê é `viewkit/save`). Só a partida
// solo off-line (exatamente 1 humano + 3 bots) é salva e retomada. Partidas com 2+ humanos nunca são gravadas. Um save
// é a `Session` serializável da partida solo mais o único estado de tela que muda o que o jogador vê ao voltar
// (`seenWeek`), a versão do formato, a versão do conteúdo com que foi gravado e, nos jogos salvos à mão, um nome.
// Nada daqui calcula regra: `decodeSave` migra o formato, adapta ao conteúdo de hoje e confere a coerência.

/** Um jogo salvo, como é gravado. A chave do navegador é fixa; a versão do formato vai DENTRO do payload. */
export interface SaveEnvelope {
  readonly saveVersion: number;
  /** Versão do conteúdo (regras, mapa, catálogo, eventos, empregos) com que a partida foi gravada. */
  readonly contentVersion: ContentVersion;
  /** Nome do jogo salvo à mão; `null` no salvamento automático. */
  readonly name: string | null;
  /** Última semana cujo resumo o jogador já viu: ele não reaparece ao continuar. */
  readonly seenWeek: number;
  /** O jogador pediu para não ser perguntado de novo sobre horas sobrando ao encerrar a semana (ausente = pergunta). */
  readonly skipLeftover?: true;
  readonly session: Session;
}

/**
 * Por que um save não abre: texto que não é um save (`corrupt`); versão de formato mais nova que a desta build
 * (`newer_version`) ou sem caminho de migração (`unknown_version`); conteúdo que mudou e deixou a partida impossível de
 * continuar (`incompatible`: há `problems`); ou uma partida com 2+ humanos (`not_solo`: só a solo é retomável).
 */
export type SaveRefusal = "corrupt" | "unknown_version" | "newer_version" | "incompatible" | "not_solo";

export type SaveParse =
  | {
      readonly ok: true;
      readonly session: Session;
      readonly seenWeek: number;
      readonly name: string | null;
      /** “Não perguntar de novo” sobre horas sobrando ao encerrar a semana. */
      readonly skipLeftover: boolean;
      /** A versão do formato em que o texto foi gravado (antes de migrar). */
      readonly from: number;
      /** O conteúdo de hoje é outro, mas a partida é coerente com ele: abre assim mesmo. */
      readonly contentChanged: boolean;
    }
  | { readonly ok: false; readonly refusal: SaveRefusal; readonly problems: readonly SaveProblem[] };

/** O que a tela inicial pode dizer de um save: só a semana (o modo é sempre solo). Nunca eventos nem objetivos. */
export interface SaveInfo {
  readonly week: number;
  readonly weeks: number;
  readonly ended: boolean;
}

/** O que a lista de jogos salvos mostra: o nome, a semana e quem joga (nomes dos lugares, que são públicos). */
export interface SlotInfo extends SaveInfo {
  readonly name: string | null;
  readonly players: readonly string[];
}

/** `true` só para a partida solo: exatamente 1 humano (e os outros lugares, bots). */
export const isSolo = (session: Pick<Session, "seats">): boolean => humanSlots(session.seats).length === 1;

export const slotCount = saveData.slots.count;
export const slotNameMaxLength = saveData.slots.nameMaxLength;

/** Nome de jogo salvo: espaços das pontas e repetidos saem, o tamanho é limitado; vazio vira `null` (sem nome). */
export function normalizeSaveName(name: string | null | undefined): string | null {
  const clean = (name ?? "").trim().replace(/\s+/g, " ").slice(0, slotNameMaxLength).trim();
  return clean === "" ? null : clean;
}

/** Texto do save da partida solo, em andamento ou concluída; `null` na configuração e em QUALQUER partida com 2+ humanos (nunca é gravada). */
export function encodeSave(session: Session, seenWeek: number, name: string | null = null, skipLeftover = false): string | null {
  if (session.phase === "setup" || session.game === null || !isSolo(session)) return null;
  const envelope: SaveEnvelope = {
    saveVersion: SAVE_VERSION,
    contentVersion: session.game.contentVersion,
    name: normalizeSaveName(name),
    seenWeek,
    ...(skipLeftover ? { skipLeftover: true as const } : {}),
    session,
  };
  return JSON.stringify(envelope);
}

export function saveInfo(session: Session): SaveInfo {
  return { week: session.game?.week ?? 0, weeks: session.game?.weeks ?? defaultWeeks, ended: session.game?.phase === "ended" };
}

export function slotInfo(session: Session, name: string | null): SlotInfo {
  return { ...saveInfo(session), name, players: session.seats.map((seat) => seat.name) };
}

const int = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value);
const str = (value: unknown): value is string => typeof value === "string";

/** Lugar de `Session.seats`: tipos conferidos ANTES de chamar `validateSeats`/`normalizeSeats` (que supõem strings). */
const seatOk = (seat: unknown): boolean => isRecord(seat) && str(seat.name) && (seat.kind === "human" || seat.kind === "bot") && (seat.profile === null || str(seat.profile));

const refuse = (refusal: SaveRefusal, problems: readonly SaveProblem[] = []): SaveParse => ({ ok: false, refusal, problems });

/**
 * Lê um save. Nunca lança. Em ordem: texto que não é JSON ou formato fora do esperado é `corrupt`; o formato antigo é
 * migrado até o atual (versão mais nova que a desta build, `newer_version`; sem caminho, `unknown_version`); 2+ humanos
 * é `not_solo`; se o conteúdo do jogo mudou desde a gravação, os ids que saíram são trocados pelos definidos em
 * `content/save.json` e a sessão só é recusada (`incompatible`, com os problemas) quando mesmo assim não cabe no
 * conteúdo de hoje (id inexistente, número fora do limite). Com o mesmo conteúdo, uma sessão incoerente é `corrupt`.
 * `tables` troca a tabela de ids removidos (a de hoje vem de `content/save.json`). Ler não joga nada: o RNG, os bots e o turno voltam como foram gravados.
 */
export function decodeSave(text: string, tables: ReplacedTables = replacedTables): SaveParse {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return refuse("corrupt");
  }
  if (!isRecord(parsed)) return refuse("corrupt");
  const migrated = migrateSave(parsed);
  if (!migrated.ok) return refuse(migrated.refusal);
  const save = migrated.raw;

  const session = save.session;
  if (!isRecord(session) || !isRecord(session.game) || !Array.isArray(session.seats) || !session.seats.every(seatOk)) return refuse("corrupt");
  const seats = session.seats as Session["seats"];
  if (validateSeats(seats) !== null || normalizeSeats(seats).some((seat, slot) => seat.name !== seats[slot].name)) return refuse("corrupt");
  if (!isSolo({ seats })) return refuse("not_solo");

  const { phase, game, holder, handoff } = session;
  const humans = humanSlots(seats);
  const name = save.name;
  if (!int(save.seenWeek) || save.seenWeek < 0 || !(name === null || (str(name) && normalizeSaveName(name) === name))) return refuse("corrupt");
  if (save.skipLeftover !== undefined && save.skipLeftover !== true) return refuse("corrupt");
  if (!int(session.seed) || session.seed < 0 || session.seed > 0xffff_ffff) return refuse("corrupt");
  if (!isContentVersion(save.contentVersion) || !isContentVersion(game.contentVersion) || !sameContentVersion(save.contentVersion, game.contentVersion)) return refuse("corrupt");
  // Solo: o único humano sempre tem o aparelho (nunca há passagem nem resumo como fase da sessão). Em andamento, o
  // jogador da vez é o humano: nenhum bot espera para jogar, então retomar não joga nada.
  if (phase !== "playing" || handoff !== null || holder !== humans[0]) return refuse("corrupt");
  if (game.phase === "playing" && game.turn !== humans[0]) return refuse("corrupt");

  if (game.weeks !== undefined && !isDuration(game.weeks)) return refuse("corrupt");
  const weeks = game.weeks ?? defaultWeeks;
  const contentChanged = !isCurrentContent(save.contentVersion);
  const limit = (value: number, problems: readonly SaveProblem[]) => (value > weeks ? [...problems, { kind: "range" as const, field: "seenWeek" }] : problems);
  // Manchete que saiu do jornal: a semana segue sem ela (o jornal não entra na versão do conteúdo).
  let candidate = retireNews(session as unknown as Session, tables);
  let problems = limit(save.seenWeek, inspectSession(candidate as unknown as Record<string, unknown>));
  // Formato quebrado: com o mesmo conteúdo é um texto danificado; com outro conteúdo, o mais provável é um save de uma
  // versão que gravava outros campos, que também não pode ser continuado.
  if (problems.some((problem) => problem.kind === "format")) return refuse(contentChanged ? "incompatible" : "corrupt", problems);
  if (contentChanged) {
    candidate = adaptSession(candidate, tables);
    problems = limit(save.seenWeek, inspectSession(candidate as unknown as Record<string, unknown>));
    if (problems.length > 0) return refuse("incompatible", problems);
  } else if (problems.length > 0) {
    return refuse("corrupt", problems);
  }
  return { ok: true, session: withCurrentResult(candidate), seenWeek: save.seenWeek, name, skipLeftover: save.skipLeftover === true, from: migrated.from, contentChanged };
}

/** O resultado de uma partida encerrada sai dos jogadores: recalculado, segue a pontuação de hoje. */
function withCurrentResult(session: Session): Session {
  const game = session.game;
  if (game === null || game.phase !== "ended") return session;
  return { ...session, game: { ...game, result: rankPlayers(game.players, game.weeks) } };
}
