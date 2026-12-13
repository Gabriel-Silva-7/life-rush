import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { Client, GOOD_PASSWORD, gameId, startHarness } from "./helpers.js";
import type { Harness } from "./helpers.js";

let h: Harness;
beforeEach(async () => {
  await h?.close();
  h = await startHarness();
});
afterAll(async () => h?.close());

describe("LGPD: exportar e excluir", () => {
  it("exporta todos os dados em JSON, sem a senha", async () => {
    const c = new Client(h);
    await c.signUp("lgpd@teste.com");
    const g = gameId();
    await c.post("/api/xp/report", { kind: "week", gameId: g, seat: 0, week: 1, meals: true, leisure: false, noBurnout: true, noHospital: true, achievements: ["promoted"] });
    const out = await c.get("/api/account/export");
    expect(out.status).toBe(200);
    expect(String(out.headers["content-disposition"])).toContain("attachment");
    expect(out.json.account).toMatchObject({ email: "lgpd@teste.com", xp: 41, hasPassword: true });
    expect(out.json.account.achievements).toHaveLength(1);
    expect(out.json.rewardEvents.map((e: { kind: string }) => e.kind)).toEqual(["week", "achievement"]);
    expect(out.json.games).toHaveLength(1);
    const text = JSON.stringify(out.json);
    expect(text).not.toContain("$argon2");
    expect(text).not.toContain(GOOD_PASSWORD);
    expect((await new Client(h).get("/api/account/export")).status).toBe(401);
  });

  it("excluir exige a palavra de confirmação e a senha; apaga tudo", async () => {
    const c = new Client(h);
    await c.signUp("apagar@teste.com");
    await c.post("/api/xp/report", { kind: "achievements", gameId: gameId(), seat: 0, achievements: ["promoted"] });
    await c.post("/api/auth/login", { email: "apagar@teste.com", password: GOOD_PASSWORD, mode: "token" });
    expect((await c.del("/api/account", { password: GOOD_PASSWORD })).json.error).toBe("confirmacao_necessaria");
    expect((await c.del("/api/account", { confirm: "EXCLUIR", password: "errada-errada-12" })).status).toBe(401);
    expect((await c.get("/api/auth/me")).status).toBe(200);
    const done = await c.del("/api/account", { confirm: "EXCLUIR", password: GOOD_PASSWORD });
    expect(done.status).toBe(200);
    expect(await c.get("/api/auth/me")).toMatchObject({ status: 200, json: { account: null } });
    for (const table of ["accounts", "sessions", "xp_events", "account_achievements", "game_claims", "email_tokens"]) {
      expect([table, (await h.db.query(`select count(*)::int as n from ${table}`)).rows[0].n]).toEqual([table, 0]);
    }
    // O e-mail volta a ficar livre.
    expect((await c.login("apagar@teste.com")).status).toBe(401);
  });

  it("conta só do Google exclui com a confirmação", async () => {
    const c = new Client(h);
    const state = new URL((await c.get("/api/auth/google/start")).location!).searchParams.get("state");
    await c.get(`/api/auth/google/callback?code=x&state=${state}`);
    expect((await c.del("/api/account", { confirm: "EXCLUIR" })).status).toBe(200);
    expect((await h.db.query("select count(*)::int as n from accounts")).rows[0].n).toBe(0);
  });
});

describe("recuperação de senha e verificação de e-mail", () => {
  it("redefine a senha com um link de uso único e derruba as sessões", async () => {
    const c = new Client(h);
    await c.signUp("reset@teste.com");
    const other = new Client(h, "fd00::0:3:3");
    expect((await other.post("/api/auth/password/forgot", { email: "reset@teste.com" })).status).toBe(202);
    const token = h.mailer.lastToken("redefinir");
    const nova = "outra-frase-ainda-melhor-8";
    expect((await other.post("/api/auth/password/reset", { token, password: "curta" })).json.error).toBe("senha_fraca");
    expect((await other.post("/api/auth/password/reset", { token, password: nova })).status).toBe(200);
    // Uso único.
    expect((await other.post("/api/auth/password/reset", { token, password: nova + "x" })).json.error).toBe("link_invalido");
    // Sessão antiga caiu; senha antiga não vale; a nova sim.
    expect(await c.get("/api/auth/me")).toMatchObject({ status: 200, json: { account: null } });
    expect((await other.login("reset@teste.com")).status).toBe(401);
    expect((await other.login("reset@teste.com", nova)).status).toBe(200);
  });

  it("o link expira em 1 h e só o hash fica no banco", async () => {
    const c = new Client(h);
    await c.register("exp@teste.com");
    await c.post("/api/auth/password/forgot", { email: "exp@teste.com" });
    const token = h.mailer.lastToken("redefinir");
    const row = await h.db.query("select token_hash, extract(epoch from (expires_at - now())) as left from email_tokens");
    expect(row.rows[0].token_hash).not.toContain(token);
    expect(Number(row.rows[0].left)).toBeLessThanOrEqual(3600);
    expect(Number(row.rows[0].left)).toBeGreaterThan(3500);
    await h.db.query("update email_tokens set expires_at = now() - interval '1 second'");
    expect((await c.post("/api/auth/password/reset", { token, password: "nova-frase-bem-segura-1" })).json.error).toBe("link_invalido");
  });

  it("responde igual para e-mail com e sem conta (sem enumerar)", async () => {
    const c = new Client(h);
    await c.register("existe@teste.com");
    const yes = await c.post("/api/auth/password/forgot", { email: "existe@teste.com" });
    const no = await c.post("/api/auth/password/forgot", { email: "nao-existe@teste.com" });
    expect(no.status).toBe(yes.status);
    expect(no.json).toEqual(yes.json);
    expect(h.mailer.sent.filter((m) => m.subject.startsWith("Redefinir"))).toHaveLength(1);
  });

  it("confirma o e-mail com link de uso único", async () => {
    const c = new Client(h);
    await c.register("ver@teste.com");
    const token = h.mailer.lastToken("verificar");
    await c.login("ver@teste.com");
    expect((await c.get("/api/auth/me")).json.account.emailVerified).toBe(false);
    expect((await c.post("/api/auth/email/verify", { token })).status).toBe(200);
    expect((await c.post("/api/auth/email/verify", { token })).json.error).toBe("link_invalido");
    expect((await c.get("/api/auth/me")).json.account.emailVerified).toBe(true);
  });

  it("com REQUIRE_VERIFIED_EMAIL, entrar exige o e-mail confirmado", async () => {
    await h.close();
    h = await startHarness({ REQUIRE_VERIFIED_EMAIL: "true" });
    const c = new Client(h);
    await c.register("gate@teste.com");
    expect((await c.login("gate@teste.com")).json.error).toBe("email_nao_verificado");
    await c.post("/api/auth/email/verify", { token: h.mailer.lastToken("verificar") });
    expect((await c.login("gate@teste.com")).status).toBe(200);
  });

  it("sem envio de e-mail (produção sem SMTP) a recuperação fica desabilitada, com aviso", async () => {
    await h.close();
    h = await startHarness({ MAILER: "disabled" });
    h.mailer.enabled = false;
    const c = new Client(h);
    await c.register("sem@teste.com");
    expect(h.mailer.sent).toHaveLength(0);
    const r = await c.post("/api/auth/password/forgot", { email: "sem@teste.com" });
    expect(r.status).toBe(503);
    expect(r.json.error).toBe("recuperacao_desabilitada");
    expect((await c.get("/api/auth/providers")).json.passwordReset).toBe(false);
  });
});
