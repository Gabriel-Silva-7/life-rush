import { EventEmitter } from "node:events";
import type { FastifyBaseLogger } from "fastify";
import { afterEach, expect, it, vi } from "vitest";
import type { WebSocket } from "ws";
import { PROTOCOL_VERSION } from "../../rules/online/index.js";
import type { ServerMessage } from "../../rules/online/index.js";
import { loadLiveConfig } from "../src/live/config.js";
import { LiveHub } from "../src/live/hub.js";

class Socket extends EventEmitter {
  readonly OPEN = 1;
  readonly readyState = this.OPEN;
  readonly messages: ServerMessage[] = [];
  close() { this.emit("close"); }
  ping() {}
  send(text: string) { this.messages.push(JSON.parse(text)); }
  input(type: string, fields = {}) {
    this.emit("message", Buffer.from(JSON.stringify({ v: PROTOCOL_VERSION, type, ...fields })), false);
  }
}

let hub: LiveHub | undefined;
afterEach(async () => {
  await hub?.close();
  vi.useRealTimers();
});

it("reagenda o prazo da vez no ready, inicia sem ready e limpa os timers ao fechar", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const config = loadLiveConfig({ LIVE_TEST_SEED: "23", LIVE_PING_SECONDS: "600" }, "test");
  hub = new LiveHub(config, "teste", { info() {} } as unknown as FastifyBaseLogger);
  const created = await hub.create("Ana", "ana");
  if (!created.ok) throw new Error(created.refusal);
  const { room: { code }, token } = created;
  const guest = await hub.join(code, "Bia", "bia");
  if (!guest.ok) throw new Error(guest.refusal);
  const sockets = [new Socket(), new Socket()];
  [token, guest.token].forEach((seatToken, index) => {
    hub!.attach(code, hub!.memberOf(code, seatToken)!, sockets[index] as unknown as WebSocket, "teste");
  });
  sockets[0].input("options", { clock: "fast" });
  sockets[0].input("start");
  const room = hub.peek(code)!;
  const active = room.members.findIndex((member) => member.seat === room.game!.turn);
  expect(vi.getTimerCount()).toBe(2);
  vi.advanceTimersByTime(5_000);
  sockets[active].input("ready");
  expect(sockets[1 - active].messages.at(-1)).toMatchObject({ type: "game", clock: { remainingMs: 90_000, running: true } });
  vi.advanceTimersByTime(90_000 - 1);
  expect(hub.peek(code)!.game!.turn).toBe(room.game!.turn);
  vi.advanceTimersByTime(1);
  expect(hub.peek(code)!.game!.turn).not.toBe(room.game!.turn);
  expect(sockets[active].messages.at(-1)).toMatchObject({ type: "game", clock: { remainingMs: 90_000, running: false } });
  vi.advanceTimersByTime(20_000);
  expect(sockets[active].messages.at(-1)).toMatchObject({ type: "game", clock: { remainingMs: 90_000, running: true } });

  const other = await hub.create("Caio", "caio");
  if (!other.ok) throw new Error(other.refusal);
  const socket = new Socket();
  hub.attach(other.room.code, hub.memberOf(other.room.code, other.token)!, socket as unknown as WebSocket, "caio");
  expect(vi.getTimerCount()).toBe(3);
  socket.input("leave");
  expect(hub.peek(other.room.code)).toBeNull();
  expect(vi.getTimerCount()).toBe(2);
  await hub.close();
  expect(vi.getTimerCount()).toBe(0);
});
