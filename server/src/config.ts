import { readFileSync } from "node:fs";
import { loadLiveConfig } from "./live/config.js";
import type { LiveConfig } from "./live/config.js";

// Configuração do servidor: tudo vem de variáveis de ambiente (ver .env.example na raiz). Nenhum segredo no repositório.

export interface GoogleConfig {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
}

export interface Argon2Params {
  readonly memoryCost: number;
  readonly timeCost: number;
  readonly parallelism: number;
}

export interface Config {
  readonly env: "production" | "development" | "test";
  readonly host: string;
  readonly port: number;
  /** Endereço público da API (sem esquema). */
  readonly publicHost: string;
  /** Origem pública da API: só serve para montar o redirect URI do Google. */
  readonly publicOrigin: string;
  /** Origem do front (o jogo estático): destino dos redirecionamentos e origem aceita por CORS e pela checagem de CSRF. */
  readonly frontendOrigin: string;
  /**
   * Origens que podem chamar a API com credenciais: o front, as de `ALLOWED_ORIGINS` e, só fora de produção, as de
   * localhost. Fora desta lista não há cabeçalho CORS e as rotas que mudam estado respondem 403.
   */
  readonly allowedOrigins: readonly string[];
  /** Conexão pelo `DATABASE_URL` ou, se ausente, pelas variáveis PG* padrão do `pg`. */
  readonly databaseUrl: string | undefined;
  readonly sessionSecret: string;
  readonly cookieSecure: boolean;
  /** `Domain` do cookie de sessão (ex.: `.exemplo.com`, para valer no front e na API); sem ele, o cookie é só do host da API. */
  readonly cookieDomain: string | undefined;
  /**
   * Em quem confiar para o IP do cliente (`req.ip`): `false` (padrão: o IP da conexão), `true` (qualquer X-Forwarded-For:
   * só se a porta NÃO estiver exposta), um número de proxies, ou uma lista de IPs/CIDRs de proxies confiáveis.
   */
  readonly trustProxy: boolean | number | string[];
  /** Cabeçalho com o IP real do cliente (ex.: `cf-connecting-ip`), lido só se `trustProxy` não for `false`. */
  readonly clientIpHeader: string | undefined;
  /** `null` = sem Google: o botão some. */
  readonly google: GoogleConfig | null;
  /** O que o envio de e-mail faz: `log` (só em dev: o link vai para o log) ou `disabled` (recuperação desligada). */
  readonly mailer: "log" | "disabled";
  readonly smtpConfigured: boolean;
  readonly requireVerifiedEmail: boolean;
  readonly argon2: Argon2Params;
  readonly logLevel: string;
  /** INSEGURO: aceita qualquer certificado do banco externo. Só por opção explícita (DATABASE_SSL_INSECURE). */
  readonly databaseSslInsecure: boolean;
  readonly commonPasswordsFile: string | undefined;
  /** Online ao vivo (`server/src/live/`): desligado por padrão (`LIVE_ENABLED`). */
  readonly live: LiveConfig;
}

type Env = Readonly<Record<string, string | undefined>>;

const LOCAL_ORIGINS = ["http://localhost:5173", "http://localhost:4173"];

function origins(list: string | undefined): string[] {
  return (list ?? "").split(",").map((origin) => origin.trim().replace(/\/+$/, "")).filter(Boolean);
}

function trustProxy(value: string | undefined): boolean | number | string[] {
  const text = value?.trim() ?? "";
  if (text === "" || /^(0|false|no|nao|não)$/i.test(text)) return false;
  if (/^(1|true|yes|sim)$/i.test(text) && text !== "1") return true;
  if (/^\d+$/.test(text)) return Number(text);
  return text.split(",").map((entry) => entry.trim()).filter(Boolean);
}

const PLACEHOLDER = /^(troque|change|placeholder|exemplo|example|secret|senha)/i;

function flag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return /^(1|true|yes|sim)$/i.test(value);
}

export function loadConfig(env: Env = process.env): Config {
  const mode = env.NODE_ENV === "production" ? "production" : env.NODE_ENV === "test" ? "test" : "development";
  const publicHost = env.PUBLIC_HOST?.trim() || "api.playliferush.com";
  const publicOrigin = (env.PUBLIC_ORIGIN?.trim() || `https://${publicHost}`).replace(/\/+$/, "");
  const frontendOrigin = (env.FRONTEND_ORIGIN?.trim() || "https://playliferush.com").replace(/\/+$/, "");
  const sessionSecret = env.SESSION_SECRET ?? "";
  if (mode === "production" && (sessionSecret.length < 32 || PLACEHOLDER.test(sessionSecret))) {
    throw new Error("SESSION_SECRET ausente, curto (mínimo 32 caracteres) ou ainda é o placeholder. Gere um com: openssl rand -hex 32");
  }
  const googleId = env.GOOGLE_CLIENT_ID?.trim();
  const googleSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  const smtpConfigured = Boolean(env.SMTP_HOST?.trim());
  return {
    env: mode,
    host: env.HOST?.trim() || "::",
    port: Number(env.PORT) || 3000,
    publicHost,
    publicOrigin,
    frontendOrigin,
    allowedOrigins: [...new Set([frontendOrigin, ...origins(env.ALLOWED_ORIGINS), ...(mode === "production" ? [] : LOCAL_ORIGINS)])],
    databaseUrl: env.DATABASE_URL?.trim() || undefined,
    sessionSecret: sessionSecret || "dev-only-secret-do-not-use-in-production-0000",
    cookieSecure: flag(env.COOKIE_SECURE, true),
    cookieDomain: env.COOKIE_DOMAIN?.trim() || undefined,
    trustProxy: trustProxy(env.TRUST_PROXY),
    clientIpHeader: env.CLIENT_IP_HEADER?.trim().toLowerCase() || undefined,
    google: googleId && googleSecret ? { clientId: googleId, clientSecret: googleSecret, redirectUri: `${publicOrigin}/api/auth/google/callback` } : null,
    // Nenhum provedor de e-mail está integrado: com SMTP_* o servidor só avisa; em produção a recuperação fica desabilitada.
    mailer: mode === "production" ? "disabled" : env.MAILER === "disabled" ? "disabled" : "log",
    smtpConfigured,
    requireVerifiedEmail: flag(env.REQUIRE_VERIFIED_EMAIL, false),
    // OWASP: argon2id com 19 MiB, 2 passes, 1 de paralelismo é o mínimo recomendado.
    argon2: { memoryCost: Number(env.ARGON2_MEMORY_KIB) || 19456, timeCost: Number(env.ARGON2_TIME_COST) || 2, parallelism: 1 },
    logLevel: env.LOG_LEVEL?.trim() || "info",
    databaseSslInsecure: flag(env.DATABASE_SSL_INSECURE, false),
    commonPasswordsFile: env.COMMON_PASSWORDS_FILE?.trim() || undefined,
    live: loadLiveConfig(env, mode),
  };
}

/** Lê um arquivo de texto (uma entrada por linha). */
export function readLines(path: string): string[] {
  return readFileSync(path, "utf8").split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("#"));
}
