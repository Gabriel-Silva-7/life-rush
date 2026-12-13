import { describe, expect, it } from "vitest";
import {
  ackSummary, act, acceptHandoff, decodeSave, encodeSave, isSolo, legalActions, rankPlayers, saveInfo, SAVE_VERSION, seatsOfKinds, setupSession,
  startSession,
} from "../rules";
import type { Action, Session } from "../rules";
import { createSaveStore, SAVE_STORAGE_KEY } from "../viewkit/save";
import { MemoryStorage } from "./audio-doubles";
import { patch, withChosenRoles, withLegacyMoney } from "./helpers";

// Salvar e retomar no nível das regras. Regra: só a partida solo off-line (1 humano + 3 bots) é salva e
// retomada; partidas com 2+ humanos nunca são gravadas e um save assim em disco é recusado (`not_solo`).

const solo = seatsOfKinds(["human", "bot", "bot", "bot"]);
const soloLate = seatsOfKinds(["bot", "bot", "human", "bot"]); // o único humano não é o lugar 1
const duo = seatsOfKinds(["human", "bot", "human", "bot"]);
const quad = seatsOfKinds(["human", "human", "human", "human"]);

function start(seats = solo, seed = 11): Session {
  return startSession(setupSession(seats, seed)).session;
}

/** Uma decisão do humano (determinística por `n`): evento, ação do lugar, caminhada ou encerrar a semana. */
function pick(session: Session, n: number): Action {
  const actions = legalActions(session.game!);
  if (actions[0].type === "ChooseEvent") return actions[0];
  const kinds = [actions.find((a) => a.type === "DoAction"), actions.filter((a) => a.type === "Walk").at(-1), { type: "EndWeek" } as Action];
  return kinds[n % 3] ?? { type: "EndWeek" };
}

/** Um passo de quem tem a vez: confirma a passagem/resumo (hot-seat) ou age. */
function advance(session: Session, n: number): Session {
  if (session.phase === "summary") return ackSummary(session).session;
  if (session.phase === "passing") return acceptHandoff(session).session;
  return act(session, pick(session, n)).session;
}

const finished = (session: Session) => session.game!.phase === "ended";
function playUntil(session: Session, steps: number): { session: Session; n: number } {
  let n = 0;
  while (n < steps && !finished(session)) session = advance(session, n++);
  return { session, n };
}
function playToEnd(session: Session, n = 0): Session {
  for (let guard = 0; guard < 4000 && !finished(session); guard++) session = advance(session, n++);
  return session;
}
/** Uma sessão solo que já fechou ao menos uma semana (tem `lastSummary`). */
function soloWithSummary(seats = solo): Session {
  let session = start(seats, 3);
  for (let n = 0; session.game!.lastSummary === null; n++) session = advance(session, n);
  return session;
}

/** Como a versão anterior deste recurso gravaria um hot-seat (o formato v1 com a sessão inteira). */
const legacyEnvelope = (session: Session, seenWeek = 0) => JSON.stringify({ schemaVersion: 1, seenWeek, session: withLegacyMoney(session) });

const roundTrip = (session: Session, seenWeek = 0) => {
  const parsed = decodeSave(encodeSave(session, seenWeek)!);
  if (!parsed.ok) throw new Error(`save recusado: ${parsed.refusal}`);
  return parsed;
};

