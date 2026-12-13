import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet } from "jose";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { GOOGLE_ISSUERS, verifyGoogleIdToken } from "../src/google.js";
import { Client, GOOD_PASSWORD, ORIGIN, startHarness } from "./helpers.js";
import type { Harness } from "./helpers.js";

let h: Harness;
beforeEach(async () => {
  await h?.close();
  h = await startHarness();
});
afterAll(async () => h?.close());

/** Começa o fluxo e devolve o state que o Google devolveria. */
async function begin(c: Client) {
  const start = await c.get("/api/auth/google/start");
  expect(start.status).toBe(302);
  const location = new URL(start.location!);
  expect(location.origin).toBe("https://accounts.google.test");
  return location.searchParams.get("state")!;
}

describe("login com Google (fluxo)", () => {
  it("o início leva state, nonce e PKCE S256 e prende o fluxo a este navegador", async () => {
    const c = new Client(h);
    const state = await begin(c);
    expect(state.length).toBeGreaterThanOrEqual(43);
    expect(h.google.lastNonce.length).toBeGreaterThanOrEqual(43);
    expect(h.google.lastChallenge.length).toBe(43); // sha256 em base64url
    const row = await h.db.query("select state_hash, code_verifier from oauth_states");
    expect(row.rows).toHaveLength(1);
    expect(row.rows[0].state_hash).not.toContain(state); // só o hash
    expect(c.cookies.has("lr_oauth")).toBe(true);
  });

  it("cria a conta no primeiro acesso e abre a sessão", async () => {
    const c = new Client(h);
    const state = await begin(c);
    const done = await c.get(`/api/auth/google/callback?code=abc&state=${state}`);
    expect(done.location).toBe(`${ORIGIN}/?conta=ok`);
    const me = await c.get("/api/auth/me");
    expect(me.json.account).toMatchObject({ email: "pessoa@gmail.com", displayName: "Pessoa Google", googleLinked: true, hasPassword: false, emailVerified: true });
    // De novo (mesmo sub): entra na mesma conta.
    const again = new Client(h);
    await again.get(`/api/auth/google/callback?code=abc&state=${await begin(again)}`);
    expect((await h.db.query("select count(*)::int as n from accounts")).rows[0].n).toBe(1);
  });

  it("recusa state inválido, state repetido e state de outro navegador", async () => {
    const c = new Client(h);
    expect((await c.get("/api/auth/google/callback?code=abc&state=inventado")).location).toBe(`${ORIGIN}/?conta=erro&motivo=estado`);
    const state = await begin(c);
    // Outro navegador (sem o cookie de vínculo) com o state roubado: recusado, e sem queimar o state do dono.
    const thief = new Client(h, "fd00::9:9:9");
    expect((await thief.get(`/api/auth/google/callback?code=abc&state=${state}`)).location).toBe(`${ORIGIN}/?conta=erro&motivo=estado`);
    expect((await h.db.query("select count(*)::int as n from accounts")).rows[0].n).toBe(0);
    // Cookie de vínculo errado: recusado, e o state é consumido.
    thief.cookies.set("lr_oauth", "cookie-de-outro-fluxo-qualquer");
    expect((await thief.get(`/api/auth/google/callback?code=abc&state=${state}`)).location).toBe(`${ORIGIN}/?conta=erro&motivo=estado`);
    expect((await c.get(`/api/auth/google/callback?code=abc&state=${state}`)).location).toBe(`${ORIGIN}/?conta=erro&motivo=estado`);
    // State repetido depois de um sucesso também falha.
    const c2 = new Client(h, "fd00::9:9:8");
    const state2 = await begin(c2);
    expect((await c2.get(`/api/auth/google/callback?code=abc&state=${state2}`)).location).toBe(`${ORIGIN}/?conta=ok`);
    const replay = new Client(h, "fd00::9:9:7");
    replay.cookies.set("lr_oauth", c2.cookies.get("lr_oauth") ?? "x");
    expect((await replay.get(`/api/auth/google/callback?code=abc&state=${state2}`)).location).toBe(`${ORIGIN}/?conta=erro&motivo=estado`);
  });

  it("recusa nonce que não bate e id_token inválido", async () => {
    const c = new Client(h);
    const state = await begin(c);
    h.google.lastNonce = "outro-nonce"; // o id_token traria um nonce diferente do pedido
    expect((await c.get(`/api/auth/google/callback?code=abc&state=${state}`)).location).toBe(`${ORIGIN}/?conta=erro&motivo=token`);
    const c2 = new Client(h);
    const state2 = await begin(c2);
    h.google.failVerify = true;
    expect((await c2.get(`/api/auth/google/callback?code=abc&state=${state2}`)).location).toBe(`${ORIGIN}/?conta=erro&motivo=token`);
    expect(await c2.get("/api/auth/me")).toMatchObject({ status: 200, json: { account: null } });
  });

  it("recusa e-mail do Google não verificado", async () => {
    h.google.claims = { ...h.google.claims, emailVerified: false };
    const c = new Client(h);
    expect((await c.get(`/api/auth/google/callback?code=abc&state=${await begin(c)}`)).location).toBe(`${ORIGIN}/?conta=erro&motivo=email_nao_verificado`);
    expect((await h.db.query("select count(*)::int as n from accounts")).rows[0].n).toBe(0);
  });

  it("e-mail já existente numa conta local NÃO é vinculado sozinho", async () => {
    await new Client(h).register("pessoa@gmail.com");
    const c = new Client(h);
    const done = await c.get(`/api/auth/google/callback?code=abc&state=${await begin(c)}`);
    expect(done.location).toBe(`${ORIGIN}/?conta=vincular`);
    expect(await c.get("/api/auth/me")).toMatchObject({ status: 200, json: { account: null } }); // sem sessão
    expect((await h.db.query("select google_sub from accounts")).rows[0].google_sub).toBeNull();
    expect((await c.get("/api/auth/google/pending")).json).toEqual({ email: "pessoa@gmail.com" });

    // Senha errada: não vincula.
    expect((await c.post("/api/auth/google/link", { password: "errada-errada-123" })).status).toBe(401);
    expect((await h.db.query("select google_sub from accounts")).rows[0].google_sub).toBeNull();
    // Com a senha da conta local: vincula e entra.
    const linked = await c.post("/api/auth/google/link", { password: GOOD_PASSWORD });
    expect(linked.status).toBe(200);
    expect(linked.json.account.googleLinked).toBe(true);
    expect((await h.db.query("select google_sub from accounts")).rows[0].google_sub).toBe("google-sub-1");
    expect((await c.get("/api/auth/me")).status).toBe(200);
    // O pedido é de uso único.
    expect((await c.post("/api/auth/google/link", { password: GOOD_PASSWORD })).status).toBe(400);
  });

  it("vincular exige o cookie do pedido (outro navegador não vincula)", async () => {
    await new Client(h).register("pessoa@gmail.com");
    const c = new Client(h);
    await c.get(`/api/auth/google/callback?code=abc&state=${await begin(c)}`);
    const other = new Client(h, "fd00::5:5:5");
    expect((await other.post("/api/auth/google/link", { password: GOOD_PASSWORD })).status).toBe(400);
  });
});

