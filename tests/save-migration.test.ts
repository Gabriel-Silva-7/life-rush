import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import { currentContentVersion, decodeSave, encodeSave, migrateSave, SAVE_VERSION, scoreOf, v2ToV3, v3ToV4, v4ToV5, v5ToV6, v6ToV7, v7ToV8, v8ToV9, v9ToV10, v10ToV11 } from "../rules";
import type { RawSave } from "../rules";
import current from "./fixtures/saves/v1-meio-da-semana.json";
import older from "./fixtures/saves/v1-conteudo-anterior.json";
import impossible from "./fixtures/saves/v1-impossivel.json";
import corrupt from "./fixtures/saves/v1-corrompido.json?raw";
import v2 from "./fixtures/saves/v2-meio-da-semana.json";
import v2Debt from "./fixtures/saves/v2-com-divida.json";

type Rec = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Os jogadores de um save já lido (sem tipo: o fixture vem do JSON). */
const playersOf = (raw: unknown): Rec[] => (raw as Rec).session.game.players;

describe("migração de partidas salvas", () => {
  it("migra v1 sem modificar o original e dá valor padrão ao nome", () => {
    const original = JSON.stringify(current);
    const migrated = migrateSave(current);
    expect(migrated).toMatchObject({
      ok: true, from: 1, raw: { saveVersion: SAVE_VERSION, name: null, contentVersion: current.session.game.contentVersion },
    });
    if (migrated.ok) expect(migrated.raw).not.toHaveProperty("schemaVersion");
    expect(JSON.stringify(current)).toBe(original);
    const opened = decodeSave(original);
    expect(opened).toMatchObject({ ok: true, name: null, seenWeek: current.seenWeek, from: 1 });
    // o dinheiro antigo da v1 passou pelas duas migrações: vira mão, sem banco e sem dívida
    if (opened.ok) expect(opened.session.game!.players.map((p) => [p.cash, p.bank, p.debt])).toEqual(current.session.game.players.map((p) => [p.money, 0, 0]));
  });

  it("abre conteúdo anterior compatível preservando a sessão", () => {
    expect(older.session.game.contentVersion).not.toEqual(currentContentVersion());
    const result = decodeSave(JSON.stringify(older));
    const migrated = migrateSave(older);
    if (!migrated.ok) throw new Error(migrated.refusal);
    const session = (migrated.raw as Rec).session;
    expect(result).toMatchObject({
      ok: true, contentChanged: true, seenWeek: older.seenWeek,
      // A semana encurtou desde a gravação: as horas da semana em andamento ficam no máximo na semana de hoje.
      session: { ...session, game: { ...session.game, contentVersion: currentContentVersion(), players: (session.game as Rec & { players: Rec[] }).players.map((p) => ({ ...p, hours: Math.min(p.hours as number, balance.hoursPerWeek) })) } },
    });
  });

  it("revalida conteúdo anterior mesmo quando o formato já é o atual", () => {
    const migrated = migrateSave(older);
    if (!migrated.ok) throw new Error(migrated.refusal);
    const reordered = Object.fromEntries(Object.entries(older.session.game.contentVersion).reverse());
    const raw = JSON.stringify({ ...migrated.raw, contentVersion: reordered });
    expect(decodeSave(raw)).toMatchObject({ ok: true, from: SAVE_VERSION, contentChanged: true });
  });

  it("identifica o lugar removido e recusa um JSON truncado", () => {
    expect(decodeSave(JSON.stringify(impossible))).toMatchObject({
      ok: false, refusal: "incompatible", problems: expect.arrayContaining([expect.objectContaining({ kind: "place", id: "biblioteca" })]),
    });
    expect(decodeSave(corrupt)).toMatchObject({ ok: false, refusal: "corrupt" });
  });

  it("substitui o lugar por dado de migração e aplica a compensação uma vez", () => {
    const result = decodeSave(JSON.stringify(impossible), {
      places: { biblioteca: { to: "universidade", compensation: { money: 10 } } },
      jobs: { vendedor: { to: null } }, events: {}, equipment: {},
    });
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.session.game!.players[0]).toMatchObject({
      placeId: "universidade", job: null, cash: impossible.session.game.players[0].money + 10,
    });
    expect(decodeSave(encodeSave(result.session, result.seenWeek)!)).toMatchObject({
      ok: true, contentChanged: false, session: result.session,
    });
  });
});

