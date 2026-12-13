import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { isRoomCode, parseNameRequest, roomInfo } from "../../../rules/online/index.js";
import type { Ctx } from "../context.js";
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

  const limited = (request: FastifyRequest, reply: FastifyReply, key: string, max: number, windowMs: number) => {
    const verdict = ctx.limiter.hit(`live:${key}:${request.clientIp}`, { max, windowMs });
    if (!verdict.allowed) refuse(reply, "rate_limited", verdict.retryAfter);
    return !verdict.allowed;
  };

  /** O código da URL, se tem a forma certa e a sala existe. */
  const roomCode = (request: FastifyRequest<{ Params: CodeParams }>) => {
    const code = request.params.code;
    return isRoomCode(code) && hub.peek(code) ? code : null;
  };

  app.post("/api/rooms", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (limited(request, reply, "create", live.createPerHour, 60 * 60_000)) return reply;
    const body = parseNameRequest(request.body);
    if (!body.ok) return refuse(reply, body.error === "bad_message" ? "bad_name" : body.error);
    const created = await hub.create(body.name, request.clientIp);
    if (!created.ok) return refuse(reply, created.refusal);
    setSeatCookie(reply, created.room.code, created.token);
    return reply.code(201).send({ code: created.room.code, room: roomInfo(created.room) });
  });

  app.get<{ Params: CodeParams }>("/api/rooms/:code", async (request, reply) => {
    if (limited(request, reply, "join", live.joinPerMinute, 60_000)) return reply;
    const code = roomCode(request);
    if (!code) return refuse(reply, "not_found");
    return { ...roomInfo(hub.peek(code)!), member: hub.memberOf(code, request.cookies[cookie]) !== null };
  });

  app.post<{ Params: CodeParams }>("/api/rooms/:code/join", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (limited(request, reply, "join", live.joinPerMinute, 60_000)) return reply;
    const code = roomCode(request);
    if (!code) return refuse(reply, "not_found");
    // Um navegador ocupa um lugar por sala: quem já tem o cookie desta sala continua com o mesmo lugar.
    if (hub.memberOf(code, request.cookies[cookie])) return { code, room: roomInfo(hub.peek(code)!) };
    const body = parseNameRequest(request.body);
    if (!body.ok) return refuse(reply, body.error === "bad_message" ? "bad_name" : body.error);
    const joined = await hub.join(code, body.name);
    if (!joined.ok) return refuse(reply, joined.refusal);
    setSeatCookie(reply, code, joined.token);
    return { code, room: roomInfo(joined.room) };
  });

  app.get<{ Params: CodeParams }>(
    "/api/rooms/:code/ws",
    {
      websocket: true,
      // Antes do upgrade: origem (contra o sequestro de WebSocket entre sites, já que o cookie vai junto), sala, cookie
      // do lugar e conexões por IP. Recusa aqui é uma resposta HTTP comum; nada de socket aberto.
      preValidation: async (request, reply) => {
        const origin = request.headers.origin;
        if (origin === undefined || !allowedOrigins.has(origin)) return reply.code(403).send({ error: "origem_invalida", message: "Pedido recusado: origem não reconhecida." });
        const code = roomCode(request);
        if (!code) return refuse(reply, "not_found");
        if (!hub.memberOf(code, request.cookies[cookie])) return reply.code(401).send({ error: "sem_lugar", message: "Você não tem lugar nesta sala." });
        if (!hub.canConnect(request.clientIp)) return refuse(reply, "rate_limited");
      },
    },
    (socket, request) => {
      const code = request.params.code;
      const member = hub.memberOf(code, request.cookies[cookie]);
      if (!member) {
        socket.close(1008, "sem_lugar");
        return;
      }
      hub.attach(code, member, socket, request.clientIp);
    },
  );
}