describe("formato do save (só a partida solo)", () => {
  it("é a Session serializável + saveVersion + contentVersion + nome + seenWeek; a configuração não gera save", () => {
    const session = start();
    const text = encodeSave(session, 2)!;
    expect(JSON.parse(text)).toEqual({ saveVersion: SAVE_VERSION, contentVersion: session.game!.contentVersion, name: null, seenWeek: 2, session });
    expect(JSON.parse(encodeSave(session, 2, "  Antes   do aluguel ")!).name).toBe("Antes do aluguel");
    expect(SAVE_VERSION).toBe(15);
    expect(encodeSave(setupSession(solo, 1), 0)).toBeNull();
  });

  it("solo volta idêntico a cada passo da partida, com o humano em qualquer lugar (1 ou 3)", () => {
    for (const seats of [solo, soloLate]) {
      let session = start(seats, 5);
      expect(isSolo(session)).toBe(true);
      for (let n = 0; n < 120 && !finished(session); n++) {
        const parsed = roundTrip(session, session.game!.week - 1);
        expect(parsed.session).toEqual(session);
        expect(parsed.seenWeek).toBe(session.game!.week - 1);
        session = advance(session, n);
      }
    }
  });

  it("retoma pontos de Pet já acumulados e um Assalto pendente com só uma hora", () => {
    const session = start();
    const game = withChosenRoles({ ...session.game!, week: 11 });
    const pet = { ...game.players[game.turn].pet, id: "gato" as const, boughtWeek: 1, mood: 3, points: 30 };
    const saved = { ...session, game: patch(game, { pendingEvent: "assalto", hours: 1, pet }) };
    const resumed = roundTrip(saved, 10).session.game!;
    expect(resumed.players[resumed.turn]).toMatchObject({ pet, pendingEvent: "assalto", hours: 1 });
    expect(legalActions(resumed)).toEqual([
      { type: "ChooseEvent", eventId: "assalto", optionIndex: 0 },
      { type: "ChooseEvent", eventId: "assalto", optionIndex: 1 },
    ]);
  });

  it("partida solo concluída volta como está, com o resultado, e `saveInfo` diz só a semana", () => {
    const done = playToEnd(start(solo, 7));
    const parsed = roundTrip(done, 12);
    expect(parsed.session).toEqual(done);
    expect(saveInfo(done)).toEqual({ week: 12, weeks: 12, ended: true });
    expect(saveInfo(start())).toEqual({ week: 1, weeks: 12, ended: false });
  });

  it("2+ humanos NUNCA geram save: nem na passagem inicial, nem a cada jogada, nem no resumo, nem concluída", () => {
    for (const seats of [duo, quad]) {
      let session = start(seats, 5);
      expect(isSolo(session)).toBe(false);
      const phases = new Set<string>();
      for (let n = 0; n < 200 && !finished(session); n++) {
        phases.add(session.phase);
        expect(encodeSave(session, 0)).toBeNull();
        session = advance(session, n);
      }
      expect([...phases].sort()).toEqual(["passing", "playing", "summary"]);
      expect(encodeSave(playToEnd(session), 12)).toBeNull();
    }
  });
});

describe("retomar não joga nada", () => {
  it("depois de ler o save o estado, o RNG e os bots são exatamente os gravados; continuar dá o mesmo fim que não ter parado", () => {
    for (const seats of [solo, soloLate]) {
      const { session: middle, n } = playUntil(start(seats, 21), 37);
      const parsed = roundTrip(middle);
      expect(parsed.session).toEqual(middle); // a mesma sessão, sem passagem
      expect(parsed.session.game!.rngState).toBe(middle.game!.rngState);
      expect(parsed.session.game!.turn).toBe(middle.game!.turn);
      expect(playToEnd(parsed.session, n).game).toEqual(playToEnd(middle, n).game);
    }
  });

  it("uma jogada recusada devolve a mesma sessão (nada novo para salvar)", () => {
    const session = start(solo, 4);
    expect(act(session, { type: "EndWeek", by: 2 }).session).toBe(session);
  });
});

