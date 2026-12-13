import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { Client, GOOD_PASSWORD, ORIGIN, startHarness } from "./helpers.js";
import type { Harness } from "./helpers.js";

let h: Harness;
beforeEach(async () => {
  await h?.close();
  h = await startHarness();
});
afterAll(async () => h?.close());

describe("cadastro, login e logout", () => {
  it("retorna conta nula para um convidado e exige sessão para exportar dados", async () => {
    const c = new Client(h);
    const me = await c.get("/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.json).toEqual({ account: null });
    expect((await c.get("/api/account/export")).status).toBe(401);
  });

  it("cadastra, entra, lê a conta e sai", async () => {
    const c = new Client(h);
    const reg = await c.register("Pessoa@Exemplo.com");
    expect(reg.status).toBe(202);
    expect(reg.json.ok).toBe(true);
    // O cadastro não abre sessão: entrar é um passo à parte.
    expect(await c.get("/api/auth/me")).toMatchObject({ status: 200, json: { account: null } });

    const login = await c.login("pessoa@exemplo.com");
    expect(login.status).toBe(200);
    expect(login.json.account.email).toBe("pessoa@exemplo.com"); // normalizado
    expect(login.json.account.level).toMatchObject({ level: 1, title: "Recém-chegado" });
    expect(login.json.token).toBeUndefined();
    expect(Object.keys(login.cookies)).toEqual(["__Secure-lr_sid"]);

    const me = await c.get("/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.json.account.displayName).toBe("Jogador");

    expect((await c.post("/api/auth/logout")).status).toBe(200);
    expect(await c.get("/api/auth/me")).toMatchObject({ status: 200, json: { account: null } });
  });

  it("o cookie é httpOnly, Secure, SameSite=Lax, path / e dura 30 dias", async () => {
    const c = new Client(h);
    await c.register("a@b.com");
    const response = await h.app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN, "content-type": "application/json" }, payload: JSON.stringify({ email: "a@b.com", password: GOOD_PASSWORD }) });
    const header = String(response.headers["set-cookie"]);
    expect(header).toMatch(/^__Secure-lr_sid=/);
    expect(header).toMatch(/HttpOnly/i);
    expect(header).toMatch(/Secure/i);
    expect(header).toMatch(/SameSite=Lax/i);
    expect(header).toMatch(/Path=\//);
    expect(header).toMatch(/Max-Age=2592000/);
  });

  it("guarda só o hash do token e só o hash argon2id da senha", async () => {
    const c = new Client(h);
    await c.signUp("hash@teste.com");
    const token = c.cookies.get("__Secure-lr_sid")!;
    expect(token.length).toBeGreaterThanOrEqual(43); // 256 bits em base64url
    const sessions = await h.db.query("select token_hash from sessions");
    expect(sessions.rows).toHaveLength(1);
    expect(sessions.rows[0].token_hash).not.toContain(token);
    const account = await h.db.query("select password_hash from accounts");
    expect(account.rows[0].password_hash).toMatch(/^\$argon2id\$/);
    expect(account.rows[0].password_hash).not.toContain(GOOD_PASSWORD);
  });

  it("a expiração é deslizante: uso renova e sessão vencida fica como convidada", async () => {
    const c = new Client(h);
    await c.signUp("slide@teste.com");
    // Última renovação há 1 h e vencimento em 1 dia: ao usar, volta a ~30 dias.
    await h.db.query("update sessions set last_seen_at = now() - interval '1 hour', expires_at = now() + interval '1 day'");
    const renewed = await c.get("/api/auth/me");
    expect(renewed.status).toBe(200);
    expect(renewed.cookies["__Secure-lr_sid"]).toBeDefined(); // cookie reemitido
    const row = await h.db.query("select extract(epoch from (expires_at - now())) as left from sessions");
    expect(Number(row.rows[0].left)).toBeGreaterThan(29 * 86400);
    await h.db.query("update sessions set expires_at = now() - interval '1 second'");
    expect(await c.get("/api/auth/me")).toMatchObject({ status: 200, json: { account: null } });
  });

  it("o login faz rotação: a sessão antiga deixa de valer", async () => {
    const c = new Client(h);
    await c.signUp("rota@teste.com");
    const first = c.cookies.get("__Secure-lr_sid")!;
    await c.login("rota@teste.com");
    const second = c.cookies.get("__Secure-lr_sid")!;
    expect(second).not.toBe(first);
    const old = new Client(h);
    old.cookies.set("__Secure-lr_sid", first);
    expect(await old.get("/api/auth/me")).toMatchObject({ status: 200, json: { account: null } });
    expect((await c.get("/api/auth/me")).status).toBe(200);
  });

  it("modo token (lugar extra do hot-seat): Bearer em memória, sem cookie", async () => {
    const c = new Client(h);
    await c.register("seat@teste.com");
    const login = await c.login("seat@teste.com", GOOD_PASSWORD, "token");
    expect(login.json.token).toBeTypeOf("string");
    expect(Object.keys(login.cookies)).toEqual([]);
    const other = new Client(h);
    expect((await other.get("/api/auth/me", { bearer: login.json.token })).status).toBe(200);
    expect((await other.post("/api/auth/logout", {}, { bearer: login.json.token })).status).toBe(200);
    expect(await other.get("/api/auth/me", { bearer: login.json.token })).toMatchObject({ status: 200, json: { account: null } });
    // Um token de seat não vale como cookie, nem o contrário.
    const mixed = new Client(h);
    mixed.cookies.set("__Secure-lr_sid", login.json.token);
    expect(await mixed.get("/api/auth/me")).toMatchObject({ status: 200, json: { account: null } });
  });
});

