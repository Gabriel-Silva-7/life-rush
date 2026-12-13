import { chapterOf, defaultWeeks, isDuration } from "./duration";
import balance from "../content/balance.json";
import catalog from "../content/catalog.json";
import map from "../content/map.json";
import saveData from "../content/save.json";
import { equipmentIds, sleepLevels } from "./catalog";
import { clampCash, places } from "./core";
import { eventById, eventHoursGain, eventsVersion, isOncePerGame, optionBlocker, recentEventLimit } from "./events";
import { jobById, jobsVersion } from "./jobs";
import { headlineById } from "./news";
import { objectiveIds } from "./objectives";
import { isPortraitId } from "./portraits";
import { isTurnOrder } from "./turnOrder";
import { petById, petMoodMax, petPointsMax } from "./pets";
import { roleById, roleOfferSize } from "./roles";
import { prankById } from "./sabotage";
import type { Session } from "./hotseat";
import type { GameState, MaintenanceReport, PlayerState } from "./types";

// Conteúdo e jogo salvo (TS puro): o que fazer quando o conteúdo mudou depois de gravar a partida. Dois passos, nesta
// ordem: (1) `adaptSession` troca os ids que saíram do conteúdo pelo equivalente definido em `content/save.json`
// (ou pela compensação definida lá); (2) `inspectSession` confere se a sessão é coerente com o conteúdo de hoje: ids
// existentes e números nos limites. Nenhuma fórmula de jogo é recalculada aqui.

/** As cinco versões de conteúdo que `newGame` grava em todo jogo. */
export type ContentVersion = GameState["contentVersion"];

export const currentContentVersion = (): ContentVersion => ({
  balance: balance.version,
  map: map.version,
  catalog: catalog.version,
  events: eventsVersion,
  jobs: jobsVersion,
});

const contentKeys = ["balance", "map", "catalog", "events", "jobs"] as const;

export function sameContentVersion(left: ContentVersion, right: ContentVersion): boolean {
  return contentKeys.every((key) => left[key] === right[key]);
}

export const isCurrentContent = (version: ContentVersion): boolean => sameContentVersion(version, currentContentVersion());

/** `true` se `version` é um objeto com as cinco partes numéricas (de qualquer conteúdo). */
export const isContentVersion = (version: unknown): version is ContentVersion =>
  typeof version === "object" && version !== null && contentKeys.every((key) => Number.isInteger((version as Record<string, unknown>)[key]));

/** O que um id removido vira: o id equivalente de hoje (`null` = some) e uma compensação em dinheiro, dada uma vez. */
export interface Replacement {
  readonly to: string | null;
  readonly compensation?: { readonly money?: number };
}
export interface ReplacedTables {
  readonly places: Readonly<Record<string, Replacement>>;
  readonly jobs: Readonly<Record<string, Replacement>>;
  readonly events: Readonly<Record<string, Replacement>>;
  readonly equipment: Readonly<Record<string, Replacement>>;
  /** Manchetes do jornal que saíram (só `to`; `null` = semana sem manchete). */
  readonly news?: Readonly<Record<string, Replacement>>;
}

export const replacedTables: ReplacedTables = saveData.replaced as ReplacedTables;

/** Por que uma sessão não é coerente com o conteúdo: o tipo do problema, onde está e, quando faz sentido, o id. */
export type SaveProblemKind = "format" | "place" | "job" | "event" | "objective" | "role" | "pet" | "prank" | "item" | "range" | "field" | "news";
export interface SaveProblem {
  readonly kind: SaveProblemKind;
  readonly field: string;
  readonly id?: string;
}

type Rec = Record<string, unknown>;
const rec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const isInt = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value);
const isNum = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isStr = (value: unknown): value is string => typeof value === "string";
const isBool = (value: unknown): value is boolean => typeof value === "boolean";
const within = (value: number, min: number, max: number) => value >= min && value <= max;

