import type pg from "pg";
import type { Db } from "../db.js";
import { withTx } from "../db.js";
import { achievementById, xpConfig } from "./config.js";
import type { XpConfig } from "./config.js";

// Recompensas. O cliente REPORTA e é falsificável (risco aceito nesta versão): o servidor aplica
// limites de plausibilidade e, sobretudo, garante que cada recompensa conta UMA vez (chaves únicas no banco).

export interface WeekReport {
  readonly kind: "week";
  readonly week: number;
  readonly meals: boolean;
  readonly leisure: boolean;
  readonly noBurnout: boolean;
  readonly noHospital: boolean;
}

export interface EndReport {
  readonly kind: "end";
  /** Colocação final (1 a 4; os bots contam). */
  readonly place: number;
  /** Pontuação final por categorias (0 até `limits.maxScore`; a penalidade de Estresse já descontada). */
  readonly score: number;
  readonly objectiveDone: boolean;
}

export interface AchievementsReport {
  readonly kind: "achievements";
}

export type Report = (WeekReport | EndReport | AchievementsReport) & {
  readonly gameId: string;
  readonly seat: number;
  readonly achievements: readonly string[];
};

export type Refusal = "seat_taken" | "already_in_game" | "out_of_order" | "too_many_weeks" | "ended" | "end_too_early" | "unknown_achievement" | "end_achievement_early";

export interface Award {
  readonly kind: "week" | "end" | "achievement";
  readonly xp: number;
  readonly ref?: string;
}

export type Outcome =
  | { readonly ok: true; readonly duplicate: boolean; readonly awards: readonly Award[]; readonly xp: number }
  | { readonly ok: false; readonly refusal: Refusal };

/** XP da semana: base + por item cumprido, no máximo `week.max`. */
export function weekXp(report: Pick<WeekReport, "meals" | "leisure" | "noBurnout" | "noHospital">, config: XpConfig = xpConfig): number {
  const items = [report.meals, report.leisure, report.noBurnout, report.noHospital].filter(Boolean).length;
  return Math.min(config.week.max, config.week.base + config.week.perItem * items);
}

/** XP da pontuação final por categorias: `xp` a cada `per` pontos, até `max`. */
export function scoreXp(score: number, config: XpConfig = xpConfig): number {
  const { per, xp, max } = config.end.score;
  return Math.min(max, Math.floor(Math.max(0, score) / per) * xp);
}

/** XP do fim da partida: terminar + colocação + objetivo cumprido + pontuação por categorias. */
export function endXp(report: Pick<EndReport, "place" | "objectiveDone" | "score">, config: XpConfig = xpConfig): number {
  return config.end.finish + (config.end.place[String(report.place)] ?? 0) + (report.objectiveDone ? config.end.objective : 0) + scoreXp(report.score, config);
}

export async function applyReport(db: Db, accountId: string, report: Report, config: XpConfig = xpConfig): Promise<Outcome> {
  for (const id of report.achievements) {
    if (!achievementById.has(id)) return { ok: false, refusal: "unknown_achievement" };
  }
  try {
    return await withTx(db, (tx) => apply(tx, accountId, report, config));
  } catch (error) {
    // Recusa no meio da transação: tudo é desfeito (nem o lugar fica reivindicado).
    if (error instanceof Refused) return { ok: false, refusal: error.refusal };
    throw error;
  }
}

class Refused extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal);
  }
}

async function apply(tx: pg.PoolClient, accountId: string, report: Report, config: XpConfig): Promise<Outcome> {
  const { gameId, seat } = report;
  // O lugar da partida é de uma conta só, e a conta ocupa um lugar só por partida.
  const mine = await tx.query("select 1 from game_claims where game_id = $1 and account_id = $2 and seat <> $3", [gameId, accountId, seat]);
  if (mine.rowCount) throw new Refused("already_in_game");
  await tx.query("insert into game_claims (game_id, seat, account_id) values ($1, $2, $3) on conflict (game_id, seat) do nothing", [gameId, seat, accountId]);
  const claim = await tx.query<{ account_id: string }>("select account_id from game_claims where game_id = $1 and seat = $2 for update", [gameId, seat]);
  if (claim.rows[0]?.account_id !== accountId) throw new Refused("seat_taken");

  const awards: Award[] = [];
  let duplicate = false;
  const insertEvent = async (kind: Award["kind"], xp: number, extra: { week?: number; ref?: string; detail?: object }): Promise<boolean> => {
    const result = await tx.query(
      `insert into xp_events (account_id, kind, game_id, seat, week, ref, xp, detail)
       values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict do nothing`,
      [accountId, kind, gameId, seat, extra.week ?? null, extra.ref ?? null, xp, extra.detail ? JSON.stringify(extra.detail) : null],
    );
    return (result.rowCount ?? 0) > 0;
  };

  const state = await tx.query<{ last_week: number | null; weeks: string; ended: boolean }>(
    `select max(week) filter (where kind = 'week') as last_week,
            count(*) filter (where kind = 'week') as weeks,
            bool_or(kind = 'end') as ended
       from xp_events where game_id = $1 and seat = $2`,
    [gameId, seat],
  );
  const { last_week: lastWeek, weeks, ended } = state.rows[0];
  const credited = Number(weeks);

  if (report.kind === "week") {
    if (report.week <= (lastWeek ?? 0)) {
      // Mesma semana de novo (reload, retentativa, retomada do save): sem XP. Semana antiga e inexistente: fora de ordem.
      const seen = await tx.query("select 1 from xp_events where game_id = $1 and seat = $2 and kind = 'week' and week = $3", [gameId, seat, report.week]);
      if (!seen.rowCount) throw new Refused("out_of_order");
      duplicate = true;
    } else if (ended) {
      throw new Refused("ended");
    } else if (report.week > config.limits.maxWeeksPerGame || credited >= config.limits.maxWeeksPerGame) {
      throw new Refused("too_many_weeks");
    } else {
      const xp = weekXp(report, config);
      if (await insertEvent("week", xp, { week: report.week, detail: { meals: report.meals, leisure: report.leisure, noBurnout: report.noBurnout, noHospital: report.noHospital } })) {
        awards.push({ kind: "week", xp });
      } else duplicate = true;
    }
  } else if (report.kind === "end") {
    if (ended) {
      duplicate = true;
    } else if (credited < config.end.minWeeksCredited) {
      throw new Refused("end_too_early");
    } else {
      const xp = endXp(report, config);
      if (await insertEvent("end", xp, { detail: { place: report.place, objectiveDone: report.objectiveDone, score: report.score } })) awards.push({ kind: "end", xp });
      else duplicate = true;
    }
  }

  const endNow = report.kind === "end" && !duplicate && awards.some((award) => award.kind === "end");
  const mayClaimEnd = ended || endNow;
  for (const id of report.achievements) {
    const def = achievementById.get(id)!;
    if (def.when === "end" && !mayClaimEnd) throw new Refused("end_achievement_early");
  }
  for (const id of new Set(report.achievements)) {
    const fresh = await tx.query("insert into account_achievements (account_id, achievement_id, game_id) values ($1, $2, $3) on conflict do nothing", [accountId, id, gameId]);
    if (fresh.rowCount && (await insertEvent("achievement", config.achievementXp, { ref: id }))) awards.push({ kind: "achievement", xp: config.achievementXp, ref: id });
  }

  const gained = awards.reduce((sum, award) => sum + award.xp, 0);
  const total = await tx.query<{ xp: number }>("update accounts set xp = xp + $2 where id = $1 returning xp", [accountId, gained]);
  return { ok: true, duplicate, awards, xp: total.rows[0].xp };
}