describe("senha e e-mail", () => {
  it("recusa senha fraca: curta, comum, com o e-mail e repetida", async () => {
    const c = new Client(h);
    const weak = ["curta123", "password123456", "1234567890", "Senha@123456", "aaaaaaaaaaaa", "x".repeat(200)];
    for (const [i, password] of weak.entries()) {
      const reply = await c.register(`fraca${i}@teste.com`, password);
      expect([password, reply.status, reply.json.error]).toEqual([password, 400, "senha_fraca"]);
    }
    expect((await c.register("mariana@teste.com", "minha-mariana-1")).json.error).toBe("senha_fraca");
    expect((await h.db.query("select count(*)::int as n from accounts")).rows[0].n).toBe(0);
    expect((await c.register("forte@teste.com", "cafe-com-leite-sem-pressa")).status).toBe(202);
  });

  it("rejeita e-mail malformado", async () => {
    const c = new Client(h);
    expect((await c.register("sem-arroba")).status).toBe(400);
    expect((await c.register("a@b")).status).toBe(400);
  });

  it("e-mail duplicado dá a mesma resposta (neutra) e não troca a senha", async () => {
    const c = new Client(h);
    const first = await c.register("dup@teste.com");
    const second = await new Client(h, "fd00::0:0:2").register("DUP@teste.com", "outra-senha-muito-boa-9");
    expect(second.status).toBe(first.status);
    expect(second.json).toEqual(first.json);
    expect((await h.db.query("select count(*)::int as n from accounts")).rows[0].n).toBe(1);
    // A senha original continua valendo; a "nova" não.
    expect((await c.login("dup@teste.com", "outra-senha-muito-boa-9")).status).toBe(401);
    expect((await c.login("dup@teste.com")).status).toBe(200);
  });

  it("login com e-mail inexistente e com senha errada dão a mesma resposta", async () => {
    const c = new Client(h);
    await c.register("existe@teste.com");
    const wrong = await c.login("existe@teste.com", "senha-errada-123456");
    const ghost = await c.login("nao-existe@teste.com", "senha-errada-123456");
    expect(wrong.status).toBe(401);
    expect(ghost.status).toBe(401);
    expect(ghost.json).toEqual(wrong.json);
  });
});

