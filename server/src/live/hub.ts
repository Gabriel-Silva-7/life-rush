import { randomInt, randomUUID } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import type { WebSocket } from "ws";
import { decodeClientMessage, nextDeadline, PROTOCOL_VERSION, roomCodeFrom, roomReduce, onlineConfig } from "../../../rules/online/index.js";
import type { Outgoing, ReduceResult, Room, RoomInput, ServerMessage } from "../../../rules/online/index.js";
import { hashToken, newToken } from "../crypto.js";
import type { LiveConfig } from "./config.js";

// Transporte da sala online: guarda as salas em memória (ainda sem persistência), entrega as entradas ao núcleo
// puro (`roomReduce`, em rules/online/) uma de cada vez e repassa a caixa de saída. O hub NÃO monta mensagem de jogo:
// cada conexão só recebe as mensagens que o núcleo endereçou ao humano dela (a própria `viewFor`, os passos mascarados
// dos outros e os dados da sala). As únicas mensagens próprias do transporte são `error rate_limited` e `replaced`.
// Uma conexão que recebe `outdated` (cliente de outra versão) é fechada logo depois: o cliente precisa atualizar a
// página, e o lugar segue como "caiu" até lá.

/** Fechamentos do transporte. 1008/1009/1012 são os códigos padrão; 4001 e 4002 são nossos. */
export const CLOSE = { normal: 1000, policy: 1008, tooBig: 1009, restart: 1012, replaced: 4001, outdated: 4002 } as const;

const v = PROTOCOL_VERSION;

/** Para os testes: trocar o relógio, o núcleo (plantar sentinelas) e observar o que o núcleo mandou. */
export interface HubHooks {
  readonly now?: () => number;
  readonly reduce?: (room: Room | null, input: RoomInput, now: number) => ReduceResult;
  readonly observe?: (code: string, input: RoomInput, result: ReduceResult) => void;
}

interface Conn {
  readonly socket: WebSocket;
  readonly member: string;
  readonly ip: string;
  alive: boolean;
  missed: number;
  tokens: number;
  refilledAt: number;
  drops: number;
  bad: number;
}

interface Entry {
  room: Room;
  readonly creatorIp: string;
  /** HMAC do token do lugar → `Member.id`. O token em si só existe no cookie do navegador. */
  readonly seats: Map<string, string>;
  readonly conns: Map<string, Conn>;
  timer: NodeJS.Timeout | null;
}

export type CreateRefusal = "full" | "too_many_rooms" | "empty_name" | "name_too_long";
export type JoinRefusal = "no_room" | "wrong_phase" | "room_full" | "duplicate_name" | "empty_name" | "name_too_long";
const joinRefusals: readonly string[] = ["no_room", "wrong_phase", "room_full", "duplicate_name", "empty_name", "name_too_long"] satisfies JoinRefusal[];

export class LiveHub {
  private readonly rooms = new Map<string, Entry>();
  private readonly perIp = new Map<string, number>();
  private readonly pinger: NodeJS.Timeout;
  private readonly now: () => number;
  private readonly reduce: NonNullable<HubHooks["reduce"]>;

  constructor(
    private readonly config: LiveConfig,
    private readonly secret: string,
    private readonly log: FastifyBaseLogger,
    private readonly hooks: HubHooks = {},
  ) {
    this.now = hooks.now ?? Date.now;
    this.reduce = hooks.reduce ?? roomReduce;
    this.pinger = setInterval(() => this.pingAll(), config.pingMs);
    this.pinger.unref();
  }

  get openRooms(): number {
    return this.rooms.size;
  }

  /** A sala crua (só para testes e para os dados públicos da rota). */
  peek(code: string): Room | null {
    return this.rooms.get(code)?.room ?? null;
  }

  private seatHash(code: string, token: string): string {
    // Ligado ao código: o cookie de uma sala não vale em outra, e o hash não serve como sessão de conta.
    return hashToken(this.secret, `lr_seat:${code}:${token}`);
  }

  /** O `Member.id` dono do token nesta sala, ou `null`. */
  memberOf(code: string, token: string | undefined): string | null {
    const entry = this.rooms.get(code);
    if (!entry || !token) return null;
    const member = entry.seats.get(this.seatHash(code, token));
    return member && entry.room.members.some((candidate) => candidate.id === member) ? member : null;
  }

  private newCode(): string {
    for (let attempt = 0; attempt < 100; attempt++) {
      const code = roomCodeFrom(Array.from({ length: onlineConfig.codeLength }, () => randomInt(onlineConfig.codeAlphabet.length)));
      if (!this.rooms.has(code)) return code;
    }
    throw new Error("Não foi possível sortear um código de sala livre.");
  }