const limits = balance.limits;
const statKeys = ["money", "health", "education", "happiness", "stress"] as const;
const maintenanceFields = {
  restStress: isNum, mealsMissing: isNum, hungerHealth: isNum, hungerStress: isNum, leisureHappiness: isNum,
  stressHealth: isNum, stressHappiness: isNum, burnout: isBool, clothesWear: isNum, wearHealth: isNum, wearHappiness: isNum,
  cityStress: isNum, rentPaid: isNum, rentLate: isBool, rentFine: isNum, rentToDebt: isNum, evictionNotice: isBool,
  evicted: isBool, homelessNow: isBool, homelessHealth: isNum, interestFrozen: isBool, interest: isNum,
  passWeeksLeft: isNum, passExpired: isBool, sleepExpired: isBool, hospital: isBool, hospitalCost: isNum, nextHours: isNum,
} satisfies { [Key in keyof MaintenanceReport]: (value: unknown) => value is MaintenanceReport[Key] };
const tiers = Object.keys(balance.rent.byTier);
const restLevels = Object.entries(sleepLevels).filter(([, level]) => level.saving).map(([id]) => id);

/** Dinheiro total (mão mais banco, menos dívida): a faixa dos números de placar e resumo. */
const totalMoney = { min: -limits.debt.max, max: limits.cash.max + limits.bank.max };
/** A faixa de cada número de placar e resumo (a mesma que o motor aplica com clamp). */
const statRange = (key: (typeof statKeys)[number]) => (key === "money" ? totalMoney : limits.attribute);
const attributeKeys = ["health", "education", "happiness", "stress"] as const;

/**
 * Confere uma sessão já lida do JSON contra o formato e o conteúdo de hoje. Devolve todos os problemas (vazio = a
 * sessão abre). `format` é formato quebrado (tipo errado, campo faltando); os demais tipos dizem que o formato está
 * certo mas o conteúdo de hoje não o aceita (lugar, emprego, evento ou item que não existe, número fora do limite).
 * Supõe que `session.seats` e `session.game` já são um registro e uma lista de lugares válida (quem chama confere).
 */
