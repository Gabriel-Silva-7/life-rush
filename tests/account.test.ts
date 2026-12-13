import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import xpContent from "../content/xp.json";
import { act, configureWeeks, legalActions, newGame, possibleScore, rankPlayers, scoreCategories, seatsOfKinds, setupSession, soloSeats, startSession } from "../rules";
import type { GameState, PlayerResult, PlayerState, Session } from "../rules";
import { ACCOUNT_GAME_KEY, createAccountController } from "../viewkit/account";
import type { AccountController } from "../viewkit/account";
import { emptyTrack, endAchievements, evaluateSeat, gameAchievements, weekReport } from "../viewkit/account/progress";
import { patch } from "./helpers";
import { FakeServer, settle, Store } from "./account-doubles";

// Contas no cliente: o que a partida mostra e o controlador envia. Nenhuma regra de jogo muda; só leitura do estado.

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => vi.useRealTimers());

const ids = () => {
  let n = 0;
  return () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
};

function boot(server: FakeServer, storage = new Store()): { controller: AccountController; storage: Store } {
  const controller = createAccountController({ api: server.api(), storage: () => storage, newId: ids(), toastMs: 60_000 });
  return { controller, storage };
}

const solo = (seed = 7, weeks = 12): Session => startSession(configureWeeks(setupSession(soloSeats(), seed), weeks)).session;

/** Joga a semana do humano da vez até a semana mudar (ou a partida acabar): responde evento pendente e encerra. */
function playWeek(session: Session): Session {
  const week = session.game!.week;
  let current = session;
  for (let guard = 0; guard < 400 && current.game!.phase === "playing" && current.game!.week === week; guard++) {
    if (current.phase === "summary" || current.phase === "passing") throw new Error("use playWeek só no solo");
    const choice = legalActions(current.game!).find((action) => action.type === "ChooseEvent");
    current = act(current, choice ?? { type: "EndWeek" }).session;
  }
  return current;
}

/** Joga com o controlador observando cada transição, como o App faz. */
function playWeeks(controller: AccountController, session: Session, weeks: number): Session {
  let current = session;
  for (let i = 0; i < weeks; i++) {
    current = playWeek(current);
    controller.observe(current);
  }
  return current;
}

async function loggedIn(server: FakeServer, storage?: Store) {
  const user = server.addUser("ana@exemplo.com", "uma-frase-bem-longa-42", "Ana");
  const booted = boot(server, storage);
  await booted.controller.init();
  expect(await booted.controller.login("ana@exemplo.com", "uma-frase-bem-longa-42")).toEqual({ ok: true });
  return { ...booted, user };
}

