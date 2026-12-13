import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { levelOf, titleFor, xpToNext } from "../src/xp/levels.js";
import { endXp, scoreXp, weekXp } from "../src/xp/service.js";
import { Client, gameId, startHarness } from "./helpers.js";
import type { Harness } from "./helpers.js";

let h: Harness;
beforeEach(async () => {
  await h?.close();
  h = await startHarness();
});
afterAll(async () => h?.close());

const week = (gid: string, n: number, extra: Record<string, unknown> = {}, seat = 0) => ({
  kind: "week", gameId: gid, seat, week: n, meals: true, leisure: true, noBurnout: true, noHospital: true, achievements: [], ...extra,
});

async function logged(email = "xp@teste.com", ip?: string) {
  const c = new Client(h, ip);
  await c.signUp(email);
  return c;
}

describe("curva de nível e títulos", () => {
  it("XP para o próximo nível = 100 + 50×(n−1)", () => {
    expect([1, 2, 3, 4, 10].map((n) => xpToNext(n))).toEqual([100, 150, 200, 250, 550]);
  });
  it("acumula entre níveis", () => {
    expect(levelOf(0)).toMatchObject({ level: 1, into: 0, needed: 100 });
    expect(levelOf(99)).toMatchObject({ level: 1, into: 99 });
    expect(levelOf(100)).toMatchObject({ level: 2, into: 0, needed: 150 });
    expect(levelOf(249)).toMatchObject({ level: 2, into: 149 });
    expect(levelOf(250)).toMatchObject({ level: 3, into: 0 });
    // Nível 5 começa depois de 100+150+200+250 = 700 XP.
    expect(levelOf(699).level).toBe(4);
    expect(levelOf(700).level).toBe(5);
  });
  it("títulos nos níveis 1, 5, 10 e 20", () => {
    expect([1, 4, 5, 9, 10, 19, 20, 50].map((n) => titleFor(n))).toEqual(["Recém-chegado", "Recém-chegado", "Morador", "Morador", "Veterano", "Veterano", "Lenda da cidade", "Lenda da cidade"]);
  });
});

describe("fórmulas de XP", () => {
  it("semana: 10 + 2 por item, no máximo 16", () => {
    expect(weekXp({ meals: false, leisure: false, noBurnout: false, noHospital: false })).toBe(10);
    expect(weekXp({ meals: true, leisure: false, noBurnout: false, noHospital: false })).toBe(12);
    expect(weekXp({ meals: true, leisure: true, noBurnout: true, noHospital: true })).toBe(16);
  });
  it("fim: 50 + colocação + 30 do objetivo", () => {
    expect([1, 2, 3, 4].map((place) => endXp({ place, objectiveDone: false, score: 0 }))).toEqual([90, 75, 65, 55]);
    expect(endXp({ place: 1, objectiveDone: true, score: 0 })).toBe(120);
    // Pontuação por categorias: 1 XP a cada 20 pontos, até 29 (o total possível é 580).
    expect([0, 19, 20, 399, 400, 580].map((score) => scoreXp(score))).toEqual([0, 0, 1, 19, 20, 29]);
    expect(endXp({ place: 1, objectiveDone: true, score: 400 })).toBe(140);
  });
});