export function inspectSession(session: Rec): SaveProblem[] {
  const out: SaveProblem[] = [];
  const bad = (kind: SaveProblemKind, field: string, id?: string) => {
    out.push(id === undefined ? { kind, field } : { kind, field, id });
  };
  const game = session.game as Rec;
  const seats = session.seats as readonly Rec[];
  const count = seats.length;
  const weeks = isDuration(game.weeks) ? game.weeks : defaultWeeks;

  const stats = (value: unknown, field: string) => {
    if (!rec(value) || !statKeys.every((key) => isNum(value[key]))) return bad("format", field);
    for (const key of statKeys) if (!within(value[key] as number, statRange(key).min, statRange(key).max)) bad("range", `${field}.${key}`);
  };

  if (!isInt(game.rngState) || !within(game.rngState, 0, 0xffff_ffff)) bad("format", "rngState");
  if (!isInt(game.week)) bad("format", "week");
  else if (!within(game.week, 1, weeks)) bad("range", "week");
  if (!isInt(game.turn) || !within(game.turn, 0, count - 1)) bad("format", "turn");
  if (!isTurnOrder(game.order, count) || (isInt(game.turn) && !game.order.includes(game.turn))) bad("format", "order");
  if (game.phase !== "playing" && game.phase !== "ended") bad("format", "phase");
  if (!isStr(game.weather)) bad("format", "weather");
  else if (!balance.weather.options.some((option) => option.id === game.weather)) bad("range", "weather", game.weather);
  newsField(game.news, "news", bad);

  const players = game.players;
  if (!Array.isArray(players) || players.length !== count) {
    bad("format", "players");
  } else {
    players.forEach((player: unknown, slot) => {
      const at = `players[${slot}]`;
      if (!rec(player)) return bad("format", at);
      const seat = seats[slot];
      if (player.name !== seat.name || player.kind !== seat.kind || player.profile !== seat.profile) bad("format", `${at}.seat`);
      if (!isPortraitId(player.portraitId)) bad("format", `${at}.portraitId`);
      for (const key of ["hours", "mealsThisWeek", "leisureThisWeek", "hospitalCount", "renegotiations", "interestFreeWeeks", "gigsThisWeek", "rentOnTime"] as const) if (!isInt(player[key])) bad("format", `${at}.${key}`);
      for (const key of ["clothes", "fridge"] as const) if (!isNum(player[key])) bad("format", `${at}.${key}`);
      for (const key of ["burnoutNext", "hospitalNext", "eliminated", "bankVisitPaid"] as const) if (!isBool(player[key])) bad("format", `${at}.${key}`);
      for (const key of attributeKeys) {
        if (!isNum(player[key])) bad("format", `${at}.${key}`);
        else if (!within(player[key], limits.attribute.min, limits.attribute.max)) bad("range", `${at}.${key}`);
      }
      for (const [key, range] of [["cash", limits.cash], ["bank", limits.bank], ["debt", limits.debt]] as const) {
        if (!isInt(player[key])) bad("format", `${at}.${key}`);
        else if (!within(player[key], range.min, range.max)) bad("range", `${at}.${key}`);
      }
      stats(player.weekStart, `${at}.weekStart`);
      if (isInt(player.hours) && !within(player.hours, 0, weekHoursMax + eventHoursGain)) bad("range", `${at}.hours`);
      if (isNum(player.clothes) && !within(player.clothes, limits.clothes.min, limits.clothes.max)) bad("range", `${at}.clothes`);
      if (isNum(player.fridge) && !within(player.fridge, limits.fridge.min, limits.fridge.max)) bad("range", `${at}.fridge`);
      for (const key of ["mealsThisWeek", "leisureThisWeek", "hospitalCount", "renegotiations", "interestFreeWeeks", "gigsThisWeek", "rentOnTime"] as const) if (isInt(player[key]) && player[key] < 0) bad("range", `${at}.${key}`);
      if (!rec(player.leisureUses) || !Object.values(player.leisureUses).every((count) => isInt(count) && count >= 0)) bad("format", `${at}.leisureUses`);

      if (!isStr(player.placeId)) bad("format", `${at}.placeId`);
      else if (!places.some((place) => place.id === player.placeId)) bad("place", `${at}.placeId`, player.placeId);

      const job = player.job;
      if (job !== null) {
        if (!rec(job) || !isStr(job.jobId) || !isInt(job.xp) || !isBool(job.promoted)) bad("format", `${at}.job`);
        else if (!jobById(job.jobId)) bad("job", `${at}.job`, job.jobId);
        else if (job.xp < 0) bad("range", `${at}.job.xp`);
      }

      const housing = player.housing;
      if (
        !rec(housing) || !isStr(housing.tier) || !isInt(housing.rentDueIn) || !isBool(housing.rentPaid) || !isBool(housing.rentNotice) ||
        !(housing.rentLast === null || housing.rentLast === "paid" || housing.rentLast === "late") ||
        !isInt(housing.rentArrears) || !isInt(housing.evictionNotice) || !isBool(housing.evicted) || !isBool(housing.homeless) || !isBool(housing.evictionCard)
      ) bad("format", `${at}.housing`);
      else {
        if (!tiers.includes(housing.tier)) bad("item", `${at}.housing`, housing.tier);
        if (!within(housing.rentDueIn, 0, balance.rent.everyWeeks)) bad("range", `${at}.housing.rentDueIn`);
        if (!within(housing.rentArrears, 0, limits.debt.max)) bad("range", `${at}.housing.rentArrears`);
        if (!within(housing.evictionNotice, 0, balance.rent.eviction.graceWeeks)) bad("range", `${at}.housing.evictionNotice`);
      }

      const equipment = player.equipment;
      if (!rec(equipment) || !Object.values(equipment).every(isBool)) bad("format", `${at}.equipment`);
      else {
        for (const key of Object.keys(equipment)) if (!equipmentIds.includes(key as never)) bad("item", `${at}.equipment`, key);
        for (const key of equipmentIds) if (!(key in equipment)) bad("field", `${at}.equipment.${key}`);
      }

      const transport = player.transport;
      if (!rec(transport) || !isBool(transport.car) || !isBool(transport.ticket) || !isInt(transport.pass)) bad("format", `${at}.transport`);
      else if (!within(transport.pass, 0, balance.transport.passWeeks)) bad("range", `${at}.transport.pass`);

      const rest = player.restBonus;
      if (rest !== null) {
        if (!rec(rest) || !isStr(rest.level) || !isInt(rest.charges)) bad("format", `${at}.restBonus`);
        else if (!restLevels.includes(rest.level)) bad("item", `${at}.restBonus`, rest.level);
        else if (rest.charges < 0) bad("range", `${at}.restBonus.charges`);
      }

      const log = player.tripLog;
      const logOk = (value: unknown) => rec(value) && isInt(value.trips) && isInt(value.bus) && isInt(value.hours) && value.trips >= 0 && value.bus >= 0 && value.hours >= 0 && (value.rain === undefined || (isInt(value.rain) && value.rain >= 0));
      if (!rec(log) || !logOk(log.now) || !logOk(log.prev)) bad("format", `${at}.tripLog`);

      const objective = player.objective;
      if (!rec(objective) || !isStr(objective.id) || !isBool(objective.revealed) || !isBool(objective.done)) bad("format", `${at}.objective`);
      else {
        if (!objectiveIds.includes(objective.id as never)) bad("objective", `${at}.objective`, objective.id);
        const chapter = objective.chapter;
        if (weeks > defaultWeeks && isInt(game.week)) {
          const maxCompleted = chapterOf(game.week) - 1;
          if (!rec(chapter) || !isInt(chapter.startMoney) || !isInt(chapter.completed)) bad("format", `${at}.objective.chapter`);
          else if (!within(chapter.startMoney, -limits.debt.max, limits.cash.max + limits.bank.max)
            || !within(chapter.completed, 0, maxCompleted)) bad("range", `${at}.objective.chapter`);
          if (game.phase === "playing" && objective.done) bad("format", `${at}.objective.done`);
        } else if (chapter !== undefined) bad("format", `${at}.objective.chapter`);
      }

      if (player.pendingEvent !== null) {
        if (!isStr(player.pendingEvent)) bad("format", `${at}.pendingEvent`);
        else {
          const event = eventById(player.pendingEvent);
          if (!event) bad("event", `${at}.pendingEvent`, player.pendingEvent);
          else if (game.phase === "playing" && isInt(player.cash) && isInt(player.hours)) {
            const actor = { cash: player.cash, hours: player.hours };
            if (!event.options.some((option) => optionBlocker(actor, option) === null)) bad("range", `${at}.pendingEvent`, event.id);
          }
        }
      }
      const recent = player.recentEvents;
      if (!Array.isArray(recent) || !recent.every(isStr)) bad("format", `${at}.recentEvents`);
      else {
        for (const id of recent) if (!eventById(id)) bad("event", `${at}.recentEvents`, id);
        if (recent.filter((id) => !isOncePerGame(id)).length > recentEventLimit || new Set(recent).size !== recent.length) bad("range", `${at}.recentEvents`);
      }

      const repeat = player.repeat;
      if (repeat !== null && (!rec(repeat) || !isStr(repeat.key) || !isInt(repeat.count) || repeat.count < 0)) bad("format", `${at}.repeat`);

      const role = player.role;
      const progress = rec(role) ? role.progress : undefined;
      const counts = ["studies", "calmWeeks", "social"] as const;
      if (
        !rec(role) || !(role.id === null || isStr(role.id)) || !Array.isArray(role.offer) || !role.offer.every(isStr) ||
        !rec(progress) || !counts.every((key) => isInt(progress[key])) || !rec(progress.shifts) || !Object.values(progress.shifts).every(isInt)
      ) {
        bad("format", `${at}.role`);
      } else {
        const offer = role.offer as string[];
        for (const id of offer) if (!roleById(id)) bad("role", `${at}.role.offer`, id);
        if (role.id !== null && !roleById(role.id as string)) bad("role", `${at}.role`, role.id as string);
        // Sem oferta, a partida começou sem papéis; com oferta, ela tem o tamanho de sempre, sem repetição, e o papel
        // escolhido é um dos oferecidos.
        if (offer.length !== 0 && (offer.length !== roleOfferSize || new Set(offer).size !== offer.length)) bad("range", `${at}.role.offer`);
        if (role.id !== null && !offer.includes(role.id as string)) bad("range", `${at}.role`);
        for (const key of counts) if ((progress[key] as number) < 0) bad("range", `${at}.role.progress.${key}`);
        for (const [jobId, count] of Object.entries(progress.shifts as Rec)) {
          if (!jobById(jobId)) bad("job", `${at}.role.progress.shifts`, jobId);
          if ((count as number) < 0) bad("range", `${at}.role.progress.shifts`);
        }
      }

      const pet = player.pet;
      if (
        !rec(pet) || !(pet.id === null || isStr(pet.id)) || !isInt(pet.mood) || !isInt(pet.boughtWeek) || !isBool(pet.cared) || !isBool(pet.footWalked) ||
        !isInt(pet.points) || !Array.isArray(pet.gone) || !pet.gone.every(isStr)
      ) {
        bad("format", `${at}.pet`);
      } else {
        if (pet.id !== null && !petById(pet.id as string)) bad("pet", `${at}.pet`, pet.id as string);
        for (const id of pet.gone as string[]) if (!petById(id)) bad("pet", `${at}.pet.gone`, id);
        if (!within(pet.mood, 0, petMoodMax) || (pet.id !== null && pet.mood < 1)) bad("range", `${at}.pet.mood`);
        if (!within(pet.points, 0, petPointsMax)) bad("range", `${at}.pet.points`);
        if (!within(pet.boughtWeek, 0, weeks) || (pet.id !== null && pet.boughtWeek < 1)) bad("range", `${at}.pet.boughtWeek`);
      }

      const prank = player.prank;
      const lossOk = (value: unknown) => rec(value) && isInt(value.money) && isInt(value.hours) && isInt(value.stress) && value.money >= 0 && value.hours >= 0 && value.stress >= 0;
      const hitOk = (value: unknown) =>
        rec(value) && isInt(value.week) && isInt(value.from) && isInt(value.to) && isStr(value.effect) && (value.placeId === null || isStr(value.placeId)) &&
        isInt(value.price) && isBool(value.blocked) && isBool(value.leader);
      const countsOk = (value: unknown) => rec(value) && Object.values(value).every((count) => isInt(count) && count >= 0);
      const active = rec(prank) ? prank.active : undefined;
      const activeOk = active === null || (rec(active) && isStr(active.effect) && isInt(active.from) && (active.placeId === null || isStr(active.placeId)) && isInt(active.tripsLeft) && isInt(active.hoursLeft));
      if (
        !rec(prank) || !Array.isArray(prank.sent) || !prank.sent.every(hitOk) || !Array.isArray(prank.received) || !prank.received.every(hitOk) || !activeOk ||
        !isBool(prank.fineDue) || !isBool(prank.insured) || !Array.isArray(prank.notices) || !prank.notices.every((n) => rec(n) && hitOk(n.hit) && lossOk(n.lost)) ||
        !lossOk(prank.lost) || !isInt(prank.spent) || prank.spent < 0 || !rec(prank.visits) || !countsOk(prank.visits.now) || !countsOk(prank.visits.prev)
      ) {
        bad("format", `${at}.prank`);
      } else {
        const hits = [...(prank.sent as Rec[]), ...(prank.received as Rec[]), ...(prank.notices as Rec[]).map((n) => n.hit as Rec)];
        const seats = (players as unknown[]).length;
        for (const hit of hits) {
          if (!prankById(hit.effect as string)) bad("prank", `${at}.prank`, hit.effect as string);
          if (hit.placeId !== null && !places.some((place) => place.id === hit.placeId)) bad("place", `${at}.prank`, hit.placeId as string);
          if (!within(hit.from as number, 0, seats - 1) || !within(hit.to as number, 0, seats - 1) || !within(hit.week as number, 1, weeks)) bad("range", `${at}.prank`);
        }
        if (rec(active)) {
          if (!prankById(active.effect as string)) bad("prank", `${at}.prank.active`, active.effect as string);
          if (active.placeId !== null && !places.some((place) => place.id === active.placeId)) bad("place", `${at}.prank.active`, active.placeId as string);
          if ((active.tripsLeft as number) < 0 || (active.hoursLeft as number) < 0) bad("range", `${at}.prank.active`);
        }
      }
    });
  }

  const summary = game.lastSummary;
  if (summary !== null) {
    if (!rec(summary) || !isInt(summary.week) || !isStr(summary.weather) || !Array.isArray(summary.players) || summary.players.length !== count) {
      bad("format", "lastSummary");
    } else {
      if (!within(summary.week, 1, weeks)) bad("range", "lastSummary.week");
      if (!balance.weather.options.some((option) => option.id === summary.weather)) bad("range", "lastSummary.weather", summary.weather);
      newsField(summary.news, "lastSummary.news", bad);
      summary.players.forEach((row: unknown, slot) => {
        const at = `lastSummary.players[${slot}]`;
        if (!rec(row) || row.player !== slot || !isStr(row.name) || !rec(row.maintenance)) return bad("format", at);
        stats(row.start, `${at}.start`);
        stats(row.end, `${at}.end`);
        for (const key of ["meals", "leisure"] as const) {
          if (!isInt(row[key])) bad("format", `${at}.${key}`);
          else if (row[key] < 0) bad("range", `${at}.${key}`);
        }
        for (const [key, valid] of Object.entries(maintenanceFields)) {
          const value = (row.maintenance as Rec)[key];
          if (value === undefined) bad("field", `${at}.maintenance.${key}`);
          else if (!valid(value)) bad("format", `${at}.maintenance.${key}`);
        }
        const { pet } = row;
        if (pet !== undefined) {
          if (!rec(pet) || !isStr(pet.id) || !isInt(pet.moodBefore) || !isInt(pet.mood) || !isBool(pet.cared) ||
            !isInt(pet.points) || !isBool(pet.left) || !isNum(pet.leaveStress) || !rec(pet.perk) || !Object.values(pet.perk).every(isNum)) {
            bad("format", `${at}.pet`);
          } else if (!petById(pet.id)) {
            bad("pet", `${at}.pet`, pet.id);
          }
        }
      });
    }
  }

  const result = game.result;
  if (game.phase === "ended") {
    if (game.week !== weeks) bad("range", "week");
    if (!rec(result) || !isInt(result.winner) || !Array.isArray(result.ranking) || result.ranking.length !== count) {
      bad("format", "result");
    } else {
      if (!within(result.winner, 0, count - 1)) bad("format", "result.winner");
      const seen = new Set<unknown>();
      result.ranking.forEach((row: unknown, index) => {
        const at = `result.ranking[${index}]`;
        if (!rec(row) || !isInt(row.player) || !within(row.player, 0, count - 1) || seen.has(row.player) || !isStr(row.name) || !isNum(row.score) || !isInt(row.rank) || !within(row.rank, 1, count) || !isBool(row.objectiveDone) || !rec(row.breakdown)) {
          return bad("format", at);
        }
        seen.add(row.player);
        // Do detalhamento só se confere que são números: ao abrir o save, o resultado é recalculado dos jogadores.
        if (!Object.values(row.breakdown).every(isNum)) bad("format", `${at}.breakdown`);
      });
    }
  } else if (result !== null) {
    bad("format", "result");
  }
  return out;
}