describe("migração v2 → v3: dinheiro em mão, banco e dívida", () => {
  it("o save antigo abre: o dinheiro vira mão, o banco começa zerado e não há dívida", () => {
    expect(v2.saveVersion).toBe(2);
    const result = decodeSave(JSON.stringify(v2));
    expect(result).toMatchObject({ ok: true, from: 2, seenWeek: v2.seenWeek, name: null });
    if (!result.ok) return;
    const players = result.session.game!.players;
    expect(players.map((p) => [p.name, p.cash, p.bank, p.debt])).toEqual(v2.session.game.players.map((p) => [p.name, p.money, 0, 0]));
    for (const player of players) {
      expect(player).not.toHaveProperty("money");
      expect(typeof player.debt).toBe("number");
    }
    // o que o save já tinha continua igual: placar do começo da semana, lugar, objetivo e semente; as horas ficam no
    // máximo na semana de hoje
    expect(players[0]).toMatchObject({ placeId: v2.session.game.players[0].placeId, hours: Math.min(v2.session.game.players[0].hours, balance.hoursPerWeek), weekStart: v2.session.game.players[0].weekStart });
    expect(result.session.game).toMatchObject({ rngState: v2.session.game.rngState, week: v2.session.game.week, turn: v2.session.game.turn });
  });

  it("dinheiro negativo vira mão zero e dívida do mesmo valor", () => {
    expect(v2Debt.session.game.players[0]).toMatchObject({ money: -80, debt: true });
    const result = decodeSave(JSON.stringify(v2Debt));
    expect(result).toMatchObject({ ok: true, from: 2 });
    if (!result.ok) return;
    expect(result.session.game!.players[0]).toMatchObject({ cash: 0, bank: 0, debt: 80 });
    // os outros jogadores não mudam de valor
    expect(result.session.game!.players[1]).toMatchObject({ cash: v2Debt.session.game.players[1].money, bank: 0, debt: 0 });
  });

  it("o resumo da semana ganha juros zerados e o save migrado grava e abre de novo igual", () => {
    const migrated = v2ToV3(v2 as RawSave);
    expect(migrated).not.toBeNull();
    const rows = (migrated as Rec).session.game.lastSummary.players as Rec[];
    expect(rows.every((row) => row.maintenance.interest === 0)).toBe(true);
    const first = decodeSave(JSON.stringify(v2));
    if (!first.ok) throw new Error(first.refusal);
    const again = decodeSave(encodeSave(first.session, first.seenWeek, first.name)!);
    expect(again).toMatchObject({ ok: true, from: SAVE_VERSION, contentChanged: false, session: first.session });
  });

  it("não altera o original e cada jogador sai só com mão, banco e dívida numéricos", () => {
    const original = JSON.stringify(v2Debt);
    const migrated = migrateSave(v2Debt);
    expect(JSON.stringify(v2Debt)).toBe(original);
    expect(migrated).toMatchObject({ ok: true, from: 2, raw: { saveVersion: SAVE_VERSION } });
    if (!migrated.ok) return;
    for (const player of playersOf(migrated.raw)) {
      expect(Object.keys(player)).toEqual(expect.arrayContaining(["cash", "bank", "debt"]));
      expect(player).not.toHaveProperty("money");
      expect([player.cash, player.bank, player.debt].every((value) => Number.isInteger(value) && value >= 0)).toBe(true);
    }
  });

  it("um save sem dinheiro legível não migra", () => {
    const broken = JSON.parse(JSON.stringify(v2));
    delete broken.session.game.players[1].money;
    expect(decodeSave(JSON.stringify(broken))).toMatchObject({ ok: false, refusal: "corrupt" });
    broken.session.game.players = "nenhum";
    expect(decodeSave(JSON.stringify(broken))).toMatchObject({ ok: false, refusal: "corrupt" });
  });

  it("uma versão mais nova que a desta build segue recusada", () => {
    expect(decodeSave(JSON.stringify({ ...v2, saveVersion: SAVE_VERSION + 1 }))).toMatchObject({ ok: false, refusal: "newer_version" });
  });
});

