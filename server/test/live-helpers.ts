import { WebSocket } from "ws";
import { PROTOCOL_VERSION } from "../../rules/online/index.js";
import type { ServerMessage } from "../../rules/online/index.js";
import { ORIGIN, startHarness } from "./helpers.js";
import type { Harness } from "./helpers.js";
import type { HubHooks } from "../src/live/hub.js";

// Clientes reais (ws + fetch) contra o app numa porta efêmera, como um navegador: guardam o cookie do lugar, mandam o
// Origin e um IP próprio em CF-Connecting-IP (o servidor dos testes confia nele como atrás do túnel da Cloudflare).

export const LIVE_ENV = {
  LIVE_ENABLED: "true",
  TRUST_PROXY: "1",
  CLIENT_IP_HEADER: "cf-connecting-ip",
};

export interface LiveHarness extends Harness {
  base: string;
}

export async function startLive(env: Record<string, string> = {}, live?: HubHooks, resetDb = true): Promise<LiveHarness> {
  const h = await startHarness({ ...LIVE_ENV, ...env }, { live, resetDb });
  await h.app.listen({ host: "127.0.0.1", port: 0 });
  const address = h.app.server.address();
  if (!address || typeof address === "string") throw new Error("sem porta");
  return Object.assign(h, { base: `http://127.0.0.1:${address.port}` });
}

export const send = (socket: WebSocket, message: unknown) => socket.send(typeof message === "string" ? message : JSON.stringify(message));
export const msg = (body: Record<string, unknown>) => ({ v: PROTOCOL_VERSION, ...body });

export interface HttpReply {
  status: number;
  json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  setCookie: string[];
}

export class LiveClient {
  /** Cookie do lugar por código de sala (o navegador o manda só para `Path=/api/rooms/<código>`). */
  readonly cookies = new Map<string, string>();
  socket: WebSocket | null = null;
  /** Tudo o que chegou por este socket, cru e lido. */
  raw: string[] = [];
  inbox: ServerMessage[] = [];
  pings = 0;
  closed: { code: number; reason: string } | null = null;
  private waiters: (() => void)[] = [];

  constructor(readonly h: LiveHarness, readonly ip: string) {}

  async http(method: "GET" | "POST", path: string, body?: unknown, options: { origin?: string | null; cookie?: string } = {}): Promise<HttpReply> {
    const headers: Record<string, string> = { "cf-connecting-ip": this.ip };
    if (options.origin !== null) headers.origin = options.origin ?? ORIGIN;
    const code = /^\/api\/rooms\/([^/]+)/.exec(path)?.[1];
    const cookie = options.cookie ?? (code ? this.cookies.get(code) : undefined);
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(this.h.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const setCookie = response.headers.getSetCookie();
    const text = await response.text();
    let json: unknown = null;
    try { json = JSON.parse(text); } catch { json = null; }
    const roomCode = (json as { code?: string } | null)?.code ?? code;
    for (const header of setCookie) if (roomCode) this.cookies.set(roomCode, header.split(";")[0]);
    return { status: response.status, json, setCookie };
  }

  async create(name: string): Promise<string> {
    const reply = await this.http("POST", "/api/rooms", { name });
    if (reply.status !== 201) throw new Error(`criar sala: ${reply.status} ${JSON.stringify(reply.json)}`);
    return reply.json.code as string;
  }

  async join(code: string, name: string): Promise<HttpReply> {
    return this.http("POST", `/api/rooms/${code}/join`, { name });
  }

  /** Abre o WebSocket. Resolve com o status HTTP da recusa (403, 401…) ou 101 quando abre. */
  connect(code: string, options: { origin?: string | null; cookie?: string | null; autoPong?: boolean } = {}): Promise<number> {
    const headers: Record<string, string> = { "cf-connecting-ip": this.ip };
    const cookie = options.cookie === null ? undefined : (options.cookie ?? this.cookies.get(code));
    if (cookie) headers.cookie = cookie;
    const url = `${this.h.base.replace("http", "ws")}/api/rooms/${code}/ws`;
    const socket = new WebSocket(url, { headers, autoPong: options.autoPong ?? true, ...(options.origin === null ? {} : { origin: options.origin ?? ORIGIN }) });
    this.raw = [];
    this.inbox = [];
    this.closed = null;
    return new Promise((resolve) => {
      socket.on("unexpected-response", (_request, response) => resolve(response.statusCode ?? 0));
      socket.on("error", () => undefined);
      socket.on("open", () => {
        this.socket = socket;
        resolve(101);
      });
      socket.on("ping", () => this.pings++);
      socket.on("message", (data) => {
        const text = data.toString();
        this.raw.push(text);
        this.inbox.push(JSON.parse(text) as ServerMessage);
        this.wake();
      });
      socket.on("close", (closeCode, reason) => {
        this.closed = { code: closeCode, reason: reason.toString() };
        this.wake();
      });
    });
  }

  private wake() {
    const waiters = this.waiters;
    this.waiters = [];
    for (const waiter of waiters) waiter();
  }

  send(message: unknown) {
    send(this.socket!, message);
  }

  /** Espera uma condição sobre o que chegou (ou o fechamento), com prazo. */
  async until<T>(check: () => T | null | undefined | false, timeoutMs = 5000, what = "mensagem"): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = check();
      if (found) return found;
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`esperando ${what}: nada em ${timeoutMs} ms (último: ${this.raw.at(-1)?.slice(0, 200)})`);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(left, 200));
        this.waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }

  /** A primeira mensagem do tipo `type` a partir da posição `from` do inbox. */
  next<K extends ServerMessage["type"]>(type: K, from = 0, timeoutMs?: number, match: (message: Extract<ServerMessage, { type: K }>) => boolean = () => true) {
    return this.until(() => this.inbox.slice(from).find((message): message is Extract<ServerMessage, { type: K }> => message.type === type && match(message as Extract<ServerMessage, { type: K }>)), timeoutMs, type);
  }

  waitClose(timeoutMs = 5000) {
    return this.until(() => this.closed, timeoutMs, "fechamento");
  }

  close() {
    this.socket?.close();
  }
}
