import type { ContentVersion } from "../saveContent";
import type { CatchUp, TurnRecord, TurnStep } from "../turns";
import type { Action, BankOp, TravelMode, TravelPayment } from "../types";
import type { GameView } from "../view";
import { clockOptions, onlineConfig } from "./config";
import type { ClockOption } from "./config";

// Protocolo da sala online: as mensagens que o cliente manda e as que o servidor devolve, e a validação das que vêm do
// cliente. TS puro, sem DOM e sem rede: o cliente e o servidor importam o mesmo arquivo, e o formato (JSON com tipos
// simples) é o mesmo que um cliente em C#/Unity leria. Toda mensagem leva `v`, a versão do protocolo.

export const PROTOCOL_VERSION: number = onlineConfig.protocolVersion;

// ---------------------------------------------------------------------------------------------------------------------
// Cliente → servidor

/** Ação do jogador como o cliente a manda: a `Action` das regras. O `by` que vier é ignorado (vale o lugar da conexão). */
export type ClientAction = Action;

export type ClientMessage =
  /** Primeira mensagem de uma conexão: versão do protocolo e do conteúdo do cliente. */
  | { readonly v: number; readonly type: "hello"; readonly contentVersion: ContentVersion }
  /** Uma ação na vez do jogador. `id`: gerado pelo cliente; um `id` repetido recebe a mesma resposta, sem aplicar de novo. */
  | { readonly v: number; readonly type: "act"; readonly id: string; readonly action: ClientAction }
  /** "Estou pronto": o relógio da vez começa agora (senão, depois de `readyGraceSeconds`). */
  | { readonly v: number; readonly type: "ready" }
  /** Anfitrião, no saguão: tira quem está na posição `member` da lista do saguão. */
  | { readonly v: number; readonly type: "kick"; readonly member: number }
  /** Anfitrião, no saguão: escolhe o relógio. */
  | { readonly v: number; readonly type: "options"; readonly clock: ClockOption }
  /** Anfitrião, no saguão: começa a partida. */
  | { readonly v: number; readonly type: "start" }
  /** Sair: no saguão libera a vaga; na partida o lugar fica no automático de vez. */
  | { readonly v: number; readonly type: "leave" }
  /** Anfitrião, depois do fim da partida: volta ao saguão com quem continua conectado (partida nova, semente nova). */
  | { readonly v: number; readonly type: "again" };

/** Corpo de `POST /api/rooms` e `POST /api/rooms/:code/join`. */
export interface NameRequest {
  readonly name: string;
}

// ---------------------------------------------------------------------------------------------------------------------
// Servidor → cliente

/** Um humano no saguão, como todos o veem. */
export interface LobbyMemberView {
  readonly name: string;
  readonly connected: boolean;
}

export interface LobbyView {
  readonly code: string;
  /** Posição de quem recebe na lista (`members`). */
  readonly you: number;
  /** Posição do anfitrião na lista. */
  readonly host: number;
  readonly members: readonly LobbyMemberView[];
  readonly clock: ClockOption;
  readonly minHumans: number;
  readonly maxHumans: number;
}

/** Um lugar da partida, como todos o veem: nome, humano ou bot e a presença. */
export interface SeatView {
  readonly name: string;
  readonly kind: "human" | "bot";
  /** `null` nos bots. */
  readonly connected: boolean | null;
  /** Humano jogado pelo `autoProfile` (caiu há mais de `autoAfterSeconds` ou saiu). */
  readonly auto: boolean;
  /** Saiu da partida de propósito. */
  readonly left: boolean;
}

/** Uma vez (de um humano) em que o `autoProfile` jogou pelo lugar, no todo ou em parte. Público: aparece marcada. */
export interface AutoTurn {
  readonly player: number;
  readonly week: number;
}

/** Relógio da vez em andamento. O tempo vai em ms restantes, nunca como horário (os relógios dos aparelhos diferem). */
export interface ClockView {
  readonly player: number;
  /** `null` = sem relógio. */
  readonly limitMs: number | null;
  /** `null` = sem relógio. Antes de começar a contar, é o tempo inteiro. */
  readonly remainingMs: number | null;
  /** O relógio já conta (o jogador disse `ready` ou a espera passou). */
  readonly running: boolean;
}

export type GameReason = "welcome" | "start" | "update";

export type CloseReason = "expired" | "lifetime" | "abandoned" | "empty" | "content";

/** `rate_limited` vem do transporte (mensagens demais por segundo na conexão), não da sala. */
export type ErrorCode = "bad_message" | "wrong_phase" | "not_host" | "not_in_room" | "bad_target" | "not_enough_humans" | "rate_limited";