describe("migração v3 → v4: custo do banco por visita", () => {
  const v3 = (): RawSave => {
    const migrated = migrateSave(v2Debt, { 1: (raw) => raw, 2: v2ToV3 }, 3);
    if (!migrated.ok) throw new Error(migrated.refusal);
    return migrated.raw;
  };

  it("cada jogador ganha a marca de visita paga em falso, sem mexer no resto nem no original", () => {
    const raw = v3();
    const original = JSON.stringify(raw);
    const next = v3ToV4(raw)!;
    expect(JSON.stringify(raw)).toBe(original);
    expect(next.saveVersion).toBe(4);
    const before = playersOf(raw);
    playersOf(next).forEach((player, i) => {
      expect(player.bankVisitPaid).toBe(false);
      const { bankVisitPaid, ...rest } = player;
      void bankVisitPaid;
      expect(rest).toEqual(before[i]);
    });
  });

  it("um save v3 abre na versão atual com a marca falsa e o banco volta a cobrar a visita", () => {
    const raw = v3();
    expect(raw.saveVersion).toBe(3);
    const opened = decodeSave(JSON.stringify(raw));
    expect(opened).toMatchObject({ ok: true, from: 3 });
    if (opened.ok) expect(opened.session.game!.players.every((p) => p.bankVisitPaid === false)).toBe(true);
  });

  it("recusa payload sem jogadores legíveis", () => {
    expect(v3ToV4({ saveVersion: 3, session: { game: { players: [1] } } })).toBeNull();
    expect(v3ToV4({ saveVersion: 3, session: {} })).toBeNull();
  });

  it("um save v4 sem a marca não abre (formato)", () => {
    const raw = v3ToV4(v3())!;
    delete playersOf(raw)[0].bankVisitPaid;
    expect(decodeSave(JSON.stringify(raw))).toMatchObject({ ok: false, refusal: "incompatible" });
  });
});

describe("migração v4 → v5: aluguel com vencimento, multa e carta", () => {
  const v4 = (): RawSave => {
    const migrated = migrateSave(v2Debt, { 1: (raw) => raw, 2: v2ToV3, 3: v3ToV4 }, 4);
    if (!migrated.ok) throw new Error(migrated.refusal);
    return migrated.raw;
  };
  /** Um v4 com a semana salva na do vencimento (`rentDueIn` 1) para o primeiro jogador. */
  const dueV4 = (): RawSave => {
    const raw = v4();
    const players = playersOf(raw);
    players[0] = { ...players[0], housing: { ...players[0].housing, rentDueIn: 1 } };
    return raw;
  };

  it("a moradia ganha nada pago, sem vencimento registrado e a carta só na semana do vencimento, sem mexer no original", () => {
    const raw = dueV4();
    const original = JSON.stringify(raw);
    const next = v4ToV5(raw)!;
    expect(JSON.stringify(raw)).toBe(original);
    expect(next.saveVersion).toBe(5);
    const before = playersOf(raw);
    playersOf(next).forEach((player, i) => {
      expect(player.housing).toEqual({ ...before[i].housing, rentPaid: false, rentLast: null, rentNotice: before[i].housing.rentDueIn === 1 });
      const { housing, ...rest } = player;
      void housing;
      const { housing: old, ...prev } = before[i];
      void old;
      expect(rest).toEqual(prev);
    });
    expect(playersOf(next)[0].housing.rentNotice).toBe(true);
    expect(playersOf(next).slice(1).some((p) => p.housing.rentNotice)).toBe(false);
  });

  it("o resumo salvo ganha o aluguel sem atraso e sem multa", () => {
    const raw = v4();
    const game = (raw as Rec).session.game;
    game.lastSummary = { week: 1, players: [{ player: 0, maintenance: { rentPaid: 0, interest: 0 } }] };
    const next = v4ToV5(raw)!;
    expect((next as Rec).session.game.lastSummary.players[0].maintenance).toEqual({ rentPaid: 0, interest: 0, rentLate: false, rentFine: 0, rentToDebt: 0 });
  });

  it("um save v4 abre na versão atual e a virada do vencimento cobra pelo valor novo", () => {
    const opened = decodeSave(JSON.stringify(dueV4()));
    expect(opened).toMatchObject({ ok: true, from: 4 });
    if (!opened.ok) return;
    const housing = opened.session.game!.players[0].housing;
    expect(housing).toMatchObject({ rentDueIn: 1, rentPaid: false, rentLast: null, rentNotice: true });
  });

  it("recusa payload sem moradia legível", () => {
    expect(v4ToV5({ saveVersion: 4, session: { game: { players: [{ cash: 1 }] } } })).toBeNull();
    expect(v4ToV5({ saveVersion: 4, session: {} })).toBeNull();
  });

  it("um save v5 sem os campos do aluguel não abre (formato)", () => {
    const raw = v4ToV5(v4())!;
    delete playersOf(raw)[0].housing.rentPaid;
    expect(decodeSave(JSON.stringify(raw))).toMatchObject({ ok: false, refusal: "incompatible" });
  });
});

