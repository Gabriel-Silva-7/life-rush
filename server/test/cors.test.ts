import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { Client, GOOD_PASSWORD, ORIGIN, startHarness } from "./helpers.js";
import type { Harness } from "./helpers.js";

let h: Harness;
beforeEach(async () => {
  await h?.close();
  h = await startHarness({ NODE_ENV: "test" });
});
afterAll(async () => h?.close());

const preflight = (origin: string | null, method = "POST", headers = "content-type, authorization") =>
  h.app.inject({
    method: "OPTIONS",
    url: "/api/auth/login",
    headers: { ...(origin ? { origin } : {}), "access-control-request-method": method, "access-control-request-headers": headers },
  });

describe("CORS com credenciais", () => {
  it("o preflight do front é aceito, com métodos e cabeçalhos usados (Content-Type e Authorization)", async () => {
    const r = await preflight(ORIGIN);
    expect(r.statusCode).toBe(204);
    expect(r.headers["access-control-allow-origin"]).toBe(ORIGIN);
    expect(r.headers["access-control-allow-credentials"]).toBe("true");
    expect(String(r.headers["access-control-allow-methods"])).toMatch(/GET.*POST.*DELETE.*OPTIONS/);
    expect(String(r.headers["access-control-allow-headers"]).toLowerCase()).toContain("content-type");
    expect(String(r.headers["access-control-allow-headers"]).toLowerCase()).toContain("authorization");
    expect(r.headers.vary).toContain("Origin");
  });

  it("o preflight de outra origem (ou sem origem) não recebe cabeçalho CORS algum", async () => {
    for (const origin of ["https://evil.example", "https://playliferush.com.evil.example", "http://playliferush.com", null]) {
      const r = await preflight(origin);
      const names = Object.keys(r.headers).filter((name) => name.startsWith("access-control-"));
      expect([origin, names]).toEqual([origin, []]);
    }
  });

  it("a resposta real ao front leva Allow-Origin e Allow-Credentials; a de outra origem não", async () => {
    const ok = await h.app.inject({ method: "GET", url: "/api/auth/providers", headers: { origin: ORIGIN } });
    expect(ok.headers["access-control-allow-origin"]).toBe(ORIGIN);
    expect(ok.headers["access-control-allow-credentials"]).toBe("true");
    const other = await h.app.inject({ method: "GET", url: "/api/auth/providers", headers: { origin: "https://evil.example" } });
    expect(other.statusCode).toBe(200);
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
    expect(other.headers["access-control-allow-credentials"]).toBeUndefined();
  });

  it("CSRF: a origem do FRONT é aceita; a da API e as de fora, não; sem Origin, não", async () => {
    const c = new Client(h);
    const body = { email: "front@teste.com", password: GOOD_PASSWORD };
    expect((await c.post("/api/auth/register", body, { origin: ORIGIN })).status).toBe(202);
    expect((await c.post("/api/auth/register", body, { origin: "https://api.playliferush.com" })).status).toBe(403);
    expect((await c.post("/api/auth/register", body, { origin: "https://evil.example" })).status).toBe(403);
    expect((await c.post("/api/auth/register", body, { origin: null })).status).toBe(403);
    // Outra origem recusada também não recebe cabeçalho CORS.
    const refused = await h.app.inject({ method: "POST", url: "/api/auth/register", headers: { origin: "https://evil.example", "content-type": "application/json" }, payload: JSON.stringify(body) });
    expect(refused.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("localhost só vale fora de produção; em produção é recusado", async () => {
    const dev = await h.app.inject({ method: "OPTIONS", url: "/api/auth/login", headers: { origin: "http://localhost:5173", "access-control-request-method": "POST" } });
    expect(dev.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    await h.close();
    h = await startHarness({ NODE_ENV: "production" });
    const prod = await h.app.inject({ method: "OPTIONS", url: "/api/auth/login", headers: { origin: "http://localhost:5173", "access-control-request-method": "POST" } });
    expect(prod.headers["access-control-allow-origin"]).toBeUndefined();
    expect((await new Client(h).post("/api/auth/register", { email: "a@b.com", password: GOOD_PASSWORD }, { origin: "http://localhost:5173" })).status).toBe(403);
    expect((await new Client(h).post("/api/auth/register", { email: "a@b.com", password: GOOD_PASSWORD }, { origin: ORIGIN })).status).toBe(202);
  });
});

describe("cookie de sessão para o front e a API", () => {
  const loginHeader = async (env: Record<string, string>) => {
    await h.close();
    h = await startHarness(env);
    const c = new Client(h);
    await c.register("cookie@teste.com");
    const response = await h.app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN, "content-type": "application/json" }, payload: JSON.stringify({ email: "cookie@teste.com", password: GOOD_PASSWORD }) });
    return String(response.headers["set-cookie"]);
  };

  it("Domain da variável, SameSite=Lax, Secure, HttpOnly, Path=/ e prefixo __Secure- (sem __Host-)", async () => {
    const header = await loginHeader({ COOKIE_DOMAIN: ".playliferush.com" });
    expect(header).toMatch(/^__Secure-lr_sid=/);
    expect(header).not.toContain("__Host-");
    expect(header).toMatch(/Domain=\.?playliferush\.com/i);
    expect(header).toMatch(/SameSite=Lax/i);
    expect(header).toMatch(/;\s*Secure/i);
    expect(header).toMatch(/HttpOnly/i);
    expect(header).toMatch(/Path=\//);
    expect(header).toMatch(/Max-Age=2592000/);
  });

  it("sem COOKIE_DOMAIN o cookie é só do host da API (dev sem domínio)", async () => {
    const header = await loginHeader({});
    expect(header).not.toMatch(/Domain=/i);
    expect(header).toMatch(/Secure/i);
  });

  it("o logout apaga o cookie com o mesmo Domain", async () => {
    await h.close();
    h = await startHarness({ COOKIE_DOMAIN: ".playliferush.com" });
    const c = new Client(h);
    await c.signUp("saida@teste.com");
    const out = await h.app.inject({ method: "POST", url: "/api/auth/logout", headers: { origin: ORIGIN, "content-type": "application/json", cookie: `__Secure-lr_sid=${c.cookies.get("__Secure-lr_sid")}` }, payload: "{}" });
    const header = String(out.headers["set-cookie"]);
    expect(header).toMatch(/Domain=\.?playliferush\.com/i);
    expect(header).toMatch(/Expires=Thu, 01 Jan 1970|Max-Age=0/i);
  });

  it("sem COOKIE_SECURE o nome é lr_sid e o cookie não é Secure (só desenvolvimento)", async () => {
    const header = await loginHeader({ COOKIE_SECURE: "false" });
    expect(header).toMatch(/^lr_sid=/);
    expect(header).not.toMatch(/;\s*Secure/i);
  });
});

describe("IP do cliente atrás de um proxy", () => {
  it("por padrão o cabeçalho do proxy é ignorado (nada de IP forjado para fugir do limite)", async () => {
    let n = 0;
    await h.close();
    h = await startHarness({ CLIENT_IP_HEADER: "cf-connecting-ip" });
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      n += 1;
      const r = await h.app.inject({ method: "POST", url: "/api/auth/register", remoteAddress: "fd00::9:9:9", headers: { origin: ORIGIN, "content-type": "application/json", "cf-connecting-ip": `2001:db8::${n}`, "x-forwarded-for": `2001:db8:1::${n}` }, payload: JSON.stringify({ email: `h${i}@teste.com`, password: GOOD_PASSWORD }) });
      statuses.push(r.statusCode);
    }
    expect(statuses.slice(10)).toEqual([429, 429]);
  });

  it("com TRUST_PROXY ligado, o IP vem do cabeçalho configurado", async () => {
    await h.close();
    h = await startHarness({ TRUST_PROXY: "true", CLIENT_IP_HEADER: "cf-connecting-ip" });
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const r = await h.app.inject({ method: "POST", url: "/api/auth/register", remoteAddress: "fd00::9:9:9", headers: { origin: ORIGIN, "content-type": "application/json", "cf-connecting-ip": `2001:db8::${i + 1}` }, payload: JSON.stringify({ email: `i${i}@teste.com`, password: GOOD_PASSWORD }) });
      statuses.push(r.statusCode);
    }
    expect(statuses.every((s) => s === 202)).toBe(true); // 12 IPs diferentes: nenhum bate no limite
  });
});