describe("o que a partida mostra para a conta (puro)", () => {
  it("semana: refeições, lazer, esgotamento e hospital", () => {
    const state = playWeek(solo()).game!;
    const summary = state.lastSummary!;
    expect(weekReport(summary, 0)).toMatchObject({ kind: "week", week: 1, meals: expect.any(Boolean), leisure: expect.any(Boolean), noBurnout: true, noHospital: true });
    // 3 refeições e lazer contam; menos que isso não.
    const row = summary.players[0];
    const made = (meals: number, leisure: number, burnout = false, hospital = false) => ({
      ...summary,
      players: [{ ...row, meals, leisure, maintenance: { ...row.maintenance, burnout, hospital } }, ...summary.players.slice(1)],
    });
    expect(weekReport(made(3, 1), 0)).toMatchObject({ meals: true, leisure: true, noBurnout: true, noHospital: true });
    expect(weekReport(made(2, 0, true, true), 0)).toMatchObject({ meals: false, leisure: false, noBurnout: false, noHospital: false });
  });

  const base = (): PlayerState => newGame(1).players[0];
  it("conquistas da partida, cada uma pelo seu campo real", () => {
    const p = base();
    expect(gameAchievements(p)).toEqual([]);
    expect(gameAchievements({ ...p, job: { jobId: "atendente", xp: 1, promoted: false } })).toEqual(["first_shift"]);
    expect(gameAchievements({ ...p, job: { jobId: "atendente", xp: 5, promoted: true } })).toEqual(["first_shift", "promoted"]);
    expect(gameAchievements({ ...p, housing: { ...p.housing, tier: "nice" } })).toEqual(["nice_home"]);
    expect(gameAchievements({ ...p, housing: { ...p.housing, tier: "cheap" } })).toEqual([]);
    expect(gameAchievements({ ...p, transport: { ...p.transport, car: true } })).toEqual(["car_owner"]);
    expect(gameAchievements({ ...p, transport: { ...p.transport, pass: 3 } })).toEqual(["bus_pass"]);
    expect(gameAchievements({ ...p, fridge: 13 })).toEqual([]);
    expect(gameAchievements({ ...p, fridge: 14 })).toEqual(["full_fridge"]);
  });

  it("conquistas do fim: lidas do resultado por categorias (objetivo, 1º lugar, equilíbrio, placar alto, teto, sem estresse)", () => {
    const p = { ...base(), health: 60, education: 60, happiness: 60 };
    const track = emptyTrack("u1", "main");
    const zero = { money: 0, health: 0, education: 0, happiness: 0, career: 0, home: 0, punctuality: 0, missions: 0, role: 0, pet: 0, stress: 0 };
    type RowOver = Partial<Omit<PlayerResult, "breakdown">> & { readonly breakdown?: Partial<PlayerResult["breakdown"]> };
    const row = (over: RowOver = {}): PlayerResult => {
      const breakdown = { ...zero, health: 48, education: 48, happiness: 48, ...over.breakdown };
      return { player: 0, name: "Você", kind: "human", rank: 2, objectiveDone: false, ...over, breakdown, score: over.score ?? Object.values(breakdown).reduce((a, b) => a + b, 0) };
    };
    // 48 de 80 em Saúde, Educação e Felicidade = 60% do teto: "Vida equilibrada"; sem desconto de Estresse: "Cabeça fria".
    expect(endAchievements(p, row({ rank: 1, objectiveDone: true }), track)).toEqual(["secret_goal", "first_place", "clean_run", "never_broke", "well_rounded", "calm_finish"]);
    expect(endAchievements(p, row({ breakdown: { happiness: 44 } }), track)).toEqual(["clean_run", "never_broke", "calm_finish"]);
    expect(endAchievements(p, row({ breakdown: { stress: -5 } }), track)).not.toContain("calm_finish");
    // Placar alto: 400 pontos ou mais (content/xp.json). Teto batido: qualquer categoria que soma no máximo.
    expect(endAchievements(p, row({ score: 399 }), track)).not.toContain("high_score");
    expect(endAchievements(p, row({ score: 400 }), track)).toContain("high_score");
    expect(endAchievements(p, row({ breakdown: { money: 89 } }), track)).not.toContain("maxed_category");
    expect(endAchievements(p, row({ breakdown: { money: 90 } }), track)).toContain("maxed_category");
    expect(endAchievements({ ...p, hospitalCount: 1 }, row(), track)).not.toContain("clean_run");
    expect(endAchievements(p, row(), { ...track, burnout: true })).not.toContain("clean_run");
    expect(endAchievements(p, row(), { ...track, moneyNegative: true })).not.toContain("never_broke");
    // Semana perdida: não dá para provar "todas as viradas": ficam de fora.
    expect(endAchievements(p, row({ rank: 1 }), { ...track, contiguous: false })).toEqual(["first_place", "well_rounded", "calm_finish"]);
    expect(endAchievements(p, row(), track, 12)).not.toContain("long_game");
    for (const weeks of [24, 36, 48, 60]) expect(endAchievements(p, row(), track, weeks)).toContain("long_game");
  });

  it("o total possível de content/xp.json é o da pontuação por categorias, e toda conquista tem critério ou é de partida", () => {
    // O teto de cada categoria que soma (as que ainda estão "em breve" incluídas): 580. Hoje o possível é menor.
    const ceiling = scoreCategories.filter((category) => !category.penalty).reduce((sum, category) => sum + category.max + category.soon, 0);
    expect(xpContent.limits.maxScore).toBe(ceiling);
    expect(possibleScore).toBeLessThanOrEqual(ceiling);
    expect(xpContent.achievements).toContainEqual({ id: "long_game", name: "Maratonista", description: "Termine uma partida de 24 semanas ou mais.", when: "end" });
    expect(xpContent.pendingAchievements).toEqual([]);
  });

  it("ver o mesmo estado de novo não gera nada (idempotente); bot e lugar inexistente nunca geram", () => {
    const game = playWeek(solo()).game!;
    const first = evaluateSeat(game, 0, emptyTrack("u1", "main"));
    expect(first.reports.map((r) => r.kind)).toContain("week");
    expect(evaluateSeat(game, 0, first.track).reports).toEqual([]);
    for (const bot of [1, 2, 3, 9]) expect(evaluateSeat(game, bot, emptyTrack("u1", "main")).reports).toEqual([]);
  });

  it("achievements de um estado de teste: promovido e carro viram um relatório só", () => {
    const game = patch(newGame(3), { job: { jobId: "atendente", xp: 3, promoted: true }, transport: { car: true, ticket: false, pass: 0 } }, 0);
    const { reports, track } = evaluateSeat(game, 0, emptyTrack("u1", "main"));
    expect(reports).toEqual([{ kind: "achievements", achievements: ["first_shift", "promoted", "car_owner"] }]);
    expect(track.claimed).toEqual(["first_shift", "promoted", "car_owner"]);
  });
});