describe("validação do id_token (chaves do Google)", () => {
  async function setup() {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
    const jwks = createLocalJWKSet({ keys: [jwk] });
    const sign = (claims: Record<string, unknown>, options: { iss?: string; aud?: string; exp?: string | number; key?: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"] } = {}) =>
      new SignJWT({ email: "a@b.com", email_verified: true, name: "A", nonce: "n1", ...claims })
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .setSubject("sub-1")
        .setIssuer(options.iss ?? GOOGLE_ISSUERS[0])
        .setAudience(options.aud ?? "client-1")
        .setIssuedAt()
        .setExpirationTime(options.exp ?? "5m")
        .sign(options.key ?? privateKey);
    return { jwks, sign };
  }
  const opts = (jwks: ReturnType<typeof createLocalJWKSet>, nonce = "n1") => ({ jwks, clientId: "client-1", nonce });

  it("aceita um id_token correto", async () => {
    const { jwks, sign } = await setup();
    expect(await verifyGoogleIdToken(await sign({}), opts(jwks))).toEqual({ sub: "sub-1", email: "a@b.com", emailVerified: true, name: "A" });
    expect((await verifyGoogleIdToken(await sign({}, { iss: "accounts.google.com" }), opts(jwks))).sub).toBe("sub-1");
  });

  it("recusa iss, aud, exp, nonce e assinatura errados", async () => {
    const { jwks, sign } = await setup();
    await expect(verifyGoogleIdToken(await sign({}, { iss: "https://evil.example" }), opts(jwks))).rejects.toThrow();
    await expect(verifyGoogleIdToken(await sign({}, { aud: "outro-client" }), opts(jwks))).rejects.toThrow();
    await expect(verifyGoogleIdToken(await sign({}, { exp: Math.floor(Date.now() / 1000) - 600 }), opts(jwks))).rejects.toThrow();
    await expect(verifyGoogleIdToken(await sign({}), opts(jwks, "n2"))).rejects.toThrow(/nonce/);
    await expect(verifyGoogleIdToken(await sign({ nonce: undefined }), opts(jwks))).rejects.toThrow();
    const other = await generateKeyPair("RS256");
    await expect(verifyGoogleIdToken(await sign({}, { key: other.privateKey }), opts(jwks))).rejects.toThrow();
  });
});
