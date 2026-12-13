import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { isRoomCode, parseNameRequest, roomInfo } from "../../../rules/online/index.js";
import type { Ctx } from "../context.js";
import { FailureLock } from "../ratelimit.js";
import { limitKey } from "./address.js";
import type { CreateRefusal, JoinRefusal, LiveHub } from "./hub.js";

// Rotas do online ao vivo. Só existem com LIVE_ENABLED.
//
//   POST /api/rooms               { name }  cria a sala; quem cria é o anfitrião
//   GET  /api/rooms/:code                   dados públicos para a tela de entrada
//   POST /api/rooms/:code/join    { name }  entra no saguão
//   GET  /api/rooms/:code/ws                a conexão ao vivo (upgrade)
//
// Credencial do lugar: um token de 256 bits num cookie httpOnly com `Path=/api/rooms/<código>`; o servidor guarda só o
// HMAC dele (com o SESSION_SECRET). O mesmo cookie vale no `join`, no upgrade e em qualquer reconexão.
//
// Contra adivinhar códigos: cada código errado (sala inexistente, ou upgrade sem lugar) conta para o IP, e depois de
// `lookupFailures` o IP espera antes de qualquer nova consulta. O upgrade responde igual para "sala inexistente" e "sem
// lugar", para não dizer a quem não tem lugar se o código existe. Os limites por IP agrupam o IPv6 por /64 (`limitKey`).

const SEAT_TTL_SECONDS = 24 * 60 * 60;
const BODY_LIMIT = 2 * 1024;

/** `__Secure-` exige Secure; sem Secure (desenvolvimento em http) o nome perde o prefixo, como o cookie de sessão. */
export const seatCookieName = (secure: boolean) => (secure ? "__Secure-lr_seat" : "lr_seat");

interface CodeParams {
  code: string;
}

const refusals: Record<CreateRefusal | JoinRefusal | "not_found" | "bad_name" | "rate_limited", { status: number; message: string }> = {
  full: { status: 503, message: "Servidores cheios. Tente de novo em instantes." },
  too_many_rooms: { status: 429, message: "Você já tem salas abertas demais. Feche uma antes de criar outra." },
  rate_limited: { status: 429, message: "Muitas tentativas. Espere um pouco e tente de novo." },
  not_found: { status: 404, message: "Sala não encontrada." },
  kicked: { status: 403, message: "O anfitrião tirou você desta sala. Tente de novo mais tarde." },
  no_room: { status: 404, message: "Sala não encontrada." },
  wrong_phase: { status: 409, message: "A partida já começou." },
  room_full: { status: 409, message: "A sala está cheia." },
  duplicate_name: { status: 409, message: "Já tem alguém com esse nome na sala." },
  empty_name: { status: 400, message: "Digite um nome." },
  name_too_long: { status: 400, message: "O nome é longo demais." },
  bad_name: { status: 400, message: "Pedido inválido." },
};

function refuse(reply: FastifyReply, error: keyof typeof refusals, retryAfter?: number) {
  const { status, message } = refusals[error];
  if (retryAfter) reply.header("retry-after", String(retryAfter));
  return reply.code(status).send({ error, message });
}

