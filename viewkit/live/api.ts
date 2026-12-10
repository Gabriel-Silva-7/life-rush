import type { RoomPhase } from "../../rules/online";

// Cliente HTTP da sala online. A base vem do build (VITE_API_URL); as chamadas levam `credentials: "include"` porque o
// lugar na sala é um cookie httpOnly que o servidor põe ao criar ou entrar (o JavaScript nunca o vê). Se a API não
// responde, o resultado é `offline` e o resto do jogo não muda.

/** Dados públicos de uma sala, para a tela de entrada. */
export interface RoomInfo {
  readonly code: string;
  readonly phase: RoomPhase;
  /** Nome do anfitrião (`null` se a sala ficou sem ninguém). */
  readonly host: string | null;
  readonly humans: number;
  readonly maxHumans: number;
  /** Este navegador já tem lugar na sala (cookie do lugar). */
  readonly member?: boolean;
}

export interface RoomCreated {
  readonly code: string;
  readonly room: RoomInfo;
}

export type LiveFailure = {
  readonly ok: false;
  /** `offline`: sem resposta da API; os outros vêm do campo `error` da resposta. */
  readonly code: string;
  readonly status: number;
  readonly message: string;
  /** Segundos até poder tentar de novo (cabeçalho `retry-after`). */
  readonly retryAfter?: number;
};
export type LiveResult<T> = { readonly ok: true; readonly data: T } | LiveFailure;

export interface LiveApi {
  /** A API responde? (`GET /api/health`) */
  health(): Promise<boolean>;
  create(name: string): Promise<LiveResult<RoomCreated>>;
  info(code: string): Promise<LiveResult<RoomInfo>>;
  join(code: string, name: string): Promise<LiveResult<RoomCreated>>;
}

/** Textos das recusas do servidor, pelo código (o texto do servidor só vale para códigos que não estão aqui). */
const refusalText: Readonly<Record<string, string>> = {
  offline: "Online indisponível: o servidor não respondeu. Tente de novo em instantes.",
  not_found: "Sala não encontrada. Confira o código ou peça um link novo.",
  no_room: "Sala não encontrada. Confira o código ou peça um link novo.",
  room_full: "A sala está cheia: já tem 4 pessoas.",
  wrong_phase: "A partida desta sala já começou. Não dá para entrar agora.",
  duplicate_name: "Já tem alguém com esse nome na sala. Escolha outro.",
  empty_name: "Digite um nome.",
  name_too_long: "O nome é longo demais.",
  full: "Servidores cheios. Tente de novo em instantes.",
  too_many_rooms: "Você já tem salas abertas demais. Feche uma antes de criar outra.",
};

function rateLimitedText(retryAfter: number | undefined): string {
  return retryAfter ? `Muitas tentativas. Espere ${retryAfter} s e tente de novo.` : "Muitas tentativas. Espere um pouco e tente de novo.";
}

/** Texto em pt-BR de uma falha da API. */
export function failureText(failure: Pick<LiveFailure, "code" | "message" | "retryAfter">): string {
  if (failure.code === "rate_limited") return rateLimitedText(failure.retryAfter);
  return refusalText[failure.code] ?? (failure.message || "Algo deu errado. Tente de novo.");
}

type Fetch = typeof fetch;

/** `base`: a URL da API até o prefixo, por exemplo `https://api.exemplo.com/api`. */
export function createLiveApi(base: string, fetchImpl: Fetch = (...args) => fetch(...args)): LiveApi {
  async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<LiveResult<T>> {
    let response: Response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        method,
        credentials: "include",
        headers: { accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      return { ok: false, code: "offline", status: 0, message: refusalText.offline };
    }
    let json: unknown = null;
    try {
      json = await response.json();
    } catch {
      json = null;
    }
    if (response.ok && json !== null && typeof json === "object") return { ok: true, data: json as T };
    const status = response.status;
    const error = (json && typeof json === "object" ? json : {}) as { error?: unknown; message?: unknown };
    const header = Number(response.headers.get("retry-after"));
    const retryAfter = Number.isFinite(header) && header > 0 ? Math.ceil(header) : undefined;
    // Proxy fora do ar, servidor reiniciando ou resposta sem o formato da API: conta como "sem resposta".
    const code = (status >= 502 && status <= 504) || typeof error.error !== "string" ? (status === 429 ? "rate_limited" : "offline") : error.error;
    const message = typeof error.message === "string" ? error.message : "";
    const failure = { code, status, message, ...(retryAfter ? { retryAfter } : {}) };
    return { ok: false, ...failure, message: failureText(failure) };
  }
  const room = (code: string) => `/rooms/${encodeURIComponent(code)}`;
  return {
    async health() {
      try {
        const response = await fetchImpl(`${base}/health`, { method: "GET", credentials: "include", headers: { accept: "application/json" } });
        return response.ok;
      } catch {
        return false;
      }
    },
    create: (name) => call("POST", "/rooms", { name }),
    info: (code) => call("GET", room(code)),
    join: (code, name) => call("POST", `${room(code)}/join`, { name }),
  };
}