export type ServerMessage =
  | { readonly v: number; readonly type: "lobby"; readonly lobby: LobbyView }
  /**
   * A tela de quem recebe: a própria `viewFor`, os lugares e o relógio. `live`: a vez em andamento até aqui, na versão que
   * quem recebe pode ver (só no `welcome`). `catchUp`: "desde a sua última vez" (no `welcome` e quando a vez dele começa).
   */
  | {
      readonly v: number;
      readonly type: "game";
      readonly reason: GameReason;
      readonly seq: number;
      readonly you: number;
      /** Lugar do anfitrião na partida (quem pode pedir "Jogar de novo" no fim); `null` se ele não está mais na sala. */
      readonly host: number | null;
      readonly view: GameView;
      readonly seats: readonly SeatView[];
      readonly clock: ClockView | null;
      readonly live: TurnRecord | null;
      readonly catchUp: CatchUp | null;
      /** Vezes de humanos jogadas pelo automático nesta partida (para marcá-las no replay e nas últimas jogadas). */
      readonly autoTurns: readonly AutoTurn[];
    }
  /**
   * Passos novos da vez de um humano (mascarados por `publicStep` para os outros; completos para o dono). `auto`: estes
   * passos foram jogados pelo automático (quem caiu ou saiu).
   */
  | { readonly v: number; readonly type: "steps"; readonly seq: number; readonly player: number; readonly week: number; readonly steps: readonly TurnStep[]; readonly done: boolean; readonly auto: boolean }
  /** A vez inteira de um bot (nada de bot é segredo). */
  | { readonly v: number; readonly type: "turn"; readonly seq: number; readonly turn: TurnRecord }
  | { readonly v: number; readonly type: "accepted"; readonly id: string; readonly seq: number }
  | { readonly v: number; readonly type: "rejected"; readonly id: string; readonly reason: string }
  | { readonly v: number; readonly type: "error"; readonly code: ErrorCode }
  /** Versão do protocolo ou do conteúdo diferente: "Atualize a página". */
  | { readonly v: number; readonly type: "outdated" }
  /** O anfitrião tirou quem recebe do saguão. */
  | { readonly v: number; readonly type: "kicked" }
  /** Do transporte: o mesmo lugar abriu outra conexão (outra aba); esta fecha. */
  | { readonly v: number; readonly type: "replaced" }
  | { readonly v: number; readonly type: "restarting" }
  | { readonly v: number; readonly type: "closed"; readonly reason: CloseReason };

// ---------------------------------------------------------------------------------------------------------------------
// Validação (à mão: sem dependência, fácil de portar)

const travelModes: readonly TravelMode[] = ["foot", "bus", "car"];
const travelPayments: readonly TravelPayment[] = ["ticket", "cash", "pass"];
const bankOps: readonly BankOp[] = ["deposit", "withdraw", "borrow", "repay"];
const contentKeys = ["balance", "map", "catalog", "events", "jobs"] as const;

type Plain = Readonly<Record<string, unknown>>;

