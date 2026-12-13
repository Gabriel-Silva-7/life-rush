import { onlineConfig } from "../../../rules/online/index.js";

// Configuração do online ao vivo. Tudo por variável de ambiente, com padrões
// seguros; nenhum segredo novo (o cookie do lugar usa o SESSION_SECRET que já existe).

export interface LiveConfig {
  /** `LIVE_ENABLED`: sem ele (o padrão), as rotas de sala nem existem (404) e contas/XP seguem iguais. */
  readonly enabled: boolean;
  /** Salas abertas ao mesmo tempo (`LIVE_MAX_ROOMS`; padrão de `content/online.json`, 10). */
  readonly maxRooms: number;
  /** Salas abertas ao mesmo tempo criadas pelo mesmo IP. */
  readonly roomsPerIp: number;
  /** Salas criadas por IP por hora. */
  readonly createPerHour: number;
  /** Salas criadas por hora no servidor inteiro, somando todos os IPs (teto do que fica guardado em memória e no banco). */
  readonly createPerHourTotal: number;
  /** Entradas e consultas de sala (`join`, `GET /api/rooms/:code`) por IP por minuto, contra adivinhar códigos. */
  readonly joinPerMinute: number;
  /**
   * Códigos errados tolerados por IP (consulta, entrada ou conexão a uma sala que não existe ou sem lugar nela). Depois
   * disso, cada novo erro dobra a espera, de 1 min até 15 min, e nenhuma consulta é atendida durante a espera.
   */
  readonly lookupFailures: number;
  /** Conexões WebSocket abertas ao mesmo tempo por IP. */
  readonly connectionsPerIp: number;
  /** Aberturas de WebSocket por IP por minuto (cada conexão e cada queda avisam a sala inteira e gravam no banco). */
  readonly connectPerMinute: number;
  /** Minutos em que o IP de quem o anfitrião tirou do saguão não entra de novo na mesma sala. */
  readonly kickBanMinutes: number;
  /** Tamanho máximo de uma mensagem do cliente, em bytes (acima disso o `ws` fecha com 1009). */
  readonly maxPayload: number;
  /** Mensagens por segundo por conexão (balde de fichas) e a rajada tolerada. */
  readonly messagesPerSecond: number;
  readonly messageBurst: number;
  /**
   * Intervalo do ping do servidor (a Cloudflare fecha conexões ociosas por volta de 100 s; padrão de `content/online.json`).
   * Sem pong em `missedPongs` pings seguidos: queda.
   */
  readonly pingMs: number;
  /** Só fora de produção: fixa a semente das salas (testes reproduzíveis). */
  readonly testSeed: number | null;
}

type Env = Readonly<Record<string, string | undefined>>;

function positive(env: Env, name: string, fallback: number): number {
  const text = env[name]?.trim();
  if (!text) return fallback;
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} precisa ser um número positivo (veio "${text}").`);
  return value;
}

function whole(env: Env, name: string, fallback: number): number {
  const value = Math.floor(positive(env, name, fallback));
  if (value < 1) throw new Error(`${name} precisa ser um inteiro de 1 para cima (veio "${env[name]?.trim()}").`);
  return value;
}

export function loadLiveConfig(env: Env, mode: "production" | "development" | "test"): LiveConfig {
  const seedText = env.LIVE_TEST_SEED?.trim();
  if (seedText && mode === "production") throw new Error("LIVE_TEST_SEED é só para testes: recusado com NODE_ENV=production.");
  const testSeed = seedText ? Number(seedText) : null;
  if (testSeed !== null && (!Number.isInteger(testSeed) || testSeed < 0 || testSeed >= 2 ** 32)) throw new Error("LIVE_TEST_SEED precisa ser um inteiro de 0 a 2^32-1.");
  return {
    enabled: /^(1|true|yes|sim)$/i.test(env.LIVE_ENABLED?.trim() ?? ""),
    maxRooms: whole(env, "LIVE_MAX_ROOMS", onlineConfig.maxRooms),
    roomsPerIp: whole(env, "LIVE_ROOMS_PER_IP", 2),
    createPerHour: whole(env, "LIVE_CREATE_PER_HOUR", 5),
    createPerHourTotal: whole(env, "LIVE_CREATE_PER_HOUR_TOTAL", 120),
    joinPerMinute: whole(env, "LIVE_JOIN_PER_MINUTE", 30),
    lookupFailures: whole(env, "LIVE_LOOKUP_FAILURES", 10),
    connectionsPerIp: whole(env, "LIVE_CONNECTIONS_PER_IP", 8),
    connectPerMinute: whole(env, "LIVE_CONNECT_PER_MINUTE", 60),
    kickBanMinutes: positive(env, "LIVE_KICK_BAN_MINUTES", 10),
    maxPayload: whole(env, "LIVE_MAX_PAYLOAD", onlineConfig.maxMessageChars),
    messagesPerSecond: positive(env, "LIVE_MESSAGES_PER_SECOND", 10),
    messageBurst: whole(env, "LIVE_MESSAGE_BURST", 20),
    pingMs: Math.round(positive(env, "LIVE_PING_SECONDS", onlineConfig.pingMs / 1000) * 1000),
    testSeed,
  };
}