describe("recusa (nunca lança)", () => {
  const good = () => JSON.parse(encodeSave(playUntil(start(solo, 3), 14).session, 1)!) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const refusal = (value: unknown) => {
    const parsed = decodeSave(typeof value === "string" ? value : JSON.stringify(value));
    return parsed.ok ? "ok" : parsed.refusal;
  };

  it("texto que não é save: corrupt; versão sem caminho: unknown_version; versão mais nova: newer_version; versões de conteúdo que se contradizem: corrupt", () => {
    for (const text of ["", "{", "null", "[]", "42", '"x"', "{}", '{"schemaVersion":"1"}', '{"schemaVersion":1}', '{"saveVersion":1.5}']) expect(refusal(text)).toBe("corrupt");
    expect(refusal({ ...good(), saveVersion: SAVE_VERSION + 1 })).toBe("newer_version");
    expect(refusal({ saveVersion: 99 })).toBe("newer_version");
    expect(refusal({ ...good(), saveVersion: 0 })).toBe("unknown_version");
    expect(refusal({ ...good(), saveVersion: -3 })).toBe("unknown_version");
    const contradiction = good();
    contradiction.contentVersion.balance += 1; // a raiz diz uma coisa e o jogo outra
    expect(refusal(contradiction)).toBe("corrupt");
    expect(refusal(good())).toBe("ok");
  });

  it("guarda os eventos recentes e recusa históricos desconhecidos, repetidos ou longos", () => {
    const session = playUntil(start(solo, 3), 14).session;
    const result = roundTrip(session);
    expect(result.session.game!.players[0].recentEvents).toEqual(session.game!.players[0].recentEvents);
    expect(result.session.game!.players[0].recentEvents.length).toBeGreaterThan(0);
    for (const history of [undefined, "gripe", ["fora_do_catalogo"], ["gripe", "gripe"], ["gripe", "convite_festa", "dia_bonito", "prazo_apertado", "checkup_gratis"]]) {
      const save = good();
      save.session.game.players[0].recentEvents = history;
      expect(refusal(save)).toBe("corrupt");
    }
    const legacy = good(); // um save de um conteúdo que ainda não tinha o histórico de eventos: não cabe no de hoje
    legacy.session.game.contentVersion = legacy.contentVersion = { balance: 8, map: 4, catalog: 6, events: 1, jobs: 1 };
    delete legacy.session.game.players[0].recentEvents;
    expect(refusal(legacy)).toBe("incompatible");
  });

  it("save de 2+ humanos (de uma versão anterior): not_solo em toda fase, sem lançar; lugares malformados continuam corrupt", () => {
    for (const seats of [duo, quad]) {
      let session = start(seats, 6);
      const seen = new Set<string>();
      for (let n = 0; n < 160 && !finished(session); n++) {
        seen.add(session.phase);
        expect(refusal(legacyEnvelope(session, session.game!.week - 1))).toBe("not_solo");
        session = advance(session, n);
      }
      expect(seen).toEqual(new Set(["passing", "playing", "summary"]));
      expect(refusal(legacyEnvelope(playToEnd(session), 12))).toBe("not_solo");
    }
    for (const seats of [[{}], [null], [1, 2, 3, 4], "x", [{ name: 1, kind: "human", profile: null }], [{ name: "a", kind: "alien", profile: null }], [{ name: "a", kind: "human" }, {}, {}, {}]]) {
      const save = good();
      save.session.seats = seats;
      expect(refusal(save)).toBe("corrupt");
    }
  });

  it("incoerências da sessão solo: fase de passagem/resumo, aparelho, bot com a vez, campos faltando, resumo e resultado incompletos", () => {
    const edit = (change: (save: Record<string, any>) => void, base = good()) => { change(base); return refusal(base); }; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(edit((s) => { s.session.phase = "summary"; s.session.handoff = { to: 0, from: 0, reason: "week" }; })).toBe("corrupt");
    expect(edit((s) => { s.session.phase = "passing"; s.session.handoff = { to: 0, from: null, reason: "start" }; s.session.holder = null; })).toBe("corrupt");
    expect(edit((s) => { s.session.phase = "setup"; })).toBe("corrupt");
    expect(edit((s) => { s.session.handoff = { to: 0, from: null, reason: "turn" }; })).toBe("corrupt");
    expect(edit((s) => { s.session.holder = null; })).toBe("corrupt");
    expect(edit((s) => { s.session.holder = 1; })).toBe("corrupt"); // 1 é bot
    expect(edit((s) => { s.session.game.turn = 1; })).toBe("corrupt"); // retomar teria de jogar por um bot
    expect(edit((s) => { s.session.game.turn = 9; })).toBe("corrupt");
    expect(edit((s) => { s.session.game.week = 13; })).toBe("corrupt");
    expect(edit((s) => { s.session.game.rngState = -1; })).toBe("corrupt");
    expect(edit((s) => { s.session.game.players.pop(); })).toBe("corrupt");
    expect(edit((s) => { s.session.game.players[0].placeId = "atlantida"; })).toBe("corrupt");
    expect(edit((s) => { s.session.game.players[0].pendingEvent = "nao_existe"; })).toBe("corrupt");
    expect(edit((s) => { s.session.game.players[0].cash = "muito"; })).toBe("corrupt");
    expect(edit((s) => { s.session.game.players[1].name = "Outro"; })).toBe("corrupt"); // nome do jogador ≠ nome do lugar
    expect(edit((s) => { s.seenWeek = 99; })).toBe("corrupt");
    expect(edit((s) => { s.session.seed = 1.5; })).toBe("corrupt");
    const withSummary = () => JSON.parse(encodeSave(soloWithSummary(), 0)!) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(refusal(withSummary())).toBe("ok");
    expect(edit((s) => { s.session.game.lastSummary.players.pop(); }, withSummary())).toBe("corrupt"); // array incompleto
    expect(edit((s) => { s.session.game.lastSummary.players[0] = {}; }, withSummary())).toBe("corrupt"); // linha inválida
    expect(edit((s) => { s.session.game.lastSummary.players[1].end = { money: "x" }; }, withSummary())).toBe("corrupt");
    expect(edit((s) => { delete s.session.game.lastSummary.players[0].maintenance.nextHours; }, withSummary())).toBe("corrupt");
    expect(edit((s) => { s.session.game.lastSummary.weather = "neve"; }, withSummary())).toBe("corrupt");
    expect(edit((s) => { s.session.game.lastSummary = "x"; }, withSummary())).toBe("corrupt");
    const ended = () => JSON.parse(encodeSave(playToEnd(start(solo, 7)), 12)!) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(refusal(ended())).toBe("ok");
    // O detalhamento salvo só precisa ter números: o resultado é recalculado dos jogadores ao abrir.
    expect(edit((s) => { s.session.game.result.ranking[0].breakdown = { money: 1, objective: 20, stressPenalty: 3 }; }, ended())).toBe("ok");
    expect(edit((s) => { s.session.game.result.ranking[0].breakdown.money = "x"; }, ended())).toBe("corrupt");
    expect(edit((s) => { s.session.game.result.ranking[0].breakdown = "x"; }, ended())).toBe("corrupt");
    expect(edit((s) => { s.session.game.contentVersion = s.contentVersion = { balance: 9, map: 4, catalog: 7, events: 2, jobs: 2 }; }, ended())).toBe("ok"); // conteúdo anterior, mas o resultado cabe no de hoje
    expect(edit((s) => { s.session.game.result.ranking.pop(); }, ended())).toBe("corrupt");
    expect(edit((s) => { s.session.game.result.ranking[1].player = s.session.game.result.ranking[0].player; }, ended())).toBe("corrupt");
    expect(edit((s) => { s.session.game.result = null; }, ended())).toBe("corrupt");
    expect(edit((s) => { s.session.game.phase = "playing"; }, ended())).toBe("corrupt");
  });

  it("recusa eventos pendentes sem uma resposta possível, inclusive na vez de um bot", () => {
    for (const slot of [0, 1]) {
      const save = good();
      const player = save.session.game.players[slot];
      Object.assign(player, { cash: 0, hours: 0, pendingEvent: "carteira_perdida" });
      expect(refusal(save)).toBe("corrupt");
    }
  });

  it("recusa refeições e lazer inválidos no resumo", () => {
    for (const key of ["meals", "leisure"]) {
      const save = JSON.parse(encodeSave(soloWithSummary(), 0)!);
      save.session.game.lastSummary.players[0][key] = "muitas";
      expect(refusal(save)).toBe("corrupt");
    }
  });

  it("recusa manutenção com tipo trocado ou número infinito", () => {
    const save = JSON.parse(encodeSave(soloWithSummary(), 0)!);
    const maintenance = save.session.game.lastSummary.players[0].maintenance;
    maintenance.nextHours = false;
    expect(refusal(save)).toBe("corrupt");
    maintenance.nextHours = "INFINITO";
    expect(refusal(JSON.stringify(save).replace('"INFINITO"', "1e400"))).toBe("corrupt");
    maintenance.nextHours = 30;
    maintenance.hospital = 1;
    expect(refusal(save)).toBe("corrupt");
  });

  it("nenhuma mutação de um campo (até 3 níveis) faz o decodificador lançar", () => {
    const base = good();
    const junk: unknown[] = [undefined, null, 0, -1, 1e99, "x", "", true, [], {}, [null], { a: 1 }];
    let tried = 0;
    const visit = (node: unknown, path: (string | number)[], depth: number) => {
      if (typeof node !== "object" || node === null || depth > 3) return;
      for (const key of Object.keys(node)) {
        for (const value of junk) {
          const copy = structuredClone(base);
          let target: any = copy; // eslint-disable-line @typescript-eslint/no-explicit-any
          for (const step of path) target = target[step];
          if (value === undefined) delete target[key];
          else target[key] = value;
          expect(() => decodeSave(JSON.stringify(copy))).not.toThrow();
          tried++;
        }
        visit((node as Record<string, unknown>)[key], [...path, key], depth + 1);
      }
    };
    visit(base, [], 0);
    expect(tried).toBeGreaterThan(500);
  });

  it("ler o save nunca altera a sessão original", () => {
    const session = playUntil(start(solo, 8), 20).session;
    const before = JSON.stringify(session);
    decodeSave(encodeSave(session, 0)!);
    expect(JSON.stringify(session)).toBe(before);
  });
});