describe("XP durante a partida", () => {
  it("solo logado: XP na hora a cada semana, com aviso discreto; o convidado não recebe nada", async () => {
    const server = new FakeServer();
    const { controller, storage, user } = await loggedIn(server);
    let session = solo();
    controller.gameStarted(session);
    session = playWeeks(controller, session, 2);
    await settle();
    const weekReports = server.reports.filter((r) => r.request.kind === "week").map((r) => r.request);
    expect(weekReports.map((r) => (r.kind === "week" ? r.week : 0))).toEqual([1, 2]);
    expect(new Set(weekReports.map((r) => r.gameId)).size).toBe(1);
    expect(weekReports.every((r) => r.seat === 0)).toBe(true);
    expect(user.xp).toBeGreaterThanOrEqual(20);
    expect(controller.getState().main!.xp).toBe(user.xp);
    const toasts = controller.getState().toasts.map((t) => t.text);
    expect(toasts.filter((t) => /^\+\d+ XP$/.test(t))).toHaveLength(2);
    // Chave local só com números e ids.
    const key = JSON.parse(storage.getItem(ACCOUNT_GAME_KEY)!);
    expect(key.seats["0"].lastWeek).toBe(2);
    expect(key.gameId).toBe(weekReports[0].gameId);

    // Convidado: nada é enviado e nada é guardado.
    const guestServer = new FakeServer();
    const guest = boot(guestServer);
    await guest.controller.init();
    let guestSession = solo(7, 24);
    guest.controller.gameStarted(guestSession);
    guestSession = playWeeks(guest.controller, guestSession, 24);
    await settle();
    expect(guestSession.game!.phase).toBe("ended");
    expect(guestServer.reports).toEqual([]);
    expect(guest.storage.getItem(ACCOUNT_GAME_KEY)).toBeNull();
    expect(guest.controller.getState().toasts).toEqual([]);
  });

  it("bots nunca ganham: só o lugar humano é reportado, mesmo com conta logada", async () => {
    const server = new FakeServer();
    const { controller } = await loggedIn(server);
    const session = solo();
    controller.gameStarted(session);
    playWeeks(controller, session, 2);
    await settle();
    expect(new Set(server.reports.map((r) => r.request.seat))).toEqual(new Set([0]));
  });

  it("reload e retomada do save não duplicam: a semana já enviada não sobe de novo", async () => {
    const server = new FakeServer();
    const storage = new Store();
    const a = await loggedIn(server, storage);
    let session = solo();
    a.controller.gameStarted(session);
    session = playWeeks(a.controller, session, 2);
    await settle();
    const xpBefore = a.user.xp;
    const sent = server.reports.length;

    // "Recarregar": outro controlador, mesma chave local, mesma sessão do save.
    const b = createAccountController({ api: server.api(), storage: () => storage, newId: ids(), toastMs: 60_000 });
    await b.init(); // o cookie ainda vale
    b.gameResumed(session);
    await settle();
    expect(server.reports.length).toBe(sent); // nada novo para enviar
    expect(a.user.xp).toBe(xpBefore);
    // Joga mais uma semana: só a 3 sobe.
    session = playWeeks(b, session, 1);
    await settle();
    expect(server.reports.slice(sent).map((r) => (r.request.kind === "week" ? r.request.week : r.request.kind))).toEqual([3]);
    expect(server.reports[sent].request.gameId).toBe(server.reports[0].request.gameId);
  });

  it("retomar uma partida que não é a da chave local não credita nada", async () => {
    const server = new FakeServer();
    const storage = new Store();
    const a = await loggedIn(server, storage);
    const original = solo(7);
    a.controller.gameStarted(original);
    playWeeks(a.controller, original, 1);
    await settle();
    const sent = server.reports.length;
    const b = createAccountController({ api: server.api(), storage: () => storage, newId: ids(), toastMs: 60_000 });
    await b.init();
    const other = playWeek(solo(99)); // outra semente: o save é de outra partida
    b.gameResumed(other);
    b.observe(other);
    await settle();
    expect(server.reports.length).toBe(sent);
    expect(b.getState().tracking).toBe(false);
  });

  it("a conta cai no meio: nada é perdido e nada quebra; ao voltar, envia em ordem uma vez só", async () => {
    const server = new FakeServer();
    const { controller, user } = await loggedIn(server);
    let session = solo();
    controller.gameStarted(session);
    server.down = true;
    session = playWeeks(controller, session, 3); // o jogo segue normalmente
    await settle();
    expect(server.reports).toEqual([]);
    expect(user.xp).toBe(0);
    server.down = false;
    await vi.advanceTimersByTimeAsync(6_000);
    await settle();
    const weeks = server.reports.filter((r) => r.request.kind === "week").map((r) => (r.request.kind === "week" ? r.request.week : 0));
    expect(weeks).toEqual([1, 2, 3]);
    expect(user.xp).toBeGreaterThan(0);
    // Retentativa do mesmo relatório (resposta perdida): o servidor recusa a duplicata e o XP não muda.
    const again = server.reports[0].request;
    const before = user.xp;
    const retry = await server.api().report(again);
    expect(retry.ok && retry.data.duplicate).toBe(true);
    expect(user.xp).toBe(before);
  });

  it("fim da partida: bônus de fim e conquistas de fim uma vez; Novo jogo gera outro gameId", async () => {
    const server = new FakeServer();
    const { controller, user } = await loggedIn(server);
    let session = solo(11);
    controller.gameStarted(session);
    for (let i = 0; i < 12 && session.game!.phase === "playing"; i++) {
      session = playWeek(session);
      controller.observe(session);
    }
    await settle();
    expect(session.game!.phase).toBe("ended");
    const ends = server.reports.filter((r) => r.request.kind === "end");
    expect(ends).toHaveLength(1);
    expect(server.reports.some(({ request }) => request.achievements.includes("long_game"))).toBe(false);
    const week12 = server.reports.filter((r) => r.request.kind === "week").map((r) => (r.request.kind === "week" ? r.request.week : 0));
    expect(week12).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const rank = session.game!.result!.ranking.find((row) => row.player === 0)!.rank;
    expect(ends[0].request.kind === "end" && ends[0].request.place).toBe(rank);
    // A pontuação enviada é a do placar por categorias (a mesma do resultado).
    const final = session.game!.result!.ranking.find((row) => row.player === 0)!.score;
    expect(ends[0].request.kind === "end" && ends[0].request.score).toBe(Math.max(0, final));
    // Observar o estado final de novo não duplica.
    controller.observe(session);
    controller.observe(session);
    await settle();
    expect(server.reports.filter((r) => r.request.kind === "end")).toHaveLength(1);
    const xp = user.xp;
    expect(xp).toBeGreaterThan(50);
    // Nova partida: novo gameId.
    const first = server.reports[0].request.gameId;
    controller.observe({ ...session, phase: "setup", game: null, holder: null, handoff: null });
    controller.gameStarted(solo(12));
    playWeeks(controller, solo(12), 1);
    await settle();
    expect(server.reports.at(-1)!.request.gameId).not.toBe(first);
  });

  it.each([
    { version: "atualizada", legacyXp: false, earnsMarathon: true },
    { version: "antiga", legacyXp: true, earnsMarathon: false },
  ])("fim de 24 semanas com a API $version preserva o XP e as outras conquistas", async ({ legacyXp, earnsMarathon }) => {
    const server = new FakeServer(legacyXp);
    const { controller, storage, user } = await loggedIn(server);
    const session = solo(11, 24);
    controller.gameStarted(session);
    const beforeEnd = playWeeks(controller, session, 23);
    await settle();
    expect(beforeEnd.game!.phase).toBe("playing");
    expect(server.reports.some(({ request }) => request.achievements.includes("long_game"))).toBe(false);

    const sent = server.reports.length;
    const finished = playWeek(beforeEnd);
    const game = patch(finished.game!, { stress: 0 }, 0);
    const ended = { ...finished, game: { ...game, result: rankPlayers(game.players, game.weeks) } };
    controller.observe(ended);
    await settle();
    expect(ended.game!.phase).toBe("ended");
    const [end, marathon] = server.reports.slice(sent).map(({ request }) => request).slice(-2);
    expect(end).toMatchObject({ kind: "end", seat: 0 });
    expect(end.achievements).toContain("calm_finish");
    expect(end.achievements).not.toContain("long_game");
    expect(user.achievements).toContain("calm_finish");
    expect(marathon).toEqual({ kind: "achievements", gameId: end.gameId, seat: 0, achievements: ["long_game"] });
    expect(user.achievements.includes("long_game")).toBe(earnsMarathon);
    const state = controller.getState();
    expect(state.toasts.some(({ text }) => /^\+\d+ XP · fim da partida$/.test(text))).toBe(true);
    expect(state.toasts.some(({ text }) => text === "Conquista! Maratonista")).toBe(earnsMarathon);
    expect(state.notice).toBeNull();
    expect(JSON.parse(storage.getItem(ACCOUNT_GAME_KEY)!).seats["0"].pending).toEqual([]);

    const total = server.reports.length;
    controller.observe(ended);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.reports).toHaveLength(total);
  });
});

