import { request as httpRequest } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { limitKey } from "../src/live/address.js";
import { loadLiveConfig } from "../src/live/config.js";
import { ORIGIN } from "./helpers.js";
import { LiveClient, msg, startLive } from "./live-helpers.js";
import type { LiveHarness } from "./live-helpers.js";

// Limites do online contra abuso: códigos adivinhados, IPv6 trocado a cada pedido, criação em massa, reconexões em
// rajada e quem volta ao saguão depois de ser tirado.

let h: LiveHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

async function live(env: Record<string, string> = {}, hooks?: Parameters<typeof startLive>[1]) {
  h = await startLive(env, hooks);
  return h;
}

const ip = (n: number) => `198.51.100.${n}`;

describe("chave de IP dos limites", () => {
  it("IPv4 como está; IPv4 escrito como IPv6 vale o IPv4; IPv6 pelo prefixo /64", () => {
    expect(limitKey("198.51.100.7")).toBe("198.51.100.7");
    expect(limitKey("::ffff:198.51.100.7")).toBe("198.51.100.7");
    expect(limitKey("::FFFF:198.51.100.7")).toBe("198.51.100.7");
    expect(limitKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
    expect(limitKey("2001:0db8:0001:0002::1")).toBe("2001:db8:1:2::/64");
    expect(limitKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(limitKey("2001:db8::")).toBe(limitKey("2001:db8:0:0:ffff::1"));
    expect(limitKey("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(limitKey("::1")).toBe("0:0:0:0::/64");
    expect(limitKey("64:ff9b::198.51.100.7")).toBe("64:ff9b:0:0::/64");
    expect(limitKey("2001:db8:1:3::1")).not.toBe(limitKey("2001:db8:1:2::1"));
    expect(limitKey("não é ip")).toBe("não é ip");
  });

  it("salas por IP somam todos os endereços do mesmo /64", async () => {
    const lh = await live({ LIVE_ROOMS_PER_IP: "1" });
    await new LiveClient(lh, "2001:db8:5:6::1").create("Ana");
    const same = await new LiveClient(lh, "2001:db8:5:6::2").http("POST", "/api/rooms", { name: "Ana" });
    expect([same.status, same.json.error]).toEqual([429, "too_many_rooms"]);
    expect((await new LiveClient(lh, "2001:db8:5:7::1").http("POST", "/api/rooms", { name: "Bia" })).status).toBe(201);
  });
});

describe("configuração", () => {
  it("padrões dos limites novos e números que viram zero são recusados", () => {
    const config = loadLiveConfig({}, "test");
    expect(config).toMatchObject({ createPerHourTotal: 120, lookupFailures: 10, connectPerMinute: 60, kickBanMinutes: 10 });
    expect(() => loadLiveConfig({ LIVE_MAX_ROOMS: "0.5" }, "test")).toThrow(/LIVE_MAX_ROOMS/);
    expect(() => loadLiveConfig({ LIVE_LOOKUP_FAILURES: "0" }, "test")).toThrow(/LIVE_LOOKUP_FAILURES/);
    expect(() => loadLiveConfig({ LIVE_CONNECT_PER_MINUTE: "abc" }, "test")).toThrow(/LIVE_CONNECT_PER_MINUTE/);
  });
});

describe("adivinhar códigos", () => {
  it("o upgrade responde igual para sala inexistente e para sala sem lugar", async () => {
    const lh = await live();
    const ana = new LiveClient(lh, ip(1));
    const code = await ana.create("Ana");
    const stranger = new LiveClient(lh, ip(2));
    // O pedido de upgrade cru, para comparar status e corpo da recusa.
    const answer = (path: string) => new Promise<[number, string]>((resolve, reject) => {
      const headers = { origin: ORIGIN, "cf-connecting-ip": ip(2), connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" };
      // Sem agente com keep-alive: o servidor fecha o socket depois da recusa, e um socket reaproveitado cairia.
      const sent = httpRequest(lh.base + path, { headers, agent: false }, (response) => {
        let body = "";
        response.on("data", (chunk) => (body += String(chunk)));
        response.on("end", () => resolve([response.statusCode ?? 0, body]));
      });
      sent.on("upgrade", () => reject(new Error("abriu sem lugar")));
      sent.on("error", reject);
      sent.end();
    });
    expect(await answer(`/api/rooms/${code}/ws`)).toEqual(await answer("/api/rooms/ZZZZZZ/ws"));
    expect(await stranger.connect(code)).toBe(401);
    expect(await stranger.connect("ZZZZZZ")).toBe(401);
    expect(await stranger.connect("zz")).toBe(401);
  });

  it("passados LIVE_LOOKUP_FAILURES códigos errados, o IP (e o /64) espera antes de qualquer consulta", async () => {
    const lh = await live({ LIVE_LOOKUP_FAILURES: "2" });
    const ana = new LiveClient(lh, ip(1));
    const code = await ana.create("Ana");
    const guesser = new LiveClient(lh, "2001:db8:9:9::1");
    expect((await guesser.http("GET", "/api/rooms/ZZZZZZ")).status).toBe(404);
    expect((await guesser.http("POST", "/api/rooms/YYYYYY/join", { name: "Eva" })).status).toBe(404);
    expect((await guesser.http("GET", "/api/rooms/abc")).status).toBe(404);
    // Bloqueado: nem o código certo responde, em nenhuma das rotas, e o aviso diz quanto esperar.
    const locked = await guesser.http("GET", `/api/rooms/${code}`);
    expect([locked.status, locked.json.error]).toEqual([429, "rate_limited"]);
    expect((await guesser.join(code, "Eva")).status).toBe(429);
    expect(await guesser.connect(code)).toBe(429);
    const sibling = new LiveClient(lh, "2001:db8:9:9::abcd");
    expect((await sibling.http("GET", `/api/rooms/${code}`)).status).toBe(429);
    // Outro IP segue normal, e quem tem lugar entra.
    expect((await new LiveClient(lh, ip(3)).http("GET", `/api/rooms/${code}`)).status).toBe(200);
    expect(await ana.connect(code)).toBe(101);
  });

  it("tentativas de upgrade sem lugar também contam", async () => {
    const lh = await live({ LIVE_LOOKUP_FAILURES: "2" });
    const code = await new LiveClient(lh, ip(1)).create("Ana");
    const guesser = new LiveClient(lh, ip(9));
    expect(await guesser.connect("ZZZZZZ")).toBe(401);
    expect(await guesser.connect("YYYYYY")).toBe(401);
    expect(await guesser.connect(code)).toBe(401);
    expect((await guesser.http("GET", `/api/rooms/${code}`)).status).toBe(429);
  });
});

describe("criação e conexões", () => {
  it("LIVE_CREATE_PER_HOUR_TOTAL limita a criação somando todos os IPs", async () => {
    const lh = await live({ LIVE_CREATE_PER_HOUR_TOTAL: "2" });
    await new LiveClient(lh, ip(1)).create("Ana");
    await new LiveClient(lh, ip(2)).create("Bia");
    const third = await new LiveClient(lh, ip(3)).http("POST", "/api/rooms", { name: "Caio" });
    expect([third.status, third.json.error]).toEqual([429, "rate_limited"]);
    expect((await new LiveClient(lh, ip(4)).http("POST", "/api/rooms", { name: "Duda" })).status).toBe(429);
  });

  it("um nome inválido não gasta a cota do servidor inteiro", async () => {
    const lh = await live({ LIVE_CREATE_PER_HOUR_TOTAL: "1" });
    expect((await new LiveClient(lh, ip(1)).http("POST", "/api/rooms", { name: "   " })).status).toBe(400);
    expect((await new LiveClient(lh, ip(2)).http("POST", "/api/rooms", { name: "Bia" })).status).toBe(201);
  });

  it("LIVE_CONNECT_PER_MINUTE limita as aberturas de WebSocket por IP", async () => {
    const lh = await live({ LIVE_CONNECT_PER_MINUTE: "2" });
    const ana = new LiveClient(lh, ip(1));
    const code = await ana.create("Ana");
    for (let n = 0; n < 2; n++) {
      expect(await ana.connect(code)).toBe(101);
      ana.close();
      await ana.waitClose();
    }
    expect(await ana.connect(code)).toBe(429);
    const beto = new LiveClient(lh, ip(2));
    await beto.join(code, "Beto");
    expect(await beto.connect(code)).toBe(101);
  });

  it("o servidor não aceita compressão por mensagem", async () => {
    const lh = await live();
    const ana = new LiveClient(lh, ip(1));
    const code = await ana.create("Ana");
    const socket = new WebSocket(`${lh.base.replace("http", "ws")}/api/rooms/${code}/ws`, {
      origin: ORIGIN,
      perMessageDeflate: true,
      headers: { cookie: ana.cookies.get(code)!, "cf-connecting-ip": ip(1) },
    });
    await new Promise<void>((resolve, reject) => {
      socket.on("open", () => resolve());
      socket.on("error", reject);
    });
    expect(socket.extensions).toBe("");
    socket.close();
  });
});

describe("tirado do saguão", () => {
  it("o IP de quem foi tirado não entra de novo na sala por LIVE_KICK_BAN_MINUTES; quem saiu sozinho volta", async () => {
    let now = 10_000_000;
    const lh = await live({}, { now: () => now });
    const ana = new LiveClient(lh, ip(1));
    const beto = new LiveClient(lh, ip(2));
    const caio = new LiveClient(lh, ip(3));
    const code = await ana.create("Ana");
    await beto.join(code, "Beto");
    await caio.join(code, "Caio");
    await ana.connect(code);
    await beto.connect(code);
    await caio.connect(code);
    await ana.next("lobby", 0, 5000, (message) => message.lobby.members.length === 3 && message.lobby.members.every((member) => member.connected));
    ana.send(msg({ type: "kick", member: 1 }));
    await beto.next("kicked");
    await beto.waitClose();
    // Mesmo IP, sem cookie (outro navegador): recusado, com um código que o cliente mostra pelo texto do servidor.
    beto.cookies.clear();
    const again = await beto.join(code, "Beto");
    expect([again.status, again.json.error]).toEqual([403, "kicked"]);
    expect(again.json.message).toMatch(/anfitrião/);
    expect((await new LiveClient(lh, ip(2)).join(code, "Bento")).status).toBe(403);
    // Quem sai por conta própria não fica bloqueado.
    caio.send(msg({ type: "leave" }));
    await caio.waitClose();
    caio.cookies.clear();
    expect((await caio.join(code, "Caio")).status).toBe(200);
    // Passado o prazo, o IP entra de novo.
    now += 10 * 60_000 + 1;
    expect((await beto.join(code, "Beto")).status).toBe(200);
  });
});