/** Manchete gravada: `null` ou o id de uma manchete do conteúdo de hoje. */
function newsField(value: unknown, field: string, bad: (kind: SaveProblemKind, field: string, id?: string) => void): void {
  if (value === undefined) return bad("field", field);
  if (value === null) return;
  if (!isStr(value)) return bad("format", field);
  if (!headlineById(value)) bad("news", field, value);
}

/**
 * Manchetes que saíram do jornal (tabela `news` de `content/save.json`): a manchete ativa e a do último resumo viram o
 * equivalente de hoje (`null` = semana sem manchete). A versão do conteúdo não acompanha o jornal, então isto vale em
 * toda carga, com ou sem mudança de conteúdo. Só troca id que hoje não existe e que a tabela conhece; não altera a original.
 */
export function retireNews(session: Session, tables: ReplacedTables = replacedTables): Session {
  const game = session.game as unknown as Rec | null;
  if (!rec(game)) return session;
  const swap = (id: unknown): unknown => {
    if (!isStr(id) || headlineById(id)) return id;
    const replacement = tables.news?.[id];
    if (!replacement) return id;
    return replacement.to !== null && headlineById(replacement.to) ? replacement.to : null;
  };
  const news = swap(game.news);
  const summary = game.lastSummary;
  const summaryNews = rec(summary) ? swap(summary.news) : undefined;
  if (news === game.news && (!rec(summary) || summaryNews === summary.news)) return session;
  const lastSummary = rec(summary) ? { ...summary, news: summaryNews } : summary;
  return { ...session, game: { ...game, news, lastSummary } as unknown as GameState };
}

