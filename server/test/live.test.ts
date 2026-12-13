import { afterEach, describe, expect, it } from "vitest";
import { isRoomCode } from "../../rules/online/index.js";
import { startHarness } from "./helpers.js";
import type { Harness } from "./helpers.js";
import { LiveClient, msg, startLive } from "./live-helpers.js";
import type { LiveHarness } from "./live-helpers.js";

// Transporte do online: rotas, cookie do lugar, Origin, limites, ping e LIGADO/DESLIGADO. As partidas completas
// e a varredura de segredos estão em live-game.test.ts.

let h: LiveHarness | Harness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

async function live(env: Record<string, string> = {}) {
  const started = await startLive(env);
  h = started;
  return started;
}

const ip = (n: number) => `198.51.100.${n}`;

describe("LIVE_ENABLED", () => {
  it("desligado (o padrão): nenhuma rota de sala existe e contas seguem iguais", async () => {
    h = await startHarness();
    expect(h.hub).toBeNull();
    const create = await h.app.inject({ method: "POST", url: "/api/rooms", headers: { origin: "https://playliferush.com", "content-type": "application/json" }, payload: '{"name":"Ana"}' });
    expect(create.statusCode).toBe(404);
    expect((await h.app.inject({ method: "GET", url: "/api/rooms/ABCDEF/ws" })).statusCode).toBe(404);
    expect((await h.app.inject({ method: "GET", url: "/api/health" })).statusCode).toBe(200);
  });
});