describe("armazenamento (viewkit/save)", () => {
  const session = playUntil(start(solo, 3), 9).session;
  const memory = () => new MemoryStorage();

  it("grava só na chave vj26.save, separada da do Som, e lê de volta; sem save: none", () => {
    const storage = memory();
    storage.setItem("vj26.sound", "on");
    const store = createSaveStore(() => storage);
    expect(SAVE_STORAGE_KEY).toBe("vj26.save");
    expect(store.load()).toEqual({ kind: "none" });
    expect(store.write(session, 0)).toBe("saved");
    expect([...storage.data.keys()].sort()).toEqual(["vj26.save", "vj26.sound"]);
    expect(storage.getItem("vj26.sound")).toBe("on");
    const load = store.load();
    expect(load.kind).toBe("ok");
    if (load.kind === "ok") {
      expect(load.session).toEqual(session);
      expect(load.info).toEqual(saveInfo(session));
    }
    expect(store.write(setupSession(solo, 1), 0)).toBe("saved"); // a configuração não grava nada
    expect(storage.getItem("vj26.save")).toBe(encodeSave(session, 0));
  });

  it("hot-seat nunca toca no armazenamento: nem ler, nem gravar; o save solo existente fica intacto", () => {
    const calls: string[] = [];
    const storage = memory();
    const spy = {
      getItem: (key: string) => { calls.push(`get:${key}`); return storage.getItem(key); },
      setItem: (key: string, value: string) => { calls.push(`set:${key}`); storage.setItem(key, value); },
      removeItem: (key: string) => { calls.push(`remove:${key}`); storage.removeItem(key); },
    };
    const store = createSaveStore(() => spy);
    expect(store.write(session, 0)).toBe("saved");
    const kept = storage.getItem(SAVE_STORAGE_KEY);
    expect(kept).toBe(encodeSave(session, 0));
    calls.length = 0;
    for (const seats of [duo, quad]) {
      let hot = start(seats, 9);
      for (let n = 0; n < 60 && !finished(hot); n++) {
        expect(store.write(hot, 0)).toBe("saved");
        hot = advance(hot, n);
      }
    }
    expect(calls).toEqual([]); // nenhum getItem/setItem
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(kept);
  });

  it("corrompido, versão desconhecida e 2+ humanos: não são apagados na leitura e a leitura não lança", () => {
    const rows = [
      ["{lixo", "corrupt"],
      [JSON.stringify({ schemaVersion: SAVE_VERSION + 1 }), "unsupported"],
      [JSON.stringify({ ...JSON.parse(encodeSave(session, 0)!), saveVersion: SAVE_VERSION + 1 }), "unsupported"],
      [legacyEnvelope(start(duo, 2)), "not_solo"],
    ] as const;
    for (const [raw, kind] of rows) {
      const storage = memory();
      storage.setItem(SAVE_STORAGE_KEY, raw);
      const store = createSaveStore(() => storage);
      expect(store.load()).toMatchObject({ kind, raw });
      expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(raw);
      expect(store.write(session, 0)).toBe("saved"); // substituir o ilegível por uma solo é permitido (a interface confirma quando vale)
    }
  });

  it("um save encerrado com o detalhamento antigo abre com o resultado recalculado pela pontuação de hoje", () => {
    const finished = playToEnd(start(solo, 7));
    const save = JSON.parse(encodeSave(finished, 12)!);
    save.session.game.contentVersion = save.contentVersion = { ...save.contentVersion, balance: 7 };
    for (const row of save.session.game.result.ranking) row.breakdown = { money: 10, health: 10, education: 10, happiness: 10, objective: 0 };
    const parsed = decodeSave(JSON.stringify(save));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.session.game?.result).toEqual(rankPlayers(parsed.session.game!.players));
  });

  it("armazenamento indisponível: acesso que lança, null, leitura que lança e gravação que lança — sem exceção, e depois de uma falha a leitura não confia no que está lá", () => {
    const throwing = createSaveStore(() => { throw new Error("SecurityError"); });
    expect(throwing.load()).toEqual({ kind: "unavailable" });
    expect(throwing.write(session, 0)).toBe("failed");
    expect(createSaveStore(() => null).load()).toEqual({ kind: "unavailable" });
    const readBlocked = createSaveStore(() => ({ getItem: () => { throw new Error("x"); }, setItem: () => undefined, removeItem: () => undefined }));
    expect(readBlocked.load()).toEqual({ kind: "unavailable" });
    expect(readBlocked.write(session, 0)).toBe("failed");

    const full = memory();
    let quota = false;
    const area = { getItem: (key: string) => full.getItem(key), setItem: (key: string, value: string) => { if (quota) throw new DOMException("cheio", "QuotaExceededError"); full.setItem(key, value); }, removeItem: (key: string) => full.removeItem(key) };
    const store = createSaveStore(() => area);
    expect(store.load().kind).toBe("none");
    expect(store.write(session, 0)).toBe("saved");
    const kept = full.getItem(SAVE_STORAGE_KEY);
    quota = true;
    expect(store.write(playUntil(session, 5).session, 0)).toBe("failed");
    expect(full.getItem(SAVE_STORAGE_KEY)).toBe(kept); // a gravação que falhou não estragou o último save
    expect(store.load()).toEqual({ kind: "unavailable" }); // o que está lá ficou velho: não é oferecido
    quota = false;
    expect(store.write(playUntil(session, 5).session, 0)).toBe("saved"); // voltou: grava de novo
    expect(store.load().kind).toBe("ok");
  });

  it("duas abas: uma aba antiga não sobrescreve uma partida mais recente salva por outra", () => {
    const storage = memory();
    const tabA = createSaveStore(() => storage);
    const tabB = createSaveStore(() => storage);
    expect(tabA.load().kind).toBe("none");
    expect(tabB.load().kind).toBe("none");
    expect(tabA.write(session, 0)).toBe("saved");
    const newer = playUntil(session, 4).session;
    expect(tabA.write(newer, 0)).toBe("saved"); // a aba dona segue gravando
    const mine = storage.getItem(SAVE_STORAGE_KEY);
    expect(tabB.write(start(solo, 99), 0)).toBe("conflict"); // a outra, que nunca viu esse save, não apaga
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(mine);
    expect(tabB.write(start(solo, 99), 0)).toBe("conflict");
    expect(tabB.load().kind).toBe("ok"); // ao reler (voltar à configuração) ela passa a ver o save mais recente…
    expect(tabB.write(start(solo, 99), 0)).toBe("saved"); // …e só então pode substituí-lo (a interface confirma)
    expect(tabA.write(newer, 0)).toBe("conflict");
  });
});
