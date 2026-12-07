import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { poolOptions } from "../src/db.js";
import { FailureLock, RateLimiter } from "../src/ratelimit.js";

describe("configuração", () => {
  it("em produção exige um SESSION_SECRET de verdade", () => {
    expect(() => loadConfig({ NODE_ENV: "production" })).toThrow(/SESSION_SECRET/);
    expect(() => loadConfig({ NODE_ENV: "production", SESSION_SECRET: "troque-por-um-valor-aleatorio-de-pelo-menos-32-caracteres" })).toThrow(/SESSION_SECRET/);
    const ok = loadConfig({ NODE_ENV: "production", SESSION_SECRET: "a".repeat(40), PUBLIC_HOST: "api.exemplo.com" });
    expect(ok.publicOrigin).toBe("https://api.exemplo.com");
    expect(ok.frontendOrigin).toBe("https://playliferush.com");
    expect(ok.mailer).toBe("disabled"); // produção sem SMTP integrado: recuperação desligada
  });
  it("Google só existe com as duas variáveis", () => {
    expect(loadConfig({ GOOGLE_CLIENT_ID: "a" }).google).toBeNull();
    expect(loadConfig({ GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "b" }).google).toBeNull();
    expect(loadConfig({ GOOGLE_CLIENT_ID: "   ", GOOGLE_CLIENT_SECRET: "b" }).google).toBeNull();
    const g = loadConfig({ GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "b", PUBLIC_HOST: "api.playliferush.com" }).google;
    expect(g?.redirectUri).toBe("https://api.playliferush.com/api/auth/google/callback");
  });
  it("os padrões são a API em api.playliferush.com e o front em playliferush.com", () => {
    const config = loadConfig({});
    expect(config.publicHost).toBe("api.playliferush.com");
    expect(config.frontendOrigin).toBe("https://playliferush.com");
    expect(config.cookieDomain).toBeUndefined();
  });
  it("origens com credenciais: o front e as configuradas; localhost só fora de produção", () => {
    const production = loadConfig({ NODE_ENV: "production", SESSION_SECRET: "a".repeat(40), ALLOWED_ORIGINS: "https://outro.exemplo.com/" });
    expect(production.allowedOrigins).toEqual(["https://playliferush.com", "https://outro.exemplo.com"]);
    const dev = loadConfig({});
    expect(dev.allowedOrigins).toContain("http://localhost:5173");
    expect(dev.allowedOrigins).toContain("https://playliferush.com");
  });
  it("TRUST_PROXY: desligado por padrão; número de proxies; lista de IPs; true", () => {
    expect(loadConfig({}).trustProxy).toBe(false);
    expect(loadConfig({ TRUST_PROXY: "false" }).trustProxy).toBe(false);
    expect(loadConfig({ TRUST_PROXY: "1" }).trustProxy).toBe(1);
    expect(loadConfig({ TRUST_PROXY: "true" }).trustProxy).toBe(true);
    expect(loadConfig({ TRUST_PROXY: "fd00::/8, fd01::1" }).trustProxy).toEqual(["fd00::/8", "fd01::1"]);
    expect(loadConfig({ CLIENT_IP_HEADER: "CF-Connecting-IP" }).clientIpHeader).toBe("cf-connecting-ip");
  });
  it("DATABASE_URL tem prioridade sobre PG* e usa TLS com verificação fora de localhost", () => {
    const previous = { host: process.env.PGHOST, user: process.env.PGUSER };
    process.env.PGHOST = "host-que-deve-ser-ignorado";
    process.env.PGUSER = "usuario-que-deve-ser-ignorado";
    try {
      const options = poolOptions("postgres://dono:s%40nha@db.exemplo.com:6543/meubanco?sslmode=require");
      expect(options).toMatchObject({ host: "db.exemplo.com", port: 6543, user: "dono", password: "s@nha", database: "meubanco", ssl: { rejectUnauthorized: true } });
      // Sem URL: nenhuma opção de conexão, o `pg` lê PG* do ambiente.
      expect(poolOptions(undefined)).not.toHaveProperty("host");
    } finally {
      if (previous.host === undefined) delete process.env.PGHOST; else process.env.PGHOST = previous.host;
      if (previous.user === undefined) delete process.env.PGUSER; else process.env.PGUSER = previous.user;
    }
  });
  it("TLS do banco: verifica o certificado por padrão; sem verificação só por opção explícita; disable só em localhost", () => {
    const remote = "postgres://u:p@db.exemplo.com/db";
    // Padrão remoto, require, verify-ca e verify-full: verificam.
    expect(poolOptions(remote).ssl).toEqual({ rejectUnauthorized: true });
    for (const mode of ["require", "verify-ca", "verify-full"]) expect(poolOptions(`${remote}?sslmode=${mode}`).ssl).toEqual({ rejectUnauthorized: true });
    // Desligar a verificação: só com a opção explícita (DATABASE_SSL_INSECURE), nunca pela URL.
    expect(poolOptions(`${remote}?sslmode=require`, { insecureTls: true }).ssl).toEqual({ rejectUnauthorized: false });
    expect(loadConfig({}).databaseSslInsecure).toBe(false);
    expect(loadConfig({ DATABASE_SSL_INSECURE: "true" }).databaseSslInsecure).toBe(true);
    // disable: só Postgres local.
    expect(poolOptions("postgres://u:p@localhost/db").ssl).toBe(false);
    expect(poolOptions("postgres://u:p@[::1]:5432/db?sslmode=disable").ssl).toBe(false);
    expect(() => poolOptions(`${remote}?sslmode=disable`)).toThrow(/localhost/);
    // Modos que não verificam ou que não existem: recusados.
    for (const mode of ["prefer", "allow", "no-verify"]) expect(() => poolOptions(`${remote}?sslmode=${mode}`)).toThrow(/sslmode/);
  });
  it("URL no formato do Neon: TLS verificado e channel binding ligado", () => {
    const neon = poolOptions("postgresql://liferush:s3nha@ep-exemplo-123456.eu-central-1.aws.neon.tech/liferush?sslmode=require&channel_binding=require");
    expect(neon).toMatchObject({ host: "ep-exemplo-123456.eu-central-1.aws.neon.tech", port: 5432, user: "liferush", database: "liferush", ssl: { rejectUnauthorized: true }, enableChannelBinding: true });
    expect(poolOptions("postgres://u:p@db.exemplo.com/db?sslmode=require").enableChannelBinding).toBe(false);
    expect(poolOptions("postgres://u:p@db.exemplo.com/db?channel_binding=prefer").enableChannelBinding).toBe(true);
    expect(() => poolOptions("postgres://u:p@db.exemplo.com/db?channel_binding=talvez")).toThrow(/channel_binding/);
  });
});