describe("criar, entrar e consultar", () => {
  it("criar devolve o código e o cookie do lugar (httpOnly, Secure, SameSite=Lax, Path da sala, 24 h); sem semente", async () => {
    const lh = await live();
    const ana = new LiveClient(lh, ip(1));
    const reply = await ana.http("POST", "/api/rooms", { name: "  Ana  " });
    expect(reply.status).toBe(201);
    const code = reply.json.code as string;
    expect(isRoomCode(code)).toBe(true);
    expect(reply.json.room).toEqual({ code, phase: "lobby", host: "Ana", humans: 1, maxHumans: 4 });
    expect(JSON.stringify(reply.json)).not.toMatch(/seed/i);
    expect(reply.setCookie).toHaveLength(1);
    const cookie = reply.setCookie[0];
    expect(cookie).toMatch(/^__Secure-lr_seat=[\w-]{43};/);
    expect(cookie).toContain(`Path=/api/rooms/${code}`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Max-Age=86400");
    expect(cookie).not.toMatch(/Domain=/i);
  });

  it("entrar, consultar, nome repetido, sala cheia, código inválido e partida já começada", async () => {
    const lh = await live();
    const [ana, beto, caio, duda, eva] = [1, 2, 3, 4, 5].map((n) => new LiveClient(lh, ip(n)));
    const code = await ana.create("Ana");
    expect((await beto.http("GET", `/api/rooms/${code}`)).json).toEqual({ code, phase: "lobby", host: "Ana", humans: 1, maxHumans: 4, member: false });
    expect((await beto.join(code, "ANA")).json.error).toBe("duplicate_name");
    expect((await beto.join(code, "   ")).status).toBe(400);
    expect((await beto.join(code, "x".repeat(17))).json.error).toBe("name_too_long");
    expect((await beto.http("POST", `/api/rooms/${code}/join`, { name: "Beto", extra: 1 })).status).toBe(400);
    const joined = await beto.join(code, "Beto");
    expect(joined.status).toBe(200);
    expect(joined.json.room.humans).toBe(2);
    expect((await beto.http("GET", `/api/rooms/${code}`)).json.member).toBe(true);
    // O mesmo navegador de novo: continua com o mesmo lugar (não ocupa outra vaga).
    expect((await beto.join(code, "Outro")).json.room.humans).toBe(2);
    expect((await caio.join(code, "Caio")).status).toBe(200);
    expect((await duda.join(code, "Duda")).status).toBe(200);
    expect((await eva.join(code, "Eva")).json.error).toBe("room_full");
    // Código minúsculo ou inexistente: não há sala.
    expect((await eva.http("GET", `/api/rooms/${code.toLowerCase()}`)).status).toBe(404);
    expect((await eva.http("GET", "/api/rooms/ZZZZZZ")).status).toBe(404);
    // Começou: ninguém novo entra.
    expect(await ana.connect(code)).toBe(101);
    ana.send(msg({ type: "start" }));
    await ana.next("game");
    const late = await eva.join(code, "Eva");
    expect([late.status, late.json.error]).toEqual([409, "wrong_phase"]);
  });

  it("criar e entrar exigem o Origin do front (CSRF)", async () => {
    const lh = await live();
    const ana = new LiveClient(lh, ip(1));
    expect((await ana.http("POST", "/api/rooms", { name: "Ana" }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await ana.http("POST", "/api/rooms", { name: "Ana" }, { origin: null })).status).toBe(403);
  });
});

describe("upgrade do WebSocket", () => {
  it("Origin errado ou ausente → 403; sem cookie, cookie inválido, de outra sala ou sala inexistente → 401", async () => {
    const lh = await live();
    const ana = new LiveClient(lh, ip(1));
    const code = await ana.create("Ana");
    const other = await new LiveClient(lh, ip(2)).create("Bia");
    expect(await ana.connect(code, { origin: "https://evil.example" })).toBe(403);
    expect(await ana.connect(code, { origin: null })).toBe(403);
    expect(await ana.connect(code, { cookie: null })).toBe(401);
    expect(await ana.connect(code, { cookie: "__Secure-lr_seat=forjado" })).toBe(401);
    // O cookie de Ana vale só na sala dela (o HMAC é ligado ao código).
    expect(await ana.connect(other, { cookie: ana.cookies.get(code)! })).toBe(401);
    // Sala inexistente: a mesma resposta de "sem lugar" (quem não tem lugar não descobre se o código existe).
    expect(await ana.connect("ZZZZZZ")).toBe(401);
    expect(await ana.connect(code)).toBe(101);
    expect((await ana.next("lobby")).lobby).toMatchObject({ code, you: 0, host: 0, members: [{ name: "Ana", connected: true }] });
  });

  it("conexões abertas por IP", async () => {
    const lh = await live({ LIVE_CONNECTIONS_PER_IP: "1" });
    const ana = new LiveClient(lh, ip(1));
    const code = await ana.create("Ana");
    const beto = new LiveClient(lh, ip(1));
    await beto.join(code, "Beto");
    expect(await ana.connect(code)).toBe(101);
    expect(await beto.connect(code)).toBe(429);
    ana.close();
    await ana.waitClose();
    // O servidor solta a vaga do IP ao processar o fechamento.
    let status = 0;
    for (let attempt = 0; attempt < 20 && status !== 101; attempt++) {
      status = await beto.connect(code);
      if (status !== 101) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(status).toBe(101);
  });
});

describe("limites", () => {
  it("LIVE_MAX_ROOMS: depois do teto, 503 (servidores cheios)", async () => {
    const lh = await live({ LIVE_MAX_ROOMS: "2" });
    await new LiveClient(lh, ip(1)).create("Ana");
    await new LiveClient(lh, ip(2)).create("Bia");
    const third = await new LiveClient(lh, ip(3)).http("POST", "/api/rooms", { name: "Caio" });
    expect(third.status).toBe(503);
    expect(third.json.error).toBe("full");
  });

  it("padrão: 10 salas (content/online.json)", async () => {
    const lh = await live();
    expect(lh.config.live.maxRooms).toBe(10);
    expect(lh.config.live.maxPayload).toBe(4096);
    expect(lh.config.live.pingMs).toBe(25_000);
  });

  it("salas abertas e criadas por IP", async () => {
    const lh = await live({ LIVE_CREATE_PER_HOUR: "3" });
    const ana = new LiveClient(lh, ip(1));
    await ana.create("Ana");
    await ana.create("Ana");
    const third = await ana.http("POST", "/api/rooms", { name: "Ana" });
    expect([third.status, third.json.error]).toEqual([429, "too_many_rooms"]);
    const fourth = await ana.http("POST", "/api/rooms", { name: "Ana" });
    expect([fourth.status, fourth.json.error]).toEqual([429, "rate_limited"]);
    // Outro IP (CF-Connecting-IP diferente) não é afetado.
    expect((await new LiveClient(lh, ip(2)).http("POST", "/api/rooms", { name: "Bia" })).status).toBe(201);
  });

  it("consultas e entradas por IP por minuto (contra adivinhar códigos)", async () => {
    const lh = await live({ LIVE_JOIN_PER_MINUTE: "3" });
    const guesser = new LiveClient(lh, ip(9));
    const statuses = [];
    for (let n = 0; n < 4; n++) statuses.push((await guesser.http("GET", "/api/rooms/ZZZZZZ")).status);
    expect(statuses).toEqual([404, 404, 404, 429]);
  });

  it("mensagem maior que LIVE_MAX_PAYLOAD fecha a conexão (1009)", async () => {
    const lh = await live();
    const ana = new LiveClient(lh, ip(1));
    const code = await ana.create("Ana");
    await ana.connect(code);
    await ana.next("lobby");
    ana.send("x".repeat(5000));
    expect((await ana.waitClose()).code).toBe(1009);
  });

  it("taxa por conexão: acima da rajada vem `error rate_limited`; insistindo, a conexão fecha (1008)", async () => {
    const lh = await live({ LIVE_MESSAGES_PER_SECOND: "1", LIVE_MESSAGE_BURST: "5" });
    const ana = new LiveClient(lh, ip(1));
    const code = await ana.create("Ana");
    await ana.connect(code);
    await ana.next("lobby");
    // `ready` no saguão é válido e não tem resposta: só o limite fala.
    for (let n = 0; n < 6; n++) ana.send(msg({ type: "ready" }));
    expect(await ana.next("error")).toMatchObject({ code: "rate_limited" });
    for (let n = 0; n < 10; n++) ana.send(msg({ type: "ready" }));
    expect((await ana.waitClose()).code).toBe(1008);
  });

  it("três mensagens inválidas seguidas fecham a conexão (1008); cada uma recebe `bad_message`", async () => {
    const lh = await live();
    const ana = new LiveClient(lh, ip(1));
    const code = await ana.create("Ana");
    await ana.connect(code);
    await ana.next("lobby");
    ana.send("{");
    ana.send(msg({ type: "act", id: "x", action: { type: "Walk", to: "home", by: 3, hack: true } }));
    ana.send(Buffer.from([1, 2, 3]));
    expect((await ana.waitClose()).code).toBe(1008);
    expect(ana.inbox.filter((message) => message.type === "error" && message.code === "bad_message")).toHaveLength(3);
  });
});

describe("ping e queda", () => {
  it("o servidor manda ping no intervalo; sem pong em 2 pings, derruba a conexão e a sala vê a queda", async () => {
    const lh = await live({ LIVE_PING_SECONDS: "0.15" });
    const ana = new LiveClient(lh, ip(1));
    const beto = new LiveClient(lh, ip(2));
    const code = await ana.create("Ana");
    await beto.join(code, "Beto");
    await ana.connect(code);
    await beto.connect(code, { autoPong: false });
    await ana.until(() => ana.pings >= 3, 3000, "pings");
    expect(ana.closed).toBeNull();
    await beto.waitClose(3000);
    const lobby = await ana.next("lobby", 0, 3000, (message) => message.lobby.members[1]?.connected === false);
    expect(lobby.lobby.members[1]).toEqual({ name: "Beto", connected: false });
  });

  it("o anfitrião tira alguém do saguão: a conexão dele recebe `kicked` e fecha; o cookie deixa de valer", async () => {
    const lh = await live();
    const ana = new LiveClient(lh, ip(1));
    const beto = new LiveClient(lh, ip(2));
    const code = await ana.create("Ana");
    await beto.join(code, "Beto");
    await ana.connect(code);
    await beto.connect(code);
    await ana.next("lobby", 0, 5000, (message) => message.lobby.members.length === 2 && message.lobby.members[1].connected);
    ana.send(msg({ type: "kick", member: 1 }));
    await beto.next("kicked");
    expect((await beto.waitClose()).code).toBe(1000);
    expect(await beto.connect(code)).toBe(401);
    expect((await beto.http("GET", `/api/rooms/${code}`)).json.member).toBe(false);
  });

  it("desligar o servidor fecha as conexões com 1012 (o cliente reconecta)", async () => {
    const lh = await live();
    const ana = new LiveClient(lh, ip(1));
    const code = await ana.create("Ana");
    await ana.connect(code);
    await ana.next("lobby");
    await lh.close();
    h = null;
    expect((await ana.waitClose()).code).toBe(1012);
  });
});

describe("log", () => {
  it("nunca leva o token do lugar, o cookie nem o corpo das mensagens", async () => {
    const lh = await live();
    const ana = new LiveClient(lh, ip(1));
    const code = await ana.create("Ana Secreta");
    await ana.connect(code);
    await ana.next("lobby");
    ana.send(msg({ type: "act", id: "id-secreto-123", action: { type: "EndWeek" } }));
    await ana.next("error");
    ana.close();
    await ana.waitClose();
    const token = ana.cookies.get(code)!.split("=")[1];
    const logs = lh.logs.join("\n");
    expect(logs).toContain(code);
    expect(logs).not.toContain(token);
    expect(logs).not.toContain("lr_seat");
    expect(logs).not.toContain("Ana Secreta");
    expect(logs).not.toContain("id-secreto-123");
  });
});
