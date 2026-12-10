import { act } from "@testing-library/react";
import { onlineConfig, roomInfo, roomReduce } from "../rules/online";
import type { ClientMessage, Room, RoomInput, ServerMessage } from "../rules/online";
import { liveFromEnv } from "../viewkit/live";
import type { LiveClient, LiveDeps, SocketLike } from "../viewkit/live";

// Servidor de sala falso para os testes de interface: o núcleo de verdade (`roomReduce`) atrás de um `fetch` e de um
// WebSocket falsos, com as mesmas rotas, códigos HTTP e recusas do servidor. O navegador do teste é um só (o "cookie"
// dele é `browserMember`); os outros humanos entram e conectam por métodos do teste.

export const API = "https://api.exemplo.test";
export const ORIGIN = "https://jogo.exemplo.test";

const refusalStatus: Record<string, number> = {
  not_found: 404, no_room: 404, wrong_phase: 409, room_full: 409, duplicate_name: 409, empty_name: 400, name_too_long: 400, rate_limited: 429, full: 503,
};

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

export class FakeSocket implements SocketLike {
  readyState = 0;
  onopen: SocketLike["onopen"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onclose: SocketLike["onclose"] = null;
  onerror: SocketLike["onerror"] = null;
  /** Tudo o que o cliente mandou, já lido. */
  readonly sent: ClientMessage[] = [];
  /** Tudo o que o servidor entregou a este socket (o que o cliente guarda vem só daqui). */
  readonly received: ServerMessage[] = [];
  closedByClient = false;

  constructor(readonly url: string, private readonly server: FakeLiveServer, readonly member: string | null) {}

  send(data: string): void {
    const message = JSON.parse(data) as ClientMessage;
    this.sent.push(message);
    if (!this.member) return;
    // Rede lenta: a mensagem fica parada até o teste soltar (`release`).
    if (this.server.hold) this.server.held.push({ member: this.member, text: data });
    else this.server.apply({ type: "message", member: this.member, text: data });
  }

  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.closedByClient = true;
    if (this.member) this.server.dropSocket(this.member, this);
  }

  /** O servidor entrega uma mensagem. */
  deliver(message: ServerMessage): void {
    this.received.push(message);
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  /** O servidor (ou a rede) fecha a conexão. */
  serverClose(code: number, reason: string): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}

export class FakeLiveServer {
  room: Room | null = null;
  now = 1_000_000;
  healthy = true;
  /** `Member.id` do navegador do teste (o cookie do lugar), por código de sala. */
  browserMember: string | null = null;
  /** Próximas respostas de `join`/`GET` recusadas por limite (com `retry-after`). */
  rateLimit: { readonly retryAfter: number } | null = null;
  readonly sockets: FakeSocket[] = [];
  readonly requests: { method: string; url: string; body: unknown; credentials?: RequestCredentials }[] = [];
  /** Mensagens que os outros humanos (não o navegador) receberam. */
  readonly guestInbox = new Map<string, ServerMessage[]>();
  /** Segura as mensagens do navegador (rede lenta) até `release`. */
  hold = false;
  readonly held: { member: string; text: string }[] = [];
  /** Muda a partida antes de cada entrada (planta sentinelas, põe alguém num lugar). Só o servidor a vê. */
  plant: ((room: Room) => Room) | null = null;
  /** Esperas que o cliente agendou (a reconexão), na ordem. O teste as solta com `runTimers`. */
  readonly timers: { readonly run: () => void; readonly ms: number; cancelled: boolean; done: boolean }[] = [];
  /** Quem o cliente avisa quando a aba volta a ficar visível ou a rede volta (`resume`). */
  private resumers: (() => void)[] = [];
  reloads = 0;
  private actions = 0;
  private readonly open = new Map<string, FakeSocket>();
  private nextId = 1;

  constructor(readonly code = "K7P2QX") {}