/** Manchete que o conteúdo de hoje não tem mais: a semana segue sem ela (o efeito só valia naquela semana). */
const knownNews = (id: string | null): string | null => (id !== null && headlineById(id) ? id : null);

/** O máximo de horas que uma semana pode ter hoje (a normal, a do esgotamento ou a do hospital, a maior). */
const weekHoursMax = Math.max(balance.hoursPerWeek, balance.hours.burnoutNext, balance.hours.hospitalNext);

/** As horas da semana deste jogador pelo conteúdo de hoje (hospital, esgotamento ou a semana normal). */
const weekHoursOf = (player: Pick<PlayerState, "hospitalNext" | "burnoutNext">): number =>
  player.hospitalNext ? balance.hours.hospitalNext : player.burnoutNext ? balance.hours.burnoutNext : balance.hoursPerWeek;

const compensate = (player: PlayerState, replacement: Replacement | undefined): PlayerState =>
  replacement?.compensation?.money ? { ...player, cash: clampCash(player.cash + replacement.compensation.money) } : player;

/**
 * Troca, na sessão, os ids que saíram do conteúdo pelo equivalente (e dá a compensação) definidos em `tables`. Só mexe
 * em id que o conteúdo de hoje não conhece e que a tabela conhece; o resto fica como está (e `inspectSession` decide
 * se ainda assim abre). Bens que o conteúdo de hoje tem e o save não tem entram como não comprados. A sessão volta
 * carimbada com o conteúdo de hoje. Supõe o formato já conferido (sem problema `format`). Não altera a original.
 */