describe("hot-seat: contas por lugar", () => {
  const duo = () => startSession(setupSession(seatsOfKinds(["human", "bot", "human", "bot"]), 5)).session;

  /** Joga uma semana inteira de um hot-seat (passagens e resumos incluídos) até `week` mudar. */
  function hotWeek(session: Session): Session {
    const week = session.game!.week;
    let current = session;
    for (let guard = 0; guard < 400 && current.game!.week === week && current.game!.phase === "playing"; guard++) {
      if (current.phase === "summary") current = { ...current, phase: "passing" };
      else if (current.phase === "passing") current = { ...current, phase: "playing", holder: current.handoff!.to, handoff: null };
      else current = act(current, legalActions(current.game!).find((a) => a.type === "ChooseEvent") ?? { type: "EndWeek" }).session;
    }
    return current;
  }

  it("cada lugar humano usa a sua conta, um de cada vez; o token do lugar extra nunca vai para o armazenamento", async () => {
    const server = new FakeServer();
    const { controller, storage, user } = await loggedIn(server);
    const bia = server.addUser("bia@exemplo.com", "outra-frase-bem-longa-9", "Bia");
    expect(await controller.seatLogin(2, "bia@exemplo.com", "outra-frase-bem-longa-9")).toEqual({ ok: true });
    expect(controller.getState().seatLogins).toEqual({ 2: { displayName: "Bia" } });
    const session = duo();
    controller.gameStarted(session);
    let current = session;
    for (let i = 0; i < 2; i++) {
      current = hotWeek(current);
      controller.observe(current);
    }
    await settle();
    const bySeat = (seat: number) => server.reports.filter((r) => r.request.seat === seat && r.request.kind === "week");
    expect(bySeat(0).map((r) => r.as)).toEqual([user.id, user.id]);
    expect(bySeat(2).map((r) => r.as)).toEqual([bia.id, bia.id]);
    expect(bySeat(1)).toEqual([]);
    expect(bySeat(3)).toEqual([]);
    expect(controller.getState().toasts.some((t) => t.text.startsWith("Jogador 1: +") || t.text.includes(": +"))).toBe(true);
    // Credenciais fora do armazenamento: nem senha, nem token de sessão, nem cookie.
    const stored = storage.dump();
    for (const secret of ["uma-frase-bem-longa-42", "outra-frase-bem-longa-9", "tok-", "cookie-"]) expect(stored).not.toContain(secret);
    expect(JSON.stringify(controller.getState())).not.toContain("tok-");
    // O registro persistido é só da conta principal: o lugar extra fica só em memória.
    expect(Object.keys(JSON.parse(storage.getItem(ACCOUNT_GAME_KEY)!).seats)).toEqual(["0"]);
  });

  it("a mesma conta em dois lugares conta uma vez; convidado no lugar não ganha", async () => {
    const server = new FakeServer();
    const { controller } = await loggedIn(server);
    expect((await controller.seatLogin(2, "ana@exemplo.com", "uma-frase-bem-longa-42")).ok).toBe(false);
    controller.choose(0, "guest");
    const session = duo();
    controller.gameStarted(session);
    controller.observe(hotWeek(session));
    await settle();
    expect(server.reports).toEqual([]);
    expect(controller.getState().tracking).toBe(false);
  });

  it("sair do lugar extra encerra a sessão dele no servidor", async () => {
    const server = new FakeServer();
    const { controller } = await loggedIn(server);
    server.addUser("bia@exemplo.com", "outra-frase-bem-longa-9", "Bia");
    await controller.seatLogin(2, "bia@exemplo.com", "outra-frase-bem-longa-9");
    const tokens = [...server.sessions.keys()].filter((key) => key.startsWith("tok-"));
    expect(tokens).toHaveLength(1);
    await controller.seatLogout(2);
    expect([...server.sessions.keys()].filter((key) => key.startsWith("tok-"))).toEqual([]);
    expect(controller.getState().seatLogins).toEqual({});
  });
});