describe("XP idempotente no servidor", () => {
  it("credita a semana na hora e recusa duplicata (retentativa, reload, retomada)", async () => {
    const c = await logged();
    const g = gameId();
    const first = await c.post("/api/xp/report", week(g, 1));
    expect(first.status).toBe(200);
    expect(first.json).toMatchObject({ duplicate: false, xp: 16, awards: [{ kind: "week", xp: 16 }] });
    for (let i = 0; i < 3; i++) {
      const again = await c.post("/api/xp/report", week(g, 1));
      expect(again.status).toBe(200);
      expect(again.json).toMatchObject({ duplicate: true, awards: [], xp: 16 });
    }
    expect((await c.get("/api/auth/me")).json.account.xp).toBe(16);
    expect((await h.db.query("select count(*)::int as n from xp_events")).rows[0].n).toBe(1);
  });

  it("a duplicata concorrente também conta uma vez", async () => {
    const c = await logged();
    const g = gameId();
    const replies = await Promise.all(Array.from({ length: 6 }, () => c.post("/api/xp/report", week(g, 1))));
    expect(replies.filter((r) => r.json.awards?.length === 1)).toHaveLength(1);
    expect((await c.get("/api/auth/me")).json.account.xp).toBe(16);
  });

  it("calcula o XP no servidor (o cliente só diz o que cumpriu)", async () => {
    const c = await logged();
    const r = await c.post("/api/xp/report", { ...week(gameId(), 1, { meals: false, leisure: false, noBurnout: false, noHospital: false }), xp: 9999 });
    expect(r.json.xp).toBe(10);
  });

  it("fim de partida: no máximo uma vez, e só depois de semanas suficientes", async () => {
    const c = await logged();
    const g = gameId();
    const end = { kind: "end", gameId: g, seat: 0, place: 1, objectiveDone: true, score: 400, achievements: [] };
    expect((await c.post("/api/xp/report", end)).json.error).toBe("end_too_early");
    for (let n = 1; n <= 4; n++) await c.post("/api/xp/report", week(g, n));
    const done = await c.post("/api/xp/report", end);
    expect(done.json.awards).toEqual([{ kind: "end", xp: 140 }]);
    expect(done.json.xp).toBe(4 * 16 + 140);
    expect((await c.post("/api/xp/report", end)).json).toMatchObject({ duplicate: true, awards: [] });
    expect((await c.post("/api/xp/report", { ...end, place: 4, objectiveDone: false })).json.duplicate).toBe(true);
    // Depois do fim, semana nova é recusada.
    expect((await c.post("/api/xp/report", week(g, 5))).json.error).toBe("ended");
  });

  it("semanas em ordem: pular para frente vale, voltar a uma semana nunca vista não", async () => {
    const c = await logged();
    const g = gameId();
    expect((await c.post("/api/xp/report", week(g, 1))).status).toBe(200);
    expect((await c.post("/api/xp/report", week(g, 3))).status).toBe(200);
    const back = await c.post("/api/xp/report", week(g, 2));
    expect(back.status).toBe(409);
    expect(back.json.error).toBe("out_of_order");
  });

  it("no máximo 60 semanas por partida", async () => {
    const c = await logged();
    const g = gameId();
    // Insere 60 semanas direto no banco e tenta a 61ª pela API.
    const acc = (await h.db.query("select id from accounts")).rows[0].id;
    await h.db.query("insert into game_claims (game_id, seat, account_id) values ($1, 0, $2)", [g, acc]);
    for (let n = 1; n <= 60; n++) await h.db.query("insert into xp_events (account_id, kind, game_id, seat, week, xp) values ($1, 'week', $2, 0, $3, 10)", [acc, g, n]);
    const r = await c.post("/api/xp/report", week(g, 61));
    expect(r.status).toBe(409);
    expect(r.json.error).toBe("too_many_weeks");
    expect((await c.post("/api/xp/report", week(gameId(), 61))).json.error).toBe("too_many_weeks");
  });

  it("limites de plausibilidade: nunca passa de 16 por semana", async () => {
    const c = await logged();
    const g = gameId();
    for (let n = 1; n <= 12; n++) expect((await c.post("/api/xp/report", week(g, n))).json.awards[0].xp).toBeLessThanOrEqual(16);
    const rows = await h.db.query("select max(xp) as max from xp_events where kind = 'week'");
    expect(rows.rows[0].max).toBeLessThanOrEqual(16);
  });

  it("rate limit do endpoint de XP", async () => {
    const c = await logged();
    const g = gameId();
    const statuses: number[] = [];
    for (let i = 0; i < 70; i++) statuses.push((await c.post("/api/xp/report", { kind: "achievements", gameId: g, seat: 0, achievements: [] })).status);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    expect(statuses.slice(0, 60).every((s) => s === 200)).toBe(true);
  });

  it("um lugar é de uma conta só; uma conta ocupa um lugar por partida", async () => {
    const a = await logged("a@teste.com", "fd00::0:1:1");
    const b = await logged("b@teste.com", "fd00::0:1:2");
    const g = gameId();
    expect((await a.post("/api/xp/report", week(g, 1, {}, 0))).status).toBe(200);
    const stolen = await b.post("/api/xp/report", week(g, 1, {}, 0));
    expect(stolen.status).toBe(409);
    expect(stolen.json.error).toBe("seat_taken");
    expect((await b.post("/api/xp/report", week(g, 1, {}, 1))).status).toBe(200); // hot-seat: outro lugar, outra conta
    const twice = await a.post("/api/xp/report", week(g, 1, {}, 2));
    expect(twice.json.error).toBe("already_in_game");
    expect((await h.db.query("select count(*)::int as n from game_claims")).rows[0].n).toBe(2); // a recusa foi desfeita
  });

  it("exige login e valida o formato", async () => {
    const anon = new Client(h);
    expect((await anon.post("/api/xp/report", week(gameId(), 1))).status).toBe(401);
    const c = await logged();
    expect((await c.post("/api/xp/report", { ...week(gameId(), 1), gameId: "nao-e-uuid" })).status).toBe(400);
    expect((await c.post("/api/xp/report", { ...week(gameId(), 1), seat: 7 })).status).toBe(400);
    expect((await c.post("/api/xp/report", { ...week(gameId(), 1), meals: "sim" })).status).toBe(400);
    expect((await c.post("/api/xp/report", { kind: "end", gameId: gameId(), seat: 0, place: 9, objectiveDone: true, score: 100 })).status).toBe(400);
    // Pontuação fora do possível (ou ausente) é recusada.
    expect((await c.post("/api/xp/report", { kind: "end", gameId: gameId(), seat: 0, place: 1, objectiveDone: true, score: 581 })).status).toBe(400);
    expect((await c.post("/api/xp/report", { kind: "end", gameId: gameId(), seat: 0, place: 1, objectiveDone: true, score: -1 })).status).toBe(400);
    expect((await c.post("/api/xp/report", { kind: "end", gameId: gameId(), seat: 0, place: 1, objectiveDone: true })).status).toBe(400);
  });
});