describe("migração v5 → v6: despejo e rede de segurança", () => {
  const v5 = (): RawSave => {
    const migrated = migrateSave(v2Debt, { 1: (raw) => raw, 2: v2ToV3, 3: v3ToV4, 4: v4ToV5 }, 5);
    if (!migrated.ok) throw new Error(migrated.refusal);
    return migrated.raw;
  };

  it("a moradia ganha o despejo zerado e cada jogador os contadores da rede, sem mexer no resto nem no original", () => {
    const raw = v5();
    playersOf(raw)[0].housing.rentLast = "late";
    const original = JSON.stringify(raw);
    const next = v5ToV6(raw)!;
    expect(JSON.stringify(raw)).toBe(original);
    expect(next.saveVersion).toBe(6);
    const before = playersOf(raw);
    playersOf(next).forEach((player, i) => {
      expect(player.housing).toEqual({ ...before[i].housing, rentArrears: 0, evictionNotice: 0, evicted: false, homeless: false, evictionCard: false });
      const { housing, renegotiations, interestFreeWeeks, gigsThisWeek, ...rest } = player;
      void housing;
      expect([renegotiations, interestFreeWeeks, gigsThisWeek]).toEqual([0, 0, 0]);
      const { housing: old, ...prev } = before[i];
      void old;
      expect(rest).toEqual(prev);
    });
  });

  it("o resumo salvo ganha os campos do despejo zerados", () => {
    const raw = v5();
    (raw as Rec).session.game.lastSummary = { week: 1, players: [{ player: 0, maintenance: { rentPaid: 0, interest: 2 } }] };
    expect((v5ToV6(raw) as Rec).session.game.lastSummary.players[0].maintenance).toEqual({
      rentPaid: 0, interest: 2, evictionNotice: false, evicted: false, homelessNow: false, homelessHealth: 0, interestFrozen: false,
    });
  });

  it("um save v5 abre na versão atual: um atraso antigo fica só como dívida, sem aviso de despejo", () => {
    const raw = v5();
    playersOf(raw)[0].housing.rentLast = "late";
    const opened = decodeSave(JSON.stringify(raw));
    expect(opened).toMatchObject({ ok: true, from: 5 });
    if (!opened.ok) return;
    const player = opened.session.game!.players[0];
    expect(player.housing).toMatchObject({ rentLast: "late", rentArrears: 0, evictionNotice: 0, homeless: false });
    expect(player).toMatchObject({ renegotiations: 0, interestFreeWeeks: 0, gigsThisWeek: 0 });
  });

  it("recusa payload sem moradia legível", () => {
    expect(v5ToV6({ saveVersion: 5, session: { game: { players: [{ cash: 1 }] } } })).toBeNull();
    expect(v5ToV6({ saveVersion: 5, session: {} })).toBeNull();
  });

  it("um save v6 sem os campos novos não abre (formato)", () => {
    const missingHousing = v5ToV6(v5())!;
    delete playersOf(missingHousing)[0].housing.homeless;
    expect(decodeSave(JSON.stringify(missingHousing))).toMatchObject({ ok: false, refusal: "incompatible" });
    const missingPlayer = v5ToV6(v5())!;
    delete playersOf(missingPlayer)[0].renegotiations;
    expect(decodeSave(JSON.stringify(missingPlayer))).toMatchObject({ ok: false, refusal: "incompatible" });
  });
});

