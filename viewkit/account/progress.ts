import balance from "../../content/balance.json";
import xp from "../../content/xp.json";
import { scoreCategories, scoreCategoriesFor } from "../../rules";
import type { GameState, PlayerResult, PlayerState, ScoreCategoryId, WeekSummary } from "../../rules";
import type { ReportBody } from "./types";

// O que a partida mostra e a conta recompensa. Funções PURAS sobre o estado do jogo (nomes de campo reais de
// rules/types.ts): nada aqui muda a partida. Os números (XP e critérios, provisórios) vivem em content/xp.json; o
// servidor calcula o XP e o cliente só diz o que foi cumprido. O resultado do fim vem da pontuação por categorias
// (content/scoring.json), a mesma do placar.

/** Registro por lugar (só números e ids; nenhuma credencial) guardado em `vj26.account.game`. */
export interface SeatTrack {
  /** Id da conta dona deste registro: pendências nunca passam para outra conta. */
  readonly owner: string;
  /** `main`: a conta do navegador (cookie). `seat`: um lugar extra do hot-seat (token só em memória). */
  readonly via: "main" | "seat";
  /** Última semana já registrada para este lugar (0 = nenhuma). */
  readonly lastWeek: number;
  /** Falso se alguma semana não foi vista (conquistas que dependem de todas as viradas ficam de fora). */
  readonly contiguous: boolean;
  readonly burnout: boolean;
  readonly moneyNegative: boolean;
  /** Conquistas já pedidas nesta partida. */
  readonly claimed: readonly string[];
  readonly ended: boolean;
  /** Relatórios ainda sem resposta do servidor (só para a conta principal; a do lugar extra fica em memória). */
  readonly pending: readonly ReportBody[];
}

export const emptyTrack = (owner: string, via: SeatTrack["via"]): SeatTrack => ({
  owner,
  via,
  lastWeek: 0,
  contiguous: true,
  burnout: false,
  moneyNegative: false,
  claimed: [],
  ended: false,
  pending: [],
});

const mealsRequired = balance.weekEnd.mealsRequired;

/** Conquistas que podem acontecer durante a partida, lidas do estado do jogador agora. */
export function gameAchievements(player: PlayerState): string[] {
  const found: string[] = [];
  if (player.job && player.job.xp > 0) found.push("first_shift");
  if (player.job?.promoted) found.push("promoted");
  if (player.housing.tier === "nice") found.push("nice_home");
  if (player.transport.car) found.push("car_owner");
  if (player.transport.pass > 0) found.push("bus_pass");
  if (player.fridge >= balance.limits.fridge.max) found.push("full_fridge");
  return found;
}

const anyObjectiveDone = (row: PlayerResult) => (row.objectivesDone ?? Number(row.objectiveDone)) > 0;

const maxOf = new Map(scoreCategories.map((category) => [category.id, category]));

/** Pontos da categoria em relação ao teto que vale hoje (0 se a categoria não existe ainda). */
const shareOf = (row: PlayerResult, id: ScoreCategoryId): number => {
  const max = maxOf.get(id)?.max ?? 0;
  return max > 0 ? row.breakdown[id] / max : 0;
};

/**
 * Conquistas do fim da partida, lidas do resultado por categorias (`row`, a linha do jogador no ranking final) e do
 * estado final. `track` diz se todas as viradas foram vistas. Critérios em content/xp.json (`criteria`).
 */
export function endAchievements(player: PlayerState, row: PlayerResult, track: SeatTrack, weeks?: number): string[] {
  const found: string[] = [];
  const { highScore, balanced, longGameMinWeeks } = xp.criteria;
  if (anyObjectiveDone(row)) found.push("secret_goal");
  if (row.rank === 1) found.push("first_place");
  if (track.contiguous && !track.burnout && player.hospitalCount === 0) found.push("clean_run");
  if (track.contiguous && !track.moneyNegative) found.push("never_broke");
  if ((balanced.categories as ScoreCategoryId[]).every((id) => shareOf(row, id) >= balanced.minShare)) found.push("well_rounded");
  if (row.score >= highScore) found.push("high_score");
  if (scoreCategoriesFor(weeks).some((category) => category.active && !category.penalty && category.max > 0 && row.breakdown[category.id] >= category.max)) found.push("maxed_category");
  if (row.breakdown.stress === 0) found.push("calm_finish");
  if (weeks !== undefined && weeks >= longGameMinWeeks) found.push("long_game");
  return found;
}

/** Semana fechada do lugar `seat`: o que ele cumpriu (3 refeições, lazer, sem esgotamento, sem hospital). */
export function weekReport(summary: WeekSummary, seat: number): Extract<ReportBody, { kind: "week" }> | null {
  const row = summary.players.find((entry) => entry.player === seat);
  if (!row) return null;
  return {
    kind: "week",
    week: summary.week,
    meals: row.meals >= mealsRequired,
    leisure: row.leisure >= 1,
    noBurnout: !row.maintenance.burnout,
    noHospital: !row.maintenance.hospital,
    achievements: [],
  };
}

/**
 * Lê o estado do jogo e devolve o registro novo do lugar e os relatórios novos a enviar (em ordem: semana, conquistas
 * da partida, fim, conquista isolada). Idempotente: ver o mesmo estado de novo não gera nada.
 */
export function evaluateSeat(game: GameState, seat: number, track: SeatTrack): { track: SeatTrack; reports: ReportBody[] } {
  const player = game.players[seat];
  if (!player || player.kind !== "human") return { track, reports: [] };
  let next = track;
  const reports: ReportBody[] = [];

  const summary = game.lastSummary;
  if (summary && summary.week > next.lastWeek) {
    const report = weekReport(summary, seat);
    const row = summary.players.find((entry) => entry.player === seat);
    if (report && row) {
      reports.push(report);
      next = {
        ...next,
        lastWeek: summary.week,
        contiguous: next.contiguous && summary.week === next.lastWeek + 1,
        burnout: next.burnout || row.maintenance.burnout,
        moneyNegative: next.moneyNegative || row.end.money < 0,
      };
    }
  }

  const fresh = gameAchievements(player).filter((id) => !next.claimed.includes(id));
  if (fresh.length) {
    reports.push({ kind: "achievements", achievements: fresh });
    next = { ...next, claimed: [...next.claimed, ...fresh] };
  }

  if (game.phase === "ended" && game.result && !next.ended) {
    const row = game.result.ranking.find((entry) => entry.player === seat);
    if (row) {
      const atEnd = endAchievements(player, row, next, game.weeks).filter((id) => !next.claimed.includes(id));
      const score = Math.min(xp.limits.maxScore, Math.max(0, row.score));
      reports.push({ kind: "end", place: row.rank, objectiveDone: anyObjectiveDone(row), score, achievements: atEnd.filter((id) => id !== "long_game") });
      // Uma API que ainda desconhece Maratonista recusa o relatório inteiro que contém a conquista.
      if (atEnd.includes("long_game")) reports.push({ kind: "achievements", achievements: ["long_game"] });
      next = { ...next, ended: true, claimed: [...next.claimed, ...atEnd] };
    }
  }
  return { track: next, reports };
}