export function adaptSession(session: Session, tables: ReplacedTables = replacedTables): Session {
  const game = session.game as GameState;
  const players = game.players.map((original): PlayerState => {
    let player = original;

    // A semana encurtou desde a gravação (por exemplo de 60 h para 30 h): a semana em andamento fica com no máximo as
    // horas que ela tem hoje.
    if (Number.isInteger(player.hours) && player.hours > weekHoursOf(player)) player = { ...player, hours: weekHoursOf(player) };

    if (!places.some((place) => place.id === player.placeId)) {
      const replacement = tables.places[player.placeId];
      if (replacement?.to && places.some((place) => place.id === replacement.to)) player = compensate({ ...player, placeId: replacement.to }, replacement);
    }

    if (player.job && !jobById(player.job.jobId)) {
      const replacement = tables.jobs[player.job.jobId];
      if (replacement && (replacement.to === null || jobById(replacement.to))) player = compensate({ ...player, job: replacement.to && jobById(replacement.to) ? { ...player.job, jobId: replacement.to } : null }, replacement);
    }

    if (player.pendingEvent !== null && !eventById(player.pendingEvent)) {
      const replacement = tables.events[player.pendingEvent];
      if (replacement && (replacement.to === null || eventById(replacement.to))) player = compensate({ ...player, pendingEvent: replacement.to && eventById(replacement.to) ? replacement.to : null }, replacement);
    }

    // Mantém ids sem equivalência para que a validação explique por que a partida não abre.
    const history: string[] = [];
    for (const id of player.recentEvents) {
      const replacement = tables.events[id];
      const mapped = eventById(id) || !replacement ? id : replacement.to;
      if (mapped !== null) history.push(mapped);
    }
    if (history.length !== player.recentEvents.length || history.some((id, index) => id !== player.recentEvents[index])) {
      player = { ...player, recentEvents: [...new Set(history)] };
    }

    // Bens: o que saiu vira o bem equivalente (se tinha) e a compensação (se tinha); o que entrou nasce não comprado.
    const owned = player.equipment as unknown as Record<string, boolean>;
    const equipment: Record<string, boolean> = Object.create(null);
    for (const id of equipmentIds) equipment[id] = owned[id] ?? false;
    for (const [id, had] of Object.entries(owned)) {
      if ((equipmentIds as readonly string[]).includes(id)) continue;
      const replacement = tables.equipment[id];
      if (!replacement || (replacement.to !== null && !(equipmentIds as readonly string[]).includes(replacement.to))) {
        equipment[id] = had;
        continue;
      }
      if (!had) continue;
      if (replacement.to !== null) equipment[replacement.to] = true;
      player = compensate(player, replacement);
    }
    const sameKeys = Object.keys(owned).length === Object.keys(equipment).length && equipmentIds.every((id) => owned[id] === equipment[id]);
    if (!sameKeys) player = { ...player, equipment: equipment as unknown as PlayerState["equipment"] };
    return player;
  });
  const lastSummary = game.lastSummary ? { ...game.lastSummary, news: knownNews(game.lastSummary.news) } : game.lastSummary;
  return { ...session, game: { ...game, contentVersion: currentContentVersion(), news: knownNews(game.news), players, lastSummary } };
}