describe("conquistas", () => {
  it("cada conquista vale uma vez por conta (+25 XP), mesmo em outra partida", async () => {
    const c = await logged();
    const g = gameId();
    const first = await c.post("/api/xp/report", { kind: "achievements", gameId: g, seat: 0, achievements: ["promoted", "car_owner"] });
    expect(first.json.awards).toEqual([{ kind: "achievement", xp: 25, ref: "promoted" }, { kind: "achievement", xp: 25, ref: "car_owner" }]);
    const again = await c.post("/api/xp/report", { kind: "achievements", gameId: g, seat: 0, achievements: ["promoted", "promoted"] });
    expect(again.json.awards).toEqual([]);
    const other = await c.post("/api/xp/report", { kind: "achievements", gameId: gameId(), seat: 0, achievements: ["promoted", "bus_pass"] });
    expect(other.json.awards).toEqual([{ kind: "achievement", xp: 25, ref: "bus_pass" }]);
    expect((await c.get("/api/auth/me")).json.account.xp).toBe(75);
    expect((await c.get("/api/auth/me")).json.account.achievements.map((a: { id: string }) => a.id).sort()).toEqual(["bus_pass", "car_owner", "promoted"]);
  });

  it("recusa conquista desconhecida e conquista de fim antes do fim", async () => {
    const c = await logged();
    const g = gameId();
    expect((await c.post("/api/xp/report", { kind: "achievements", gameId: g, seat: 0, achievements: ["voar"] })).json.error).toBe("unknown_achievement");
    const early = await c.post("/api/xp/report", { kind: "achievements", gameId: g, seat: 0, achievements: ["first_place"] });
    expect(early.json.error).toBe("end_achievement_early");
    expect((await c.get("/api/auth/me")).json.account.xp).toBe(0);
    for (let n = 1; n <= 4; n++) await c.post("/api/xp/report", week(g, n));
    const end = await c.post("/api/xp/report", { kind: "end", gameId: g, seat: 0, place: 1, objectiveDone: false, score: 300, achievements: ["first_place", "clean_run"] });
    expect(end.json.awards.map((a: { kind: string }) => a.kind)).toEqual(["end", "achievement", "achievement"]);
  });

  it("Maratonista pode ser concedida em um relatório separado após o fim", async () => {
    const c = await logged();
    const g = gameId();
    const marathon = { kind: "achievements", gameId: g, seat: 0, achievements: ["long_game"] };
    for (let n = 1; n <= 24; n++) expect((await c.post("/api/xp/report", week(g, n))).status).toBe(200);
    expect((await c.post("/api/xp/report", marathon)).json.error).toBe("end_achievement_early");
    const end = await c.post("/api/xp/report", { kind: "end", gameId: g, seat: 0, place: 1, objectiveDone: false, score: 300, achievements: ["first_place"] });
    expect(end.status).toBe(200);
    const award = await c.post("/api/xp/report", marathon);
    expect(award.json).toMatchObject({ xp: end.json.xp + 25, awards: [{ kind: "achievement", xp: 25, ref: "long_game" }] });
    expect((await c.post("/api/xp/report", marathon)).json.awards).toEqual([]);
  });

  it("a configuração pública lista as 15 conquistas ativas e marca os números como provisórios", async () => {
    const r = await new Client(h).get("/api/xp/config");
    expect(r.json.provisional).toBe(true);
    expect(r.json.achievements).toHaveLength(15);
    expect(r.json.achievements).toContainEqual({ id: "long_game", name: "Maratonista", description: "Termine uma partida de 24 semanas ou mais." });
  });
});