describe("migração v6 → v7: papéis", () => {
  const v6 = (): RawSave => {
    const migrated = migrateSave(v2Debt, { 1: (raw) => raw, 2: v2ToV3, 3: v3ToV4, 4: v4ToV5, 5: v5ToV6 }, 6);
    if (!migrated.ok) throw new Error(migrated.refusal);
    return migrated.raw;
  };

  it("cada jogador ganha o papel vazio (sem oferta, sem escolha, progresso zerado), sem mexer no resto nem no original", () => {
    const raw = v6();
    const original = JSON.stringify(raw);
    const next = v6ToV7(raw)!;
    expect(JSON.stringify(raw)).toBe(original);
    expect(next.saveVersion).toBe(7);
    const before = playersOf(raw);
    playersOf(next).forEach((player, i) => {
      expect(player.role).toEqual({ id: null, offer: [], progress: { studies: 0, calmWeeks: 0, shifts: {}, social: 0 } });
      // Aluguéis pagos em dia: a v6 só guarda o último vencimento (1 se foi pago, 0 nos outros casos).
      expect(player.rentOnTime).toBe(before[i].housing.rentLast === "paid" ? 1 : 0);
      const { role, rentOnTime, ...rest } = player;
      void role;
      void rentOnTime;
      expect(rest).toEqual(before[i]);
    });
  });

  it("o registro de aluguel pago em dia nasce do último vencimento: pago conta 1", () => {
    const raw = v6();
    playersOf(raw)[0].housing.rentLast = "paid";
    playersOf(raw)[1].housing.rentLast = "late";
    const next = v6ToV7(raw)!;
    expect(playersOf(next).map((player) => player.rentOnTime).slice(0, 2)).toEqual([1, 0]);
    const opened = decodeSave(JSON.stringify(raw));
    expect(opened.ok).toBe(true);
    if (opened.ok) expect(scoreOf(opened.session.game!.players[0]).breakdown.punctuality).toBe(10);
  });

  it("um save v6 abre na versão atual: Papel vale 0 para todos e ninguém precisa escolher", () => {
    const raw = v6();
    expect(raw.saveVersion).toBe(6);
    const opened = decodeSave(JSON.stringify(raw));
    expect(opened).toMatchObject({ ok: true, from: 6 });
    if (opened.ok) {
      for (const player of opened.session.game!.players) {
        expect(player.role.id).toBeNull();
        expect(player.role.offer).toEqual([]);
      }
    }
  });

  it("recusa payload sem jogadores legíveis", () => {
    expect(v6ToV7({ saveVersion: 6, session: { game: { players: [1] } } })).toBeNull();
    expect(v6ToV7({ saveVersion: 6, session: {} })).toBeNull();
  });

  it("papel fora da oferta, papel desconhecido ou progresso negativo não abrem", () => {
    const base = v6ToV7(v6())!;
    const cases: ((player: Rec) => void)[] = [
      (player) => { player.role = { ...player.role, id: "concurseiro" }; },
      (player) => { player.role = { ...player.role, offer: ["concurseiro", "inexistente"] }; },
      (player) => { player.role = { ...player.role, offer: ["concurseiro", "concurseiro"] }; },
      (player) => { player.role = { ...player.role, progress: { ...player.role.progress, studies: -1 } }; },
      (player) => { player.role = { ...player.role, progress: { ...player.role.progress, shifts: { sumiu: 2 } } }; },
      (player) => { delete player.role; },
    ];
    for (const change of cases) {
      const raw = JSON.parse(JSON.stringify(base));
      change(playersOf(raw)[0]);
      expect(decodeSave(JSON.stringify(raw)).ok).toBe(false);
    }
  });
});