function isPlain(value: unknown): value is Plain {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/** Só as chaves obrigatórias e as opcionais, nenhuma a mais. */
function hasKeys(value: Plain, required: readonly string[], optional: readonly string[] = []): boolean {
  const keys = Object.keys(value);
  return required.every((key) => keys.includes(key)) && keys.every((key) => required.includes(key) || optional.includes(key));
}

const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= onlineConfig.maxString;
const isInt = (value: unknown, min: number, max: number): value is number => Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
const optional = (value: unknown, check: (value: unknown) => boolean) => value === undefined || check(value);
const oneOf = <T>(list: readonly T[]) => (value: unknown): value is T => list.includes(value as T);

const seatIndex = (value: unknown) => isInt(value, 0, onlineConfig.seats - 1);

/** Confere a forma de uma `Action` e a devolve sem `by` (o servidor põe o lugar da conexão). `null` = forma inválida. */
export function parseAction(raw: unknown): ClientAction | null {
  if (!isPlain(raw) || typeof raw.type !== "string") return null;
  if (!optional(raw.by, seatIndex)) return null;
  const extra = ["by"];
  switch (raw.type) {
    case "Walk":
      if (!hasKeys(raw, ["type", "to"], ["mode", "pay", ...extra]) || !isText(raw.to)) return null;
      if (!optional(raw.mode, oneOf(travelModes)) || !optional(raw.pay, oneOf(travelPayments))) return null;
      return { type: "Walk", to: raw.to, ...(raw.mode !== undefined ? { mode: raw.mode as TravelMode } : {}), ...(raw.pay !== undefined ? { pay: raw.pay as TravelPayment } : {}) };
    case "DoAction": {
      if (!hasKeys(raw, ["type", "placeId", "actionId"], ["params", ...extra]) || !isText(raw.placeId) || !isText(raw.actionId)) return null;
      if (raw.params === undefined) return { type: "DoAction", placeId: raw.placeId, actionId: raw.actionId };
      const params = raw.params;
      if (!isPlain(params) || !hasKeys(params, ["jobId"]) || !isText(params.jobId)) return null;
      return { type: "DoAction", placeId: raw.placeId, actionId: raw.actionId, params: { jobId: params.jobId } };
    }
    case "ChooseEvent":
      if (!hasKeys(raw, ["type", "eventId", "optionIndex"], extra) || !isText(raw.eventId) || !isInt(raw.optionIndex, 0, 15)) return null;
      return { type: "ChooseEvent", eventId: raw.eventId, optionIndex: raw.optionIndex };
    case "Bank":
      if (!hasKeys(raw, ["type", "op", "amount"], extra) || !oneOf(bankOps)(raw.op) || !isInt(raw.amount, 1, 1_000_000)) return null;
      return { type: "Bank", op: raw.op, amount: raw.amount };
    case "ChooseRole":
      if (!hasKeys(raw, ["type", "roleId"], extra) || !isText(raw.roleId)) return null;
      return { type: "ChooseRole", roleId: raw.roleId };
    case "Prank":
      if (!hasKeys(raw, ["type", "effect", "target"], ["placeId", ...extra]) || !isText(raw.effect) || !seatIndex(raw.target) || !optional(raw.placeId, isText)) return null;
      return { type: "Prank", effect: raw.effect, target: raw.target as number, ...(raw.placeId !== undefined ? { placeId: raw.placeId as string } : {}) };
    case "ResolveFine":
      if (!hasKeys(raw, ["type", "pay"], extra) || typeof raw.pay !== "boolean") return null;
      return { type: "ResolveFine", pay: raw.pay };
    case "CloseRentNotice":
    case "EndWeek":
    case "BuyInsurance":
    case "DismissPranks":
      return hasKeys(raw, ["type"], extra) ? { type: raw.type } : null;
    default:
      return null;
  }
}

function parseContentVersion(raw: unknown): ContentVersion | null {
  if (!isPlain(raw) || !hasKeys(raw, contentKeys)) return null;
  if (!contentKeys.every((key) => isInt(raw[key], 0, 1_000_000))) return null;
  return { balance: raw.balance as number, map: raw.map as number, catalog: raw.catalog as number, events: raw.events as number, jobs: raw.jobs as number };
}

/** Por que uma mensagem do cliente não vale: forma errada, ou de outra versão do protocolo. */
export type ParseError = "bad_message" | "outdated";
export type ParseResult = { readonly ok: true; readonly message: ClientMessage } | { readonly ok: false; readonly error: ParseError };

const bad: ParseResult = { ok: false, error: "bad_message" };

/** Confere uma mensagem do cliente já lida do JSON. Campos a mais, tipos errados e strings longas dão `bad_message`. */
export function parseClientMessage(raw: unknown): ParseResult {
  if (!isPlain(raw)) return bad;
  if (!Number.isInteger(raw.v)) return bad;
  if (raw.v !== PROTOCOL_VERSION) return { ok: false, error: "outdated" };
  const v = PROTOCOL_VERSION;
  const ok = (message: ClientMessage): ParseResult => ({ ok: true, message });
  switch (raw.type) {
    case "hello": {
      if (!hasKeys(raw, ["v", "type", "contentVersion"])) return bad;
      const contentVersion = parseContentVersion(raw.contentVersion);
      return contentVersion ? ok({ v, type: "hello", contentVersion }) : bad;
    }
    case "act": {
      if (!hasKeys(raw, ["v", "type", "id", "action"]) || !isText(raw.id)) return bad;
      const action = parseAction(raw.action);
      return action ? ok({ v, type: "act", id: raw.id, action }) : bad;
    }
    case "kick":
      return hasKeys(raw, ["v", "type", "member"]) && seatIndex(raw.member) ? ok({ v, type: "kick", member: raw.member as number }) : bad;
    case "options":
      return hasKeys(raw, ["v", "type", "clock"]) && oneOf(clockOptions)(raw.clock) ? ok({ v, type: "options", clock: raw.clock }) : bad;
    case "ready":
    case "start":
    case "leave":
    case "again":
      return hasKeys(raw, ["v", "type"]) ? ok({ v, type: raw.type }) : bad;
    default:
      return bad;
  }
}

/** Lê o texto de uma mensagem do cliente (tamanho, JSON e forma). */
export function decodeClientMessage(text: string): ParseResult {
  if (text.length > onlineConfig.maxMessageChars) return bad;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return bad;
  }
  return parseClientMessage(raw);
}

/** Normaliza um nome digitado: NFKC, sem caracteres de controle, espaços aparados e únicos. */
export function normalizeName(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/gu, "")
    .trim()
    .replace(/\s+/g, " ");
}

export type NameRefusal = "empty_name" | "name_too_long";

/** Confere o corpo de criar ou entrar: `{ name }`, com o nome já normalizado. */
export function parseNameRequest(raw: unknown): { readonly ok: true; readonly name: string } | { readonly ok: false; readonly error: "bad_message" | NameRefusal } {
  if (!isPlain(raw) || !hasKeys(raw, ["name"]) || typeof raw.name !== "string" || raw.name.length > onlineConfig.maxString * 4) return { ok: false, error: "bad_message" };
  const name = normalizeName(raw.name);
  if (name === "") return { ok: false, error: "empty_name" };
  if (name.length > onlineConfig.nameMaxLength) return { ok: false, error: "name_too_long" };
  return { ok: true, name };
}