describe("limitadores", () => {
  it("janela deslizante", () => {
    let now = 0;
    const limiter = new RateLimiter(() => now);
    const rule = { max: 2, windowMs: 1000 };
    expect(limiter.hit("k", rule).allowed).toBe(true);
    expect(limiter.hit("k", rule).allowed).toBe(true);
    const denied = limiter.hit("k", rule);
    expect(denied).toEqual({ allowed: false, retryAfter: 1 });
    now = 1001;
    expect(limiter.hit("k", rule).allowed).toBe(true);
    expect(limiter.hit("outra", rule).allowed).toBe(true);
  });
  it("bloqueio progressivo dobra a espera até o teto e zera no sucesso", () => {
    let now = 0;
    const lock = new FailureLock({ freeFailures: 2, baseMs: 1000, maxMs: 4000 }, () => now);
    lock.fail("a"); lock.fail("a");
    expect(lock.locked("a")).toBe(0);
    lock.fail("a");
    expect(lock.locked("a")).toBe(1);
    now = 1000;
    lock.fail("a");
    expect(lock.locked("a")).toBe(2);
    now = 3000;
    lock.fail("a");
    expect(lock.locked("a")).toBe(4);
    now = 8000; // passou do teto
    lock.fail("a");
    expect(lock.locked("a")).toBe(4);
    lock.succeed("a");
    expect(lock.locked("a")).toBe(0);
  });
});