describe("migração v7 → v8: pets", () => {
  const v7 = (): RawSave => {
    const migrated = migrateSave(v2Debt, { 1: (raw) => raw, 2: v2ToV3, 3: v3ToV4, 4: v4ToV5, 5: v5ToV6, 6: v6ToV7 }, 7);
    if (!migrated.ok) throw new Error(migrated.refusal);
    return migrated.raw;
  };
  const noPet = { id: null, mood: 0, boughtWeek: 0, cared: false, footWalked: false, points: 0, gone: [] };

  it("a versão gravada passa de 7 (os pets entram no formato 8)", () => {
    expect(SAVE_VERSION).toBeGreaterThanOrEqual(8);
  });

  it("cada jogador ganha o pet vazio (sem pet, sem pontos, sem histórico), sem mexer no resto nem no original", () => {
    const raw = v7();
    const original = JSON.stringify(raw);
    const next = v7ToV8(raw)!;
    expect(JSON.stringify(raw)).toBe(original);
    expect(next.saveVersion).toBe(8);
    const before = playersOf(raw);
    playersOf(next).forEach((player, i) => {
      expect(player.pet).toEqual(noPet);
      const { pet, ...rest } = player;
      void pet;
      expect(rest).toEqual(before[i]);
    });
  });

  it("um save v7 abre na versão atual sem pet: Pet vale 0 e o save migrado grava e abre de novo igual", () => {
    const raw = v7();
    expect(raw.saveVersion).toBe(7);
    const opened = decodeSave(JSON.stringify(raw));
    expect(opened).toMatchObject({ ok: true, from: 7 });
    if (!opened.ok) return;
    for (const player of opened.session.game!.players) {
      expect(player.pet).toEqual(noPet);
      expect(scoreOf(player).breakdown.pet).toBe(0);
    }
    const again = decodeSave(encodeSave(opened.session, opened.seenWeek, opened.name)!);
    expect(again).toMatchObject({ ok: true, from: SAVE_VERSION, session: opened.session });
  });

  it("recusa payload sem jogadores legíveis", () => {
    expect(v7ToV8({ saveVersion: 7, session: { game: { players: [1] } } })).toBeNull();
    expect(v7ToV8({ saveVersion: 7, session: {} })).toBeNull();
  });

  it("pet desconhecido, humor ou pontos fora dos limites, ou sem o campo, não abrem", () => {
    const base = v7ToV8(v7())!;
    const cases: ((player: Rec) => void)[] = [
      (player) => { player.pet = { ...player.pet, id: "dragao", mood: 3, boughtWeek: 1 }; },
      (player) => { player.pet = { ...player.pet, id: "gato", mood: 4, boughtWeek: 1 }; },
      (player) => { player.pet = { ...player.pet, id: "gato", mood: 0, boughtWeek: 1 }; },
      (player) => { player.pet = { ...player.pet, points: 31 }; },
      (player) => { player.pet = { ...player.pet, gone: ["dragao"] }; },
      (player) => { delete player.pet; },
    ];
    for (const change of cases) {
      const raw = JSON.parse(JSON.stringify(base));
      change(playersOf(raw)[0]);
      expect(decodeSave(JSON.stringify(raw)).ok).toBe(false);
    }
    const valid = JSON.parse(JSON.stringify(base));
    playersOf(valid)[0].pet = { ...noPet, id: "gato", mood: 2, boughtWeek: 1, points: 4, gone: ["calopsita"] };
    expect(decodeSave(JSON.stringify(valid)).ok).toBe(true);
  });
});