describe("proteções", () => {
  it("CSRF: rota que muda estado recusa sem Origin e com Origin de fora", async () => {
    const c = new Client(h);
    const none = await c.post("/api/auth/register", { email: "x@y.com", password: GOOD_PASSWORD }, { origin: null });
    expect(none.status).toBe(403);
    const evil = await c.post("/api/auth/register", { email: "x@y.com", password: GOOD_PASSWORD }, { origin: "https://evil.example" });
    expect(evil.status).toBe(403);
    const logout = await c.post("/api/auth/logout", {}, { origin: null });
    expect(logout.status).toBe(403);
    expect((await h.db.query("select count(*)::int as n from accounts")).rows[0].n).toBe(0);
    // GET não muda estado e não exige Origin.
    expect((await c.get("/api/health", { origin: null })).status).toBe(200);
  });

  it("CSRF: logout e exclusão não passam sem Origin mesmo com cookie válido", async () => {
    const c = new Client(h);
    await c.signUp("csrf@teste.com");
    expect((await c.del("/api/account", { confirm: "EXCLUIR", password: GOOD_PASSWORD }, { origin: null })).status).toBe(403);
    expect((await c.get("/api/auth/me")).status).toBe(200);
  });

  it("rate limit do login por e-mail", async () => {
    const c = new Client(h);
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await new Client(h, `fd00::1:0:${i}`).login("alvo@teste.com", "tentativa-numero-" + i)).status;
    expect(last).toBe(429);
    const limited = await new Client(h, "fd00::1:9:9").login("alvo@teste.com");
    expect(limited.status).toBe(429);
    expect(limited.json.retryAfter).toBeGreaterThan(0);
    expect(limited.headers["retry-after"]).toBeDefined();
    void c;
  });

  it("rate limit por IP no cadastro", async () => {
    const c = new Client(h, "fd00::2:0:1");
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await c.register(`gente${i}@teste.com`)).status);
    expect(statuses.slice(0, 10).every((s) => s === 202)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
  });

  it("bloqueio progressivo: depois de falhas, até a senha certa espera", async () => {
    const c = new Client(h);
    await c.register("bloq@teste.com");
    for (let i = 0; i < 5; i++) expect((await c.login("bloq@teste.com", "errada-errada-" + i)).status).toBe(401);
    const sixth = await c.login("bloq@teste.com", "errada-errada-6");
    expect(sixth.status).toBe(401); // a 6ª falha ainda responde 401 e ativa o bloqueio
    const blocked = await c.login("bloq@teste.com");
    expect(blocked.status).toBe(429);
    expect(blocked.json.retryAfter).toBeGreaterThan(0);
    // E não revela se a conta existe: o e-mail inexistente se comporta igual.
    for (let i = 0; i < 6; i++) await c.login("fantasma@teste.com", "errada-errada-" + i);
    expect((await c.login("fantasma@teste.com")).status).toBe(429);
  });

  it("o log nunca leva senha, token, corpo nem query", async () => {
    const c = new Client(h);
    const secret = "frase-secreta-que-nao-pode-vazar-77";
    await c.register("log@teste.com", secret);
    await c.login("log@teste.com", secret);
    await c.login("log@teste.com", secret + "x");
    await c.get("/api/auth/google/callback?code=CODIGO-SECRETO&state=ESTADO-SECRETO");
    await c.post("/api/auth/register", { email: "sem-arroba", password: secret });
    const token = c.cookies.get("__Secure-lr_sid")!;
    await c.get("/api/auth/me");
    const all = h.logs.join("\n");
    expect(all.length).toBeGreaterThan(0);
    for (const forbidden of [secret, token, "CODIGO-SECRETO", "ESTADO-SECRETO"]) expect(all).not.toContain(forbidden);
  });

  it("responde com cabeçalhos de não-cache e nosniff", async () => {
    const response = await new Client(h).get("/api/health");
    expect(response.json).toEqual({ ok: true });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("corpo que não é JSON é recusado", async () => {
    const response = await h.app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN, "content-type": "text/plain" }, payload: "email=a&password=b" });
    expect(response.statusCode).toBe(415);
  });
});

describe("providers", () => {
  it("diz o que está disponível", async () => {
    const c = new Client(h);
    expect((await c.get("/api/auth/providers")).json).toEqual({ google: true, passwordReset: true, emailVerification: true });
    await h.close();
    h = await startHarness({}, { google: false });
    expect((await new Client(h).get("/api/auth/providers")).json.google).toBe(false);
    expect((await new Client(h).get("/api/auth/google/start")).status).toBe(404);
  });

  it("como em produção: GOOGLE_CLIENT_ID vazio (mesmo com o segredo) desliga o Google e o botão some", async () => {
    await h.close();
    h = await startHarness({ GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "qualquer" }, { google: "config" });
    expect((await new Client(h).get("/api/auth/providers")).json.google).toBe(false);
    expect((await new Client(h).get("/api/auth/google/start")).status).toBe(404);
    expect((await new Client(h).get("/api/auth/google/callback?code=x&state=y")).status).not.toBe(200);
  });
});