describe("API indisponível e URLs de retorno", () => {
  it("API fora do ar: 'contas indisponíveis', o jogo e o estado seguem", async () => {
    const server = new FakeServer();
    server.down = true;
    const { controller, storage } = boot(server);
    await controller.init();
    expect(controller.getState().availability).toBe("unavailable");
    expect(controller.getState().main).toBeNull();
    let session = solo();
    controller.gameStarted(session);
    session = playWeeks(controller, session, 2);
    expect(session.game!.week).toBe(3);
    expect(storage.data.size).toBe(0);
  });

  it("limpa os parâmetros de retorno da URL e reconhece erro do Google e link de redefinição", async () => {
    const server = new FakeServer();
    const { controller } = boot(server);
    expect(controller.handleUrl("?seed=3&view=null")).toBe("?seed=3&view=null");
    expect(controller.handleUrl("?seed=3&conta=erro&motivo=estado")).toBe("?seed=3");
    expect(controller.getState().notice).toMatch(/Google/);
    expect(controller.getState().panelRequest).toBe(true);
    expect(controller.handleUrl("?redefinir=abc123token")).toBe("");
    expect(controller.getState().resetToken).toBe("abc123token");
  });

  it("nenhuma credencial no localStorage depois de entrar, jogar e sair", async () => {
    const server = new FakeServer();
    const { controller, storage } = await loggedIn(server);
    let session = solo();
    controller.gameStarted(session);
    session = playWeeks(controller, session, 1);
    await settle();
    await controller.logout();
    const stored = storage.dump();
    for (const secret of ["uma-frase-bem-longa-42", "ana@exemplo.com", "cookie-"]) expect(stored).not.toContain(secret);
  });
});

describe("estado nunca muda por causa da conta", () => {
  it("a mesma semente dá o mesmo jogo com e sem conta", async () => {
    const withAccount = new FakeServer();
    const { controller } = await loggedIn(withAccount);
    const a = solo(21);
    controller.gameStarted(a);
    const played = playWeeks(controller, a, 4).game as GameState;
    const plain = playWeek(playWeek(playWeek(playWeek(solo(21))))).game as GameState;
    expect(JSON.stringify(played)).toBe(JSON.stringify(plain));
  });
});