  readonly fetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as unknown) : undefined;
    this.requests.push({ method, url, body, credentials: init?.credentials });
    if (!this.healthy) throw new TypeError("Failed to fetch");
    const path = url.slice(`${API}/api`.length);
    if (path === "/health") return json({ ok: true });
    if (method === "POST" && path === "/rooms") {
      const name = (body as { name: string }).name;
      const member = this.id();
      const result = this.reduce({ type: "create", member, name, code: this.code, seed: 7 });
      if (!result.room) return json({ error: result.refusal, message: "recusado" }, refusalStatus[result.refusal ?? "empty_name"] ?? 400);
      this.browserMember = member;
      return json({ code: this.code, room: roomInfo(this.room!) }, 201);
    }
    const match = /^\/rooms\/([^/]+)(\/join)?$/.exec(path);
    if (!match) return json({ error: "not_found", message: "Sala não encontrada." }, 404);
    if (this.rateLimit) return json({ error: "rate_limited", message: "Muitas tentativas." }, 429, { "retry-after": String(this.rateLimit.retryAfter) });
    const code = decodeURIComponent(match[1]);
    if (!this.room || code !== this.room.code || this.room.phase === "closed") return json({ error: "not_found", message: "Sala não encontrada." }, 404);
    const mine = this.browserMember !== null && this.room.members.some((member) => member.id === this.browserMember);
    if (!match[2]) return json({ ...roomInfo(this.room), member: mine });
    if (mine) return json({ code, room: roomInfo(this.room) });
    const member = this.id();
    const refusal = this.join(member, (body as { name: string }).name);
    if (refusal) return json({ error: refusal, message: "recusado" }, refusalStatus[refusal] ?? 400);
    this.browserMember = member;
    return json({ code, room: roomInfo(this.room) });
  };

  /** Abre o WebSocket do navegador (como o `new WebSocket(url)`): conecta no próximo passo, como a rede. */
  readonly socket = (url: string): SocketLike => {
    const member = this.browserMember;
    const socket = new FakeSocket(url, this, member);
    this.sockets.push(socket);
    queueMicrotask(() => {
      if (socket.readyState !== 0) return;
      socket.readyState = 1;
      if (member) this.open.set(member, socket);
      socket.onopen?.({});
      if (member) this.apply({ type: "connect", member });
    });
    return socket;
  };

  /** O cliente do teste, montado como em src/main.tsx, mas com o fetch e o WebSocket falsos. */
  client(deps: Partial<LiveDeps> = {}): LiveClient {
    return liveFromEnv(API, "1", {
      fetch: this.fetch,
      socket: this.socket,
      origin: ORIGIN,
      schedule: (run, ms) => {
        const timer = { run, ms, cancelled: false, done: false };
        this.timers.push(timer);
        return () => {
          timer.cancelled = true;
        };
      },
      now: () => this.now,
      random: () => 0.5,
      onResume: (run) => {
        this.resumers.push(run);
        return () => {
          this.resumers = this.resumers.filter((other) => other !== run);
        };
      },
      reload: () => {
        this.reloads++;
      },
      ...deps,
    })!;
  }

  /** As esperas agendadas que ainda vão rodar (em ms). */
  get pendingTimers(): number[] {
    return this.timers.filter((timer) => !timer.cancelled && !timer.done).map((timer) => timer.ms);
  }

  /** O tempo passa: as esperas agendadas rodam (o relógio do aparelho anda o tanto de cada uma). */
  async runTimers(): Promise<void> {
    await act(async () => {
      for (const timer of this.timers.filter((candidate) => !candidate.cancelled && !candidate.done)) {
        timer.done = true;
        this.now += timer.ms;
        timer.run();
      }
    });
  }

  /** A aba volta a ficar visível (ou a rede volta). */
  async resume(): Promise<void> {
    await act(async () => {
      for (const run of [...this.resumers]) run();
    });
  }

  /** A rede derruba a conexão do navegador do teste (a sala vê a queda; o cliente vê o socket fechar). */
  async dropBrowser(code = 1006): Promise<void> {
    const socket = this.browserSocket;
    if (!socket) throw new Error("sem conexão aberta");
    await act(async () => {
      this.dropSocket(this.browserMember!, socket);
      socket.serverClose(code, "");
    });
  }

  private id(): string {
    return `m${this.nextId++}`;
  }

  private reduce(input: RoomInput) {
    if (this.plant && this.room?.game) this.room = this.plant(this.room);
    const result = roomReduce(this.room, input, this.now);
    if (result.room) this.room = result.room;
    for (const { to, message } of result.outbox) {
      const socket = this.open.get(to);
      if (socket) socket.deliver(message);
      else this.guestInbox.set(to, [...(this.guestInbox.get(to) ?? []), message]);
    }
    // Como o transporte: quem não está mais na sala perde a conexão.
    for (const [member, socket] of [...this.open]) {
      if (this.room?.members.some((candidate) => candidate.id === member)) continue;
      this.open.delete(member);
      socket.serverClose(1000, "left");
    }
    return result;
  }

  apply(input: RoomInput) {
    return this.reduce(input);
  }

  dropSocket(member: string, socket: FakeSocket): void {
    if (this.open.get(member) !== socket) return;
    this.open.delete(member);
    this.reduce({ type: "disconnect", member });
  }

  private join(member: string, name: string): string | null {
    const before = this.room;
    const result = this.reduce({ type: "join", member, name });
    if (result.refusal) return result.refusal;
    return result.room === before ? "empty_name" : null;
  }

  /** Cria a sala por outro navegador (o anfitrião não é o navegador do teste). */
  hostedBy(name: string, connected = true): string {
    const member = this.id();
    this.reduce({ type: "create", member, name, code: this.code, seed: 7 });
    if (connected) this.reduce({ type: "connect", member });
    return member;
  }

  /** Outro humano entra (e conecta, se `connected`). Fora do `act` do React se a tela já está montada: use `guest`. */
  addGuest(name: string, connected = true): string {
    const member = this.id();
    const refusal = this.join(member, name);
    if (refusal) throw new Error(`entrada recusada: ${refusal}`);
    if (connected) this.reduce({ type: "connect", member });
    return member;
  }

  /** Mesma coisa, dentro do `act` (a tela recebe o saguão novo). */
  async guest(name: string, connected = true): Promise<string> {
    let member = "";
    await act(async () => {
      member = this.addGuest(name, connected);
    });
    return member;
  }

  /** Uma entrada qualquer na sala, dentro do `act`. */
  async input(input: RoomInput): Promise<void> {
    await act(async () => {
      this.reduce(input);
    });
  }

  /** O que um humano mandaria pelo socket (outro aparelho). */
  async message(member: string, message: Record<string, unknown>): Promise<void> {
    await this.input({ type: "message", member, text: JSON.stringify({ v: onlineConfig.protocolVersion, ...message }) });
  }

  /** Aplica `plant` agora (sem entrada nem mensagem): o teste lê a sala como o servidor a vê. */
  replant(): void {
    if (this.plant && this.room?.game) this.room = this.plant(this.room);
  }

  /** Uma jogada de outro humano (outro aparelho), com um `id` novo. */
  async act(member: string, action: Record<string, unknown>): Promise<void> {
    await this.message(member, { type: "act", id: `outro-${++this.actions}`, action });
  }

  /** Solta as mensagens que o navegador mandou enquanto a rede estava parada. */
  async release(): Promise<void> {
    this.hold = false;
    const queued = this.held.splice(0);
    await act(async () => {
      for (const entry of queued) this.reduce({ type: "message", member: entry.member, text: entry.text });
    });
  }

  /** Tudo o que o navegador recebeu, em todas as conexões. */
  get browserReceived(): ServerMessage[] {
    return this.sockets.flatMap((socket) => socket.received);
  }

  /** O socket aberto do navegador do teste. */
  get browserSocket(): FakeSocket | undefined {
    return [...this.sockets].reverse().find((socket) => socket.readyState === 1);
  }
}