describe("migração v8 → v9: pegadinhas", () => {
  const v8 = (): RawSave => {
    const migrated = migrateSave(v2Debt, { 1: (raw) => raw, 2: v2ToV3, 3: v3ToV4, 4: v4ToV5, 5: v5ToV6, 6: v6ToV7, 7: v7ToV8 }, 8);
    if (!migrated.ok) throw new Error(migrated.refusal);
    return migrated.raw;
  };
  const noPrank = {
    sent: [], received: [], active: null, fineDue: false, insured: false, notices: [], lost: { money: 0, hours: 0, stress: 0 }, spent: 0, visits: { now: {}, prev: {} },
  };

  it("a versão gravada passa de 8 (as pegadinhas entram no formato 9)", () => {
    expect(SAVE_VERSION).toBeGreaterThanOrEqual(9);
  });

  it("cada jogador ganha as pegadinhas vazias, sem mexer no resto nem no original", () => {
    const raw = v8();
    const original = JSON.stringify(raw);
    const next = v8ToV9(raw)!;
    expect(JSON.stringify(raw)).toBe(original);
    expect(next.saveVersion).toBe(9);
    const before = playersOf(raw);
    playersOf(next).forEach((player, i) => {
      expect(player.prank).toEqual(noPrank);
      const { prank, ...rest } = player;
      void prank;
      expect(rest).toEqual(before[i]);
    });
  });

  it("um save v8 abre na versão atual sem pegadinhas e o save migrado grava e abre de novo igual", () => {
    const raw = v8();
    expect(raw.saveVersion).toBe(8);
    const opened = decodeSave(JSON.stringify(raw));
    expect(opened).toMatchObject({ ok: true, from: 8 });
    if (!opened.ok) return;
    for (const player of opened.session.game!.players) expect(player.prank).toEqual(noPrank);
    const again = decodeSave(encodeSave(opened.session, opened.seenWeek, opened.name)!);
    expect(again).toMatchObject({ ok: true, from: SAVE_VERSION, session: opened.session });
  });

  it("recusa payload sem jogadores legíveis", () => {
    expect(v8ToV9({ saveVersion: 8, session: { game: { players: [1] } } })).toBeNull();
    expect(v8ToV9({ saveVersion: 8, session: {} })).toBeNull();
  });

  it("pegadinha desconhecida, lugar inexistente, números fora dos limites ou sem o campo não abrem", () => {
    const base = v8ToV9(v8())!;
    const hit = { week: 3, from: 1, to: 0, effect: "trote", placeId: null, price: 15, blocked: false, leader: false };
    const cases: ((player: Rec) => void)[] = [
      (player) => { player.prank = { ...player.prank, received: [{ ...hit, effect: "bomba" }] }; },
      (player) => { player.prank = { ...player.prank, received: [{ ...hit, effect: "fechar", placeId: "lua" }] }; },
      (player) => { player.prank = { ...player.prank, received: [{ ...hit, to: 7 }] }; },
      (player) => { player.prank = { ...player.prank, spent: -1 }; },
      (player) => { player.prank = { ...player.prank, active: { effect: "lentidao", from: 1, placeId: null, tripsLeft: 0, hoursLeft: -1 } }; },
      (player) => { delete player.prank; },
    ];
    for (const change of cases) {
      const raw = JSON.parse(JSON.stringify(base));
      change(playersOf(raw)[0]);
      expect(decodeSave(JSON.stringify(raw)).ok).toBe(false);
    }
    const valid = JSON.parse(JSON.stringify(base));
    playersOf(valid)[0].prank = { ...noPrank, received: [hit], insured: true, spent: 0, lost: { money: 0, hours: 0, stress: 8 } };
    expect(decodeSave(JSON.stringify(valid)).ok).toBe(true);
  });
});

