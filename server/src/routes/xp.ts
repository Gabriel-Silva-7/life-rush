import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth.js";
import type { Ctx } from "../context.js";
import { xpConfig } from "../xp/config.js";
import { levelOf } from "../xp/levels.js";
import { applyReport } from "../xp/service.js";
import type { Report } from "../xp/service.js";
import { limited } from "./auth.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const messages = {
  seat_taken: "Esse lugar da partida já é de outra conta.",
  already_in_game: "Esta conta já ocupa outro lugar nesta partida.",
  out_of_order: "Semana fora de ordem.",
  too_many_weeks: "Semanas demais para uma partida.",
  ended: "Esta partida já terminou.",
  end_too_early: "A partida ainda não tem semanas suficientes para terminar.",
  unknown_achievement: "Conquista desconhecida.",
  end_achievement_early: "Essa conquista só vale no fim da partida.",
} as const;

const isInt = (value: unknown, min: number, max: number): value is number => typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

/** Valida o formato do relatório do cliente (o que ele afirma é outra questão: ver limites de plausibilidade no serviço). */
function parseReport(body: unknown): Report | string {
  if (!body || typeof body !== "object") return "corpo inválido";
  const input = body as Record<string, unknown>;
  if (typeof input.gameId !== "string" || !UUID.test(input.gameId)) return "gameId inválido";
  if (!isInt(input.seat, 0, 3)) return "lugar inválido";
  const achievements = input.achievements === undefined ? [] : input.achievements;
  if (!Array.isArray(achievements) || achievements.length > 12 || achievements.some((id) => typeof id !== "string" || id.length > 40)) return "conquistas inválidas";
  const base = { gameId: input.gameId.toLowerCase(), seat: input.seat, achievements: achievements as string[] };
  if (input.kind === "week") {
    const { week, meals, leisure, noBurnout, noHospital } = input;
    if (!isInt(week, 1, 999) || [meals, leisure, noBurnout, noHospital].some((flag) => typeof flag !== "boolean")) return "semana inválida";
    return { ...base, kind: "week", week, meals: meals as boolean, leisure: leisure as boolean, noBurnout: noBurnout as boolean, noHospital: noHospital as boolean };
  }
  if (input.kind === "end") {
    if (!isInt(input.place, 1, 4) || typeof input.objectiveDone !== "boolean" || !isInt(input.score, 0, xpConfig.limits.maxScore)) return "fim inválido";
    return { ...base, kind: "end", place: input.place, objectiveDone: input.objectiveDone, score: input.score };
  }
  if (input.kind === "achievements") return { ...base, kind: "achievements" };
  return "tipo inválido";
}

export async function xpRoutes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  app.get("/api/xp/config", async () => ({
    provisional: true,
    level: xpConfig.level,
    titles: xpConfig.titles,
    achievementXp: xpConfig.achievementXp,
    achievements: xpConfig.achievements.map(({ id, name, description }) => ({ id, name, description })),
  }));

  app.post("/api/xp/report", async (request, reply) => {
    if (!requireAuth(request, reply)) return;
    const account = request.auth.account;
    if (limited(ctx, request, reply, "xp", account.id, { max: 600, windowMs: 60_000 }, { max: xpConfig.limits.maxEventsPerMinute, windowMs: 60_000 })) return;
    const report = parseReport(request.body);
    if (typeof report === "string") return reply.code(400).send({ error: "relatorio_invalido", message: report });
    const outcome = await applyReport(ctx.db, account.id, report);
    if (!outcome.ok) return reply.code(409).send({ error: outcome.refusal, message: messages[outcome.refusal] });
    return { duplicate: outcome.duplicate, awards: outcome.awards, xp: outcome.xp, level: levelOf(outcome.xp) };
  });
}