  create(name: string, ip: string): { ok: true; code: string; token: string } | { ok: false; refusal: CreateRefusal } {
    if (this.rooms.size >= this.config.maxRooms) return { ok: false, refusal: "full" };
    const mine = [...this.rooms.values()].filter((entry) => entry.creatorIp === ip).length;
    if (mine >= this.config.roomsPerIp) return { ok: false, refusal: "too_many_rooms" };
    const code = this.newCode();
    const member = randomUUID();
    const seed = this.config.testSeed ?? randomInt(2 ** 32);
    const input: RoomInput = { type: "create", member, name, code, seed };
    const result = this.reduce(null, input, this.now());
    this.hooks.observe?.(code, input, result);
    if (!result.room) return { ok: false, refusal: result.refusal === "name_too_long" ? "name_too_long" : "empty_name" };
    const token = newToken();
    const entry: Entry = { room: result.room, creatorIp: ip, seats: new Map([[this.seatHash(code, token), member]]), conns: new Map(), timer: null };
    this.rooms.set(code, entry);
    this.schedule(code, entry);
    this.log.info({ room: code }, "sala criada");
    return { ok: true, code, token };
  }

  join(code: string, name: string): { ok: true; token: string } | { ok: false; refusal: JoinRefusal } {
    const entry = this.rooms.get(code);
    if (!entry) return { ok: false, refusal: "no_room" };
    const member = randomUUID();
    const result = this.apply(code, entry, { type: "join", member, name });
    if (result.refusal || !result.room?.members.some((candidate) => candidate.id === member)) {
      const refusal = result.refusal && joinRefusals.includes(result.refusal) ? (result.refusal as JoinRefusal) : "empty_name";
      return { ok: false, refusal };
    }
    const token = newToken();
    entry.seats.set(this.seatHash(code, token), member);
    return { ok: true, token };
  }

  /** Cabe mais uma conexão deste IP? */
  canConnect(ip: string): boolean {
    return (this.perIp.get(ip) ?? 0) < this.config.connectionsPerIp;
  }

  /** Liga um socket já aberto ao humano `member` da sala `code`. */
  attach(code: string, member: string, socket: WebSocket, ip: string): void {
    const entry = this.rooms.get(code);
    if (!entry) {
      socket.close(CLOSE.normal, "no_room");
      return;
    }
    const conn: Conn = { socket, member, ip, alive: true, missed: 0, tokens: this.config.messageBurst, refilledAt: this.now(), drops: 0, bad: 0 };
    this.perIp.set(ip, (this.perIp.get(ip) ?? 0) + 1);
    const previous = entry.conns.get(member);
    entry.conns.set(member, conn);
    if (previous) {
      // Outra aba do mesmo lugar: vale a conexão mais nova.
      this.sendRaw(previous.socket, { v, type: "replaced" });
      previous.socket.close(CLOSE.replaced, "replaced");
    }
    socket.on("pong", () => {
      conn.alive = true;
      conn.missed = 0;
    });
    socket.on("message", (data, isBinary) => this.onMessage(code, conn, isBinary ? null : data.toString("utf8")));
    socket.on("close", () => this.onClose(code, conn));
    socket.on("error", () => socket.terminate());
    this.apply(code, entry, { type: "connect", member });
    this.log.info({ room: code }, "conexão aberta");
  }

  private onMessage(code: string, conn: Conn, text: string | null): void {
    const entry = this.rooms.get(code);
    if (!entry || entry.conns.get(conn.member) !== conn) return;
    // Taxa por conexão: balde de fichas (`messagesPerSecond`, rajada `messageBurst`).
    const now = this.now();
    conn.tokens = Math.min(this.config.messageBurst, conn.tokens + ((now - conn.refilledAt) / 1000) * this.config.messagesPerSecond);
    conn.refilledAt = now;
    if (conn.tokens < 1) {
      conn.drops++;
      if (conn.drops === 1) this.sendRaw(conn.socket, { v, type: "error", code: "rate_limited" });
      if (conn.drops >= this.config.messageBurst) conn.socket.close(CLOSE.policy, "rate_limited");
      return;
    }
    conn.tokens -= 1;
    conn.drops = 0;
    // Forma: o núcleo valida e responde `bad_message`; o transporte só conta as seguidas para fechar.
    const parsed = text === null ? null : decodeClientMessage(text);
    conn.bad = parsed?.ok ? 0 : conn.bad + 1;
    // "Jogar de novo" recomeça a partida: a semente nova vem daqui (`crypto`), como ao criar a sala.
    const seed = parsed?.ok && parsed.message.type === "again" ? (this.config.testSeed ?? randomInt(2 ** 32)) : undefined;
    if (text !== null) this.apply(code, entry, { type: "message", member: conn.member, text, ...(seed === undefined ? {} : { seed }) });
    else this.sendRaw(conn.socket, { v, type: "error", code: "bad_message" });
    if (conn.bad >= onlineConfig.badMessagesBeforeClose) conn.socket.close(CLOSE.policy, "bad_message");
  }

