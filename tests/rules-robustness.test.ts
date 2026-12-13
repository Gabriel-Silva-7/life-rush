import { describe, expect, it, vi } from "vitest";
import balance from "../content/balance.json";
import type { Action, GameState, Session } from "../rules";
import { eventHoursGain } from "../rules/events";
import { drawBelow } from "../rules/rng";

declare const process: { readonly env: Readonly<Record<string, string | undefined>> };

const extended = process.env.RULES_SWEEP === "1";
const rosters = [
  ["human", "bot", "bot", "bot"],
  ["bot", "bot", "human", "bot"],
  ["bot", "human", "bot", "human"],
  ["human", "bot", "human", "human"],
  ["human", "human", "human", "human"],
] as const;
const extendedGames = 768;
const durations = [
  { weeks: balance.weeks, sample: [0, 1, 2] },
  { weeks: 20, sample: [3] },
  { weeks: 30, sample: [4] },
];

const { attribute, ...otherLimits } = balance.limits;
const playerRanges = { ...otherLimits, health: attribute, education: attribute, happiness: attribute, stress: attribute };
const boundedFields = Object.keys(playerRanges) as (keyof typeof playerRanges)[];

function checkNumbers(value: unknown, seen: WeakSet<object>): void {
  if (typeof value === "number" && !Number.isFinite(value)) throw new Error(`Número não finito: ${value}`);
  if (value !== null && typeof value === "object" && !seen.has(value)) {
    seen.add(value);
    for (const child of Object.values(value)) checkNumbers(child, seen);
  }
}

function checkPlayers(game: GameState, maxHours: number): void {
  game.players.forEach((player, slot) => {
    for (const key of boundedFields) {
      const { min, max } = playerRanges[key];
      if (!(player[key] >= min && player[key] <= max)) throw new Error(`Jogador ${slot}, ${key}: ${player[key]} fora de [${min}, ${max}]`);
    }
    if (!Number.isInteger(player.hours) || player.hours < 0 || player.hours > maxHours) throw new Error(`Jogador ${slot}, horas: ${player.hours}`);
  });
}

function play(rules: typeof import("../rules"), weeks: number, index: number, reload: boolean): Session {
  const seed = index === 0 ? 0 : index === 1 ? 0xffff_ffff : Math.imul(index, 0x9e3779b9) >>> 0;
  let rng = seed ^ 0xb591385d;
  const draw = (n: number) => {
    const result = drawBelow(rng, n);
    rng = result.rngState;
    return result.value;
  };
  const roster = rosters[index % rosters.length];
  const seats = rules.seatsOfKinds(roster, [], seed);
  const solo = rules.isSolo({ seats });
  const start = rules.startSession(rules.setupSession(seats, seed));
  let session = start.session;
  if (start.refusal || !session.game) throw new Error(`Configuração recusada: ${start.refusal}`);

  const maxHours = Math.max(balance.hoursPerWeek, balance.hours.hospitalNext, balance.hours.burnoutNext) + eventHoursGain;
  let lastSavedWeek = 0;
  let closedWeeks = 0;
  const endedTurns = new Set<number>();
  const seen = new WeakSet<object>();
  const checkEvents = (events: typeof start.events) => {
    checkNumbers(events, seen);
    for (const event of events) {
      if (event.type.endsWith("Rejected")) throw new Error(JSON.stringify(event));
      if (event.type === "TurnEnded") {
        if (endedTurns.has(event.player)) throw new Error(`Jogador ${event.player} encerrou duas vezes na semana`);
        endedTurns.add(event.player);
      }
      if (event.type === "WeekEnded") {
        if (event.summary.week !== ++closedWeeks || endedTurns.size !== seats.length) throw new Error("Semana encerrada fora da sequência de turnos");
        endedTurns.clear();
      }
    }
  };
  checkEvents(start.events);
  for (let moves = 0; moves < weeks * 300; moves++) {
    const game = session.game!;
    let action: Action | undefined;
    try {
      checkNumbers(game, seen);
      checkPlayers(game, maxHours);

      if (game.week !== lastSavedWeek || game.phase === "ended") {
        const save = rules.encodeSave(session, closedWeeks);
        if (solo) {
          if (save === null) throw new Error("Partida solo sem save");
          const opened = rules.decodeSave(save);
          if (!opened.ok) throw new Error(`Save recusado: ${JSON.stringify(opened)}`);
          if (rules.encodeSave(opened.session, opened.seenWeek) !== save) throw new Error("O save alterou a partida");
          if (reload) session = opened.session;
        } else if (save !== null) {
          throw new Error("Partida compartilhada gerou save");
        }
        lastSavedWeek = game.week;
      }
      if (game.phase === "ended") {
        if (game.week !== weeks || closedWeeks !== weeks || !game.result) throw new Error("Fim de partida fora da duração esperada");
        return session;
      }

      if (session.phase === "passing" || session.phase === "summary") {
        if (rules.screenOf(session).kind !== (session.phase === "passing" ? "pass" : "summary")) throw new Error("Tela da passagem ou do resumo incorreta");
        const next = session.phase === "passing" ? rules.acceptHandoff(session) : rules.ackSummary(session);
        if (next.refusal || next.session === session) throw new Error("Passagem bloqueada");
        session = next.session;
        continue;
      }

      const player = game.players[game.turn];
      if (session.holder !== game.turn || player.kind !== "human") throw new Error("Aparelho com o jogador errado");
      const legal = rules.legalActions(game);
      if (legal.length === 0) throw new Error("Nenhuma ação possível");

      if (player.role.id === null && player.role.offer.length) {
        action = { type: "ChooseRole", roleId: player.role.offer[draw(player.role.offer.length)] };
      } else {
        const local = legal.filter((candidate) => candidate.type !== "Walk");
        const pool = draw(3) === 0 ? local : legal;
        action = pool[draw(pool.length)];
        if (action.type === "Bank") action = { ...action, amount: 1 + draw(action.amount) };
      }
      const next = rules.act(session, action);
      if (next.refusal || next.session === session) throw new Error("Jogada disponível não avançou");
      checkEvents(next.events);
      session = next.session;
    } catch (cause) {
      throw new Error(`${weeks} semanas, semente ${seed}, lugares ${roster.join("/")}, semana ${game.week}, vez ${game.turn}, fase ${session.phase}, passo ${moves}, ação ${JSON.stringify(action)}`, { cause });
    }
  }
  throw new Error(`Partida não terminou: ${weeks} semanas, semente ${seed}, lugares ${roster.join("/")}`);
}

describe("partidas aleatórias reproduzíveis", () => {
  it.each(durations)("$weeks semanas", async ({ weeks, sample }) => {
    vi.resetModules();
    vi.doMock("../content/balance.json", () => ({ default: { ...balance, weeks } }));
    try {
      const rules = await import("../rules");
      const indices = extended ? Array.from({ length: extendedGames }, (_, index) => index) : sample;
      for (const index of indices) {
        const final = play(rules, weeks, index, false);
        if (index === 0 || index === 2) expect(play(rules, weeks, index, true)).toEqual(final);
      }
    } finally {
      vi.doUnmock("../content/balance.json");
      vi.resetModules();
    }
  }, extended ? 1_800_000 : 30_000);
});