export async function liveRoutes(app: FastifyInstance, ctx: Ctx, hub: LiveHub): Promise<void> {
  const { live, cookieSecure } = ctx.config;
  const cookie = seatCookieName(cookieSecure);
  const allowedOrigins = new Set(ctx.config.allowedOrigins);

  const setSeatCookie = (reply: FastifyReply, code: string, token: string) =>
    reply.setCookie(cookie, token, { path: `/api/rooms/${code}`, httpOnly: true, secure: cookieSecure, sameSite: "lax", maxAge: SEAT_TTL_SECONDS });

  const ipOf = (request: FastifyRequest) => limitKey(request.clientIp);

  const limited = (request: FastifyRequest, reply: FastifyReply, key: string, max: number, windowMs: number, ip: string | null = ipOf(request)) => {
    const verdict = ctx.limiter.hit(ip === null ? `live:${key}` : `live:${key}:${ip}`, { max, windowMs });
    if (!verdict.allowed) refuse(reply, "rate_limited", verdict.retryAfter);
    return !verdict.allowed;
  };

  const lookups = new FailureLock({ freeFailures: live.lookupFailures, baseMs: 60_000, maxMs: 15 * 60_000 });
  const sweeper = setInterval(() => lookups.sweep(), 10 * 60_000);
  sweeper.unref();
  app.addHook("onClose", async () => clearInterval(sweeper));

  /** O IP está esperando depois de códigos errados demais? Responde 429 e devolve `true`. */
  const lookupLocked = (request: FastifyRequest, reply: FastifyReply) => {
    const wait = lookups.locked(ipOf(request));
    if (wait > 0) refuse(reply, "rate_limited", wait);
    return wait > 0;
  };

  /** O código da URL, se tem a forma certa e a sala existe. Um código errado conta para o IP. */
  const roomCode = (request: FastifyRequest<{ Params: CodeParams }>) => {
    const code = request.params.code;
    if (isRoomCode(code) && hub.peek(code)) return code;
    lookups.fail(ipOf(request));
    return null;
  };

  app.post("/api/rooms", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (limited(request, reply, "create", live.createPerHour, 60 * 60_000)) return reply;
    const body = parseNameRequest(request.body);
    if (!body.ok) return refuse(reply, body.error === "bad_message" ? "bad_name" : body.error);
    if (limited(request, reply, "create-total", live.createPerHourTotal, 60 * 60_000, null)) return reply;
    const created = await hub.create(body.name, ipOf(request));
    if (!created.ok) return refuse(reply, created.refusal);
    setSeatCookie(reply, created.room.code, created.token);
    return reply.code(201).send({ code: created.room.code, room: roomInfo(created.room) });
  });

  app.get<{ Params: CodeParams }>("/api/rooms/:code", async (request, reply) => {
    if (limited(request, reply, "join", live.joinPerMinute, 60_000) || lookupLocked(request, reply)) return reply;
    const code = roomCode(request);
    if (!code) return refuse(reply, "not_found");
    return { ...roomInfo(hub.peek(code)!), member: hub.memberOf(code, request.cookies[cookie]) !== null };
  });

  app.post<{ Params: CodeParams }>("/api/rooms/:code/join", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (limited(request, reply, "join", live.joinPerMinute, 60_000) || lookupLocked(request, reply)) return reply;
    const code = roomCode(request);
    if (!code) return refuse(reply, "not_found");
    // Um navegador ocupa um lugar por sala: quem já tem o cookie desta sala continua com o mesmo lugar.
    if (hub.memberOf(code, request.cookies[cookie])) return { code, room: roomInfo(hub.peek(code)!) };
    const body = parseNameRequest(request.body);
    if (!body.ok) return refuse(reply, body.error === "bad_message" ? "bad_name" : body.error);
    const joined = await hub.join(code, body.name, ipOf(request));
    if (!joined.ok) return refuse(reply, joined.refusal);
    setSeatCookie(reply, code, joined.token);
    return { code, room: roomInfo(joined.room) };
  });

  app.get<{ Params: CodeParams }>(
    "/api/rooms/:code/ws",
    {
      websocket: true,
      // Antes do upgrade: origem (contra o sequestro de WebSocket entre sites, já que o cookie vai junto), códigos
      // errados do IP, sala e cookie do lugar (uma resposta só para os dois), aberturas por minuto e conexões por IP.
      // Recusa aqui é uma resposta HTTP comum; nada de socket aberto.
      preValidation: async (request, reply) => {
        const origin = request.headers.origin;
        if (origin === undefined || !allowedOrigins.has(origin)) return reply.code(403).send({ error: "origem_invalida", message: "Pedido recusado: origem não reconhecida." });
        if (lookupLocked(request, reply)) return reply;
        const { code } = request.params;
        if (!isRoomCode(code) || !hub.memberOf(code, request.cookies[cookie])) {
          lookups.fail(ipOf(request));
          return reply.code(401).send({ error: "sem_lugar", message: "Você não tem lugar nesta sala." });
        }
        if (limited(request, reply, "connect", live.connectPerMinute, 60_000)) return reply;
        if (!hub.canConnect(ipOf(request))) return refuse(reply, "rate_limited");
      },
    },
    (socket, request) => {
      const code = request.params.code;
      const member = hub.memberOf(code, request.cookies[cookie]);
      if (!member) {
        socket.close(1008, "sem_lugar");
        return;
      }
      hub.attach(code, member, socket, ipOf(request));
    },
  );
}