  private onClose(code: string, conn: Conn): void {
    this.perIp.set(conn.ip, (this.perIp.get(conn.ip) ?? 1) - 1);
    if ((this.perIp.get(conn.ip) ?? 0) <= 0) this.perIp.delete(conn.ip);
    const entry = this.rooms.get(code);
    // Uma conexão substituída (outra aba) não derruba o lugar.
    if (!entry || entry.conns.get(conn.member) !== conn) return;
    entry.conns.delete(conn.member);
    this.apply(code, entry, { type: "disconnect", member: conn.member });
    this.log.info({ room: code }, "conexão fechada");
  }

  /** Uma entrada para a sala: o núcleo decide, o hub entrega e reagenda o próximo `tick`. Síncrono = serial por sala. */
  private apply(code: string, entry: Entry, input: RoomInput): ReduceResult {
    const result = this.reduce(entry.room, input, this.now());
    this.hooks.observe?.(code, input, result);
    if (!result.room) return result;
    entry.room = result.room;
    this.deliver(entry, result.outbox);
    // Quem não está mais na sala (tirado ou saiu do saguão) perde o lugar e a conexão.
    for (const [hash, member] of entry.seats) {
      if (entry.room.members.some((candidate) => candidate.id === member)) continue;
      entry.seats.delete(hash);
      const conn = entry.conns.get(member);
      if (conn) {
        entry.conns.delete(member);
        conn.socket.close(CLOSE.normal, "left");
      }
    }
    if (entry.room.phase === "closed") this.dispose(code, entry, CLOSE.normal, "closed");
    else this.schedule(code, entry);
    return result;
  }

  /** Cada mensagem vai SÓ para a conexão do humano a quem o núcleo a endereçou. */
  private deliver(entry: Entry, outbox: readonly Outgoing[]): void {
    for (const { to, message } of outbox) {
      const conn = entry.conns.get(to);
      if (!conn) continue;
      this.sendRaw(conn.socket, message);
      if (message.type === "outdated") conn.socket.close(CLOSE.outdated, "outdated");
    }
  }

  private sendRaw(socket: WebSocket, message: ServerMessage): void {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
  }

  /** Agenda o próximo `tick` útil (queda, relógio, anfitrião, vencimento). */
  private schedule(code: string, entry: Entry): void {
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
    const now = this.now();
    const at = nextDeadline(entry.room, now);
    if (at === null) return;
    entry.timer = setTimeout(() => this.tick(code), Math.min(Math.max(0, at - now), 2 ** 31 - 1));
    entry.timer.unref();
  }

  /** Passa o tempo numa sala (o timer chama; os testes também). */
  tick(code: string): void {
    const entry = this.rooms.get(code);
    if (entry) this.apply(code, entry, { type: "tick" });
  }

  private dispose(code: string, entry: Entry, closeCode: number, reason: string): void {
    if (entry.timer) clearTimeout(entry.timer);
    this.rooms.delete(code);
    for (const conn of entry.conns.values()) conn.socket.close(closeCode, reason);
    entry.conns.clear();
    this.log.info({ room: code }, "sala encerrada");
  }

  /** Ping a cada `pingMs`; quem não respondeu a `missedPongs` pings seguidos é derrubado (a sala vê a queda pelo `close`). */
  private pingAll(): void {
    for (const entry of this.rooms.values()) {
      for (const conn of entry.conns.values()) {
        if (!conn.alive) {
          conn.missed++;
          if (conn.missed >= onlineConfig.missedPongs) {
            conn.socket.terminate();
            continue;
          }
        }
        conn.alive = false;
        if (conn.socket.readyState === conn.socket.OPEN) conn.socket.ping();
      }
    }
  }

  /** Desligar o servidor: fecha tudo com 1012 (o cliente reconecta; sem persistência, a partida em memória se perde). */
  close(): void {
    clearInterval(this.pinger);
    for (const [code, entry] of [...this.rooms]) this.dispose(code, entry, CLOSE.restart, "restart");
  }
}