describe("saves da main (v4, v5 e v6) abrem na versão atual", () => {
  const upTo = (version: number): RawSave => {
    const chain = { 1: (raw: RawSave) => raw, 2: v2ToV3, 3: v3ToV4, 4: v4ToV5, 5: v5ToV6 };
    const migrated = migrateSave(v2Debt, chain, version);
    if (!migrated.ok) throw new Error(migrated.refusal);
    return migrated.raw;
  };

  it.each([4, 5, 6])("v%i: abre, ganha papel, pet, pegadinhas e o registro do aluguel, e grava de novo na versão atual", (version) => {
    const raw = upTo(version);
    expect(raw.saveVersion).toBe(version);
    const opened = decodeSave(JSON.stringify(raw));
    expect(opened).toMatchObject({ ok: true, from: version });
    if (!opened.ok) return;
    for (const player of opened.session.game!.players) {
      expect(player.role.id).toBeNull();
      expect(player.pet.id).toBeNull();
      expect(player.prank.sent).toEqual([]);
      expect(Number.isInteger(player.rentOnTime)).toBe(true);
      expect(player.housing).toHaveProperty("homeless", false);
    }
    expect(SAVE_VERSION).toBeGreaterThanOrEqual(14);
    const again = decodeSave(encodeSave(opened.session, opened.seenWeek, opened.name)!);
    expect(again).toMatchObject({ ok: true, from: SAVE_VERSION, session: opened.session });
  });
});

describe("migração v9 → v10 (jornal) e v10 → v11 (ordem do turno)", () => {
  const upTo = (target: number): RawSave => {
    const chain = { 1: (raw: RawSave) => raw, 2: v2ToV3, 3: v3ToV4, 4: v4ToV5, 5: v5ToV6, 6: v6ToV7, 7: v7ToV8, 8: v8ToV9, 9: v9ToV10, 10: v10ToV11 };
    const migrated = migrateSave(v2Debt, Object.fromEntries(Object.entries(chain).filter(([from]) => Number(from) < target)), target);
    if (!migrated.ok) throw new Error(migrated.refusal);
    return migrated.raw;
  };

  it("a versão gravada é a 13 (a v11 → v12 dá o retrato; a v12 → v13, a contagem do lazer decrescente)", () => {
    expect(SAVE_VERSION).toBeGreaterThanOrEqual(14);
  });

  it("v9 → v10: o jogo e o resumo ganham a manchete vazia; v10 → v11: a semana segue a ordem dos lugares; nada mais muda", () => {
    const v9 = upTo(9);
    const original = JSON.stringify(v9);
    const v10 = v9ToV10(v9)!;
    expect(JSON.stringify(v9)).toBe(original);
    expect(v10.saveVersion).toBe(10);
    const game10 = (v10 as Rec).session.game;
    expect(game10.news).toBeNull();
    if (game10.lastSummary) expect(game10.lastSummary.news).toBeNull();
    const { news, lastSummary, ...rest10 } = game10;
    void news;
    const { lastSummary: summary9, ...rest9 } = (v9 as Rec).session.game;
    expect(rest10).toEqual(rest9);
    if (summary9) expect({ ...lastSummary, news: undefined }).toEqual({ ...summary9, news: undefined });
    const v11 = v10ToV11(v10)!;
    expect(v11.saveVersion).toBe(11);
    expect((v11 as Rec).session.game.order).toEqual(playersOf(v11).map((_, index) => index));
  });

  it.each([4, 5, 6, 7, 8, 9])("um save v%i abre na versão atual e grava de novo igual", (version) => {
    const raw = upTo(version);
    expect(raw.saveVersion).toBe(version);
    const opened = decodeSave(JSON.stringify(raw));
    expect(opened).toMatchObject({ ok: true, from: version });
    if (!opened.ok) return;
    const game = opened.session.game!;
    expect(game.news).toBeNull();
    expect(game.order).toEqual(game.players.map((_, index) => index));
    const text = encodeSave(opened.session, opened.seenWeek, opened.name)!;
    expect(JSON.parse(text).saveVersion).toBe(SAVE_VERSION);
    const again = decodeSave(text);
    expect(again).toMatchObject({ ok: true, from: SAVE_VERSION, session: opened.session });
    expect(encodeSave(again.ok ? again.session : opened.session, opened.seenWeek, opened.name)).toBe(text);
  });

  it("recusa payload sem jogo legível", () => {
    expect(v9ToV10({ saveVersion: 9, session: {} })).toBeNull();
    expect(v10ToV11({ saveVersion: 10, session: { game: {} } })).toBeNull();
  });
});
