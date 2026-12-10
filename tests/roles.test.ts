import { describe, expect, it } from "vitest";
import balance from "../content/balance.json";
import roles from "../content/roles.json";
import {
  assignRoles, botChoose, botRoleChoice, drawOffer, eventDefs, legalActions, newGame, possibleScore, pranksCostModifier, roleBoost, roleById, roleIds, roleOfferSize,
  rolePoints, roleProgressPoints, roleStream, scoreOf, step, studiesWanted, unitsToMax, viewFor,
} from "../rules";
import type { GameState, PlayerState, RoleId, RoleProgress } from "../rules";
import { at, endWeek, fresh, me, patch } from "./helpers";

const progress = (fields: Partial<RoleProgress> = {}): RoleProgress => ({ studies: 0, calmWeeks: 0, shifts: {}, social: 0, ...fields });
const holder = (id: RoleId, fields: Partial<RoleProgress> = {}, bank = 0): Pick<PlayerState, "role" | "bank"> => ({
  role: { id, offer: [id], progress: progress(fields) },
  bank,
});

describe("papéis: conteúdo", () => {
  it("cinco papéis, todos com teto 40, estrelas de 1 a 3 e textos", () => {
    expect(roleIds).toEqual(["concurseiro", "sossegado", "faz_tudo", "pe_de_meia", "agitador"]);
    for (const id of roleIds) {
      const def = roleById(id)!;
      expect(def.max).toBe(40);
      expect(def.stars).toBeGreaterThanOrEqual(1);
      expect(def.stars).toBeLessThanOrEqual(3);
      expect(def.how.length).toBeGreaterThan(0);
      expect(def.tip.length).toBeGreaterThan(0);
    }
    expect(roleIds.filter((id) => roleById(id)!.rule)).toEqual(["agitador"]);
  });

  it("há opções de evento sociais e só elas contam para o Agitador", () => {
    const social = eventDefs.flatMap((event) => event.options.filter((option) => option.social).map((option) => `${event.id}:${option.label}`));
    expect(social).toEqual([
      "desentendimento:Conversar",
      "aniversario_amigo:Presente",
      "aniversario_amigo:Programa juntos",
      "bonus_surpresa:Comemorar",
      "convite_festa:Ir",
      "conselho_colega:Ouvir",
      "rifa_seu_manoel:Comprar e ajudar a vender para os vizinhos",
      "mudanca_vizinho:Ajudar a carregar",
      "pagode_terraco:Ir e levar um prato",
      "cartao_aniversario_firma:Entrar na vaquinha e assinar o cartão",
      "mutirao_calcada:Participar do mutirão",
      "jogo_bairro:Entrar no gol",
      "quermesse_igreja:Passear pelas barracas e comprar prendas",
      "formatura_primo:Ir ao almoço",
    ]);
  });

  it("o total possível agora inclui os 40 do Papel (e os 30 do Pet e os 30 da Pontualidade)", () => {
    expect(possibleScore).toBe(90 + 80 * 3 + 60 + 40 + 30 + 20 + 40 + 30);
  });
});

describe("papéis: pontos (0, meio e teto)", () => {
  const def = (id: RoleId) => roleById(id)!;
  const need = def("faz_tudo").minShifts!;
  const per = def("pe_de_meia").per!;
  const shifts = (done: number, partial = 0) =>
    Object.fromEntries(["atendente", "repositor", "instrutor", "monitor", "produtor"].map((job, k) => [job, k < done ? need : k === done ? partial : 0]));
  it.each([
    ["concurseiro", { studies: 0 }, 0],
    ["concurseiro", { studies: 5 }, 5 * def("concurseiro").points],
    ["concurseiro", { studies: unitsToMax(def("concurseiro")) - 1 }, (unitsToMax(def("concurseiro")) - 1) * def("concurseiro").points],
    ["concurseiro", { studies: unitsToMax(def("concurseiro")) }, 40],
    ["concurseiro", { studies: 30 }, 40],
    ["sossegado", { calmWeeks: 0 }, 0],
    ["sossegado", { calmWeeks: 6 }, 6 * def("sossegado").points],
    ["sossegado", { calmWeeks: 12 }, Math.min(40, 12 * def("sossegado").points)],
    ["faz_tudo", { shifts: {} }, 0],
    ["faz_tudo", { shifts: shifts(0, need - 1) }, 0],
    ["faz_tudo", { shifts: shifts(1, need - 1) }, 10],
    ["faz_tudo", { shifts: shifts(2) }, 20],
    ["faz_tudo", { shifts: shifts(5) }, 40],
    ["agitador", { social: 0 }, 0],
    ["agitador", { social: 3 }, 3 * def("agitador").points],
    ["agitador", { social: unitsToMax(def("agitador")) }, 40],
    ["agitador", { social: 20 }, 40],
  ] as const)("%s com %o vale %i", (id, fields, points) => {
    expect(rolePoints(holder(id, fields as Partial<RoleProgress>))).toBe(points);
  });

  it("Pé-de-meia: 1 ponto a cada $per no banco, até 40", () => {
    for (const [bank, points] of [[0, 0], [per - 1, 0], [per, 1], [per * 20 - 1, 19], [per * 20, 20], [per * 40, 40], [per * 100, 40]]) {
      expect(rolePoints(holder("pe_de_meia", {}, bank))).toBe(points);
    }
  });

  it("sem papel, a categoria vale 0 mesmo com progresso", () => {
    expect(rolePoints({ role: { id: null, offer: ["concurseiro", "agitador"], progress: progress({ studies: 10, social: 5 }) }, bank: 900 })).toBe(0);
  });

  it("os pontos do papel entram no placar na categoria Papel", () => {
    const state = patch(fresh(1), { role: { id: "concurseiro", offer: ["concurseiro", "sossegado"], progress: progress({ studies: 4 }) } }, 0);
    expect(scoreOf(me(state, 0)).breakdown.role).toBe(4 * roleById("concurseiro")!.points);
  });
});

describe("papéis: sorteio e escolha", () => {
  it("cada oferta tem 2 papéis diferentes, para muitas sementes", () => {
    let state = roleStream(7);
    for (let n = 0; n < 500; n++) {
      const drawn = drawOffer(state);
      state = drawn.rngState;
      expect(drawn.offer).toHaveLength(roleOfferSize);
      expect(new Set(drawn.offer).size).toBe(roleOfferSize);
      for (const id of drawn.offer) expect(roleIds).toContain(id);
    }
  });

  it("todos os papéis aparecem nas ofertas e podem se repetir entre jogadores", () => {
    const seen = new Set<RoleId>();
    let repeated = false;
    for (let seed = 0; seed < 200; seed++) {
      const assigned = assignRoles(seed, [{ kind: "human", profile: null }, { kind: "bot", profile: "bot_grana" }, { kind: "bot", profile: "bot_zen" }, { kind: "bot", profile: "bot_estudo" }]);
      for (const role of assigned) role.offer.forEach((id) => seen.add(id));
      const chosen = assigned.slice(1).map((role) => role.id);
      if (new Set(chosen).size < chosen.length) repeated = true;
    }
    expect([...seen].sort()).toEqual([...roleIds].sort());
    expect(repeated).toBe(true);
  });

  it("o sorteio não mexe no RNG principal: clima, eventos e objetivos iguais para a mesma semente", () => {
    const game = newGame(42);
    const withoutRoles = { ...game, players: game.players.map((player) => ({ ...player, role: { ...player.role, id: null } })) };
    expect(game.rngState).toBe(withoutRoles.rngState);
    expect(newGame(42)).toEqual(game);
    expect(game.players.map((player) => player.role.offer)).not.toEqual(newGame(43).players.map((player) => player.role.offer));
  });

  it("humano começa sem papel e escolhe um dos oferecidos; bots já escolheram", () => {
    const game = newGame(3);
    const human = me(game, 0);
    expect(human.role.id).toBeNull();
    expect(viewFor(game, 0).roleChoice).toEqual(human.role.offer);
    for (const bot of game.players.slice(1)) expect(bot.role.offer).toContain(bot.role.id);

    const outside = roleIds.find((id) => !human.role.offer.includes(id))!;
    const refused = step(game, { type: "ChooseRole", roleId: outside, by: 0 });
    expect(refused.state).toBe(game);
    expect(refused.events).toEqual([{ type: "RoleRejected", player: 0, roleId: outside, reason: "unknown_role" }]);

    const chosen = step(game, { type: "ChooseRole", roleId: human.role.offer[1], by: 0 });
    expect(chosen.events).toEqual([{ type: "RoleChosen", player: 0, roleId: human.role.offer[1] }]);
    expect(me(chosen.state, 0).role.id).toBe(human.role.offer[1]);
    expect(viewFor(chosen.state, 0).roleChoice).toBeNull();
    expect(viewFor(chosen.state, 1).players[0].role).toBe(human.role.offer[1]);

    const again = step(chosen.state, { type: "ChooseRole", roleId: human.role.offer[0], by: 0 });
    expect(again.events[0]).toMatchObject({ type: "RoleRejected", reason: "already_chosen" });
    expect(step(game, { type: "ChooseRole", roleId: human.role.offer[0], by: 1 }).events[0]).toMatchObject({ reason: "not_your_turn" });
  });

  it("a oferta dos outros não aparece na vista pública; só o papel escolhido", () => {
    const view = viewFor(newGame(3), 0);
    for (const other of view.players) expect(Object.keys(other)).not.toContain("offer");
    expect(view.players[0].role).toBeNull();
  });

  it("bots escolhem pela preferência do perfil", () => {
    expect(botRoleChoice("bot_grana", ["faz_tudo", "pe_de_meia"], 1).role).toBe("pe_de_meia");
    expect(botRoleChoice("bot_grana", ["concurseiro", "faz_tudo"], 1).role).toBe("faz_tudo");
    expect(botRoleChoice("bot_estudo", ["faz_tudo", "concurseiro"], 1).role).toBe("concurseiro");
    expect(botRoleChoice("bot_estudo", ["sossegado", "faz_tudo"], 1).role).toBe("faz_tudo");
    expect(botRoleChoice("bot_zen", ["agitador", "sossegado"], 1).role).toBe("sossegado");
    expect(botRoleChoice("bot_zen", ["pe_de_meia", "agitador"], 1).role).toBe("agitador");
    // A preferência decide sem gastar amostra.
    expect(botRoleChoice("bot_grana", ["faz_tudo", "pe_de_meia"], 99).rngState).toBe(99);
    expect(roles.bots.preference).toEqual({
      bot_grana: ["pe_de_meia", "faz_tudo"],
      bot_estudo: ["concurseiro", "faz_tudo"],
      bot_zen: ["sossegado", "agitador"],
    });
  });

  it("sem papel preferido na oferta, ou perfil fora da tabela, sorteia entre os dois", () => {
    const picks = new Set<RoleId>();
    let rng = 5;
    for (let n = 0; n < 50; n++) {
      const choice = botRoleChoice("equilibrado", ["sossegado", "agitador"], rng);
      expect(choice.rngState).not.toBe(rng);
      rng = choice.rngState;
      picks.add(choice.role);
    }
    expect([...picks].sort()).toEqual(["agitador", "sossegado"]);
    const grana = botRoleChoice("bot_grana", ["sossegado", "agitador"], 5);
    expect(["sossegado", "agitador"]).toContain(grana.role);
    expect(grana.rngState).not.toBe(5);
  });
});

describe("papéis: progresso pelas regras", () => {
  const withRole = (state: GameState, id: RoleId) => patch(state, { role: { id, offer: [id], progress: progress() } });

  it("estudar na Universidade conta um estudo", () => {
    const state = at(withRole(fresh(1), "concurseiro"), "universidade", { cash: 200 });
    const after = step(state, { type: "DoAction", placeId: "universidade", actionId: "study" }).state;
    expect(me(after).role.progress.studies).toBe(1);
    expect(rolePoints(me(after))).toBe(roleById("concurseiro")!.points);
  });

  it("turnos contam por emprego; o mínimo de turnos completa o emprego", () => {
    const need = roleById("faz_tudo")!.minShifts!;
    let state = at(withRole(fresh(1), "faz_tudo"), "fastfood", { job: { jobId: "atendente", xp: 0, promoted: false } });
    for (let n = 0; n < need - 1; n++) state = step(state, { type: "DoAction", placeId: "fastfood", actionId: "work_shift" }).state;
    expect(rolePoints(me(state))).toBe(0);
    state = step(state, { type: "DoAction", placeId: "fastfood", actionId: "work_shift" }).state;
    expect(me(state).role.progress.shifts).toEqual({ atendente: need });
    expect(rolePoints(me(state))).toBe(10);
  });

  it("opção social do evento conta; a não social não", () => {
    const social = patch(withRole(fresh(1), "agitador"), { pendingEvent: "convite_festa", cash: 100 });
    const went = step(social, { type: "ChooseEvent", eventId: "convite_festa", optionIndex: 0 }).state;
    expect(me(went).role.progress.social).toBe(1);
    const refused = step(social, { type: "ChooseEvent", eventId: "convite_festa", optionIndex: 1 }).state;
    expect(me(refused).role.progress.social).toBe(0);
  });

  it("semana tranquila conta na virada (Estresse até 20 e Felicidade 60+ depois da virada)", () => {
    const calm = endWeek(patch(withRole(fresh(1), "sossegado"), { stress: 0, happiness: 90, mealsThisWeek: 3, leisureThisWeek: 1 }, 0));
    expect(me(calm, 0).role.progress.calmWeeks).toBe(1);
    const tense = endWeek(patch(withRole(fresh(1), "sossegado"), { stress: 40, happiness: 90, mealsThisWeek: 3, leisureThisWeek: 1, hours: 0 }, 0));
    expect(me(tense, 0).role.progress.calmWeeks).toBe(0);
  });
});

describe("papéis: bots e pegadinhas", () => {
  const withRole = (state: GameState, id: RoleId, index: number) => patch(state, { role: { id, offer: [id], progress: progress() } }, index);

  it("peso extra de +3 só quando o papel não é o preferido do perfil", () => {
    const state = fresh(1);
    expect(roleBoost(me(withRole(state, "pe_de_meia", 1), 1), "bot_grana")).toBe(0);
    expect(roleBoost(me(withRole(state, "faz_tudo", 1), 1), "bot_grana")).toBe(3);
    expect(roleBoost(me(withRole(state, "concurseiro", 1), 1), "bot_estudo")).toBe(0);
    expect(roleBoost(me(withRole(state, "agitador", 1), 1), "bot_zen")).toBe(3);
    expect(roleBoost(me(withRole(state, "concurseiro", 1), 1), "equilibrado")).toBe(3);
    expect(roleBoost(me(withRole(state, "concurseiro", 1), 1), "bot_grana")).toBe(3);
    expect(roleBoost(me(patch(state, { role: { id: null, offer: [], progress: progress() } }, 1), 1), "bot_grana")).toBe(0);
  });

  it("o papel por atributo soma +3 no peso do atributo (Sossegado: Felicidade)", async () => {
    const { weightsFor } = await import("../rules");
    const base = balance.bots.profiles.bot_grana;
    const player = { ...me(withRole(fresh(1), "sossegado", 1), 1), objective: { id: "sage" as const, revealed: false, done: false } };
    expect(weightsFor(player, 1, "bot_grana")).toEqual({ ...base, happiness: base.happiness + 3 });
    const preferred = { ...player, role: { ...player.role, id: "pe_de_meia" as const } };
    expect(weightsFor(preferred, 1, "bot_grana")).toEqual(base);
  });

  it("o peso extra faz o bot do Agitador preferir a opção social", () => {
    const base = patch({ ...fresh(1), turn: 1 }, { pendingEvent: "desentendimento", cash: 100 }, 1);
    const agitator = withRole(base, "agitador", 1);
    const other = withRole(base, "faz_tudo", 1);
    expect(legalActions(agitator)).toHaveLength(2);
    expect(botChoose(agitator, "bot_grana").action).toEqual({ type: "ChooseEvent", eventId: "desentendimento", optionIndex: 0 });
    expect(roleProgressPoints(me(step(agitator, { type: "ChooseEvent", eventId: "desentendimento", optionIndex: 0 }).state, 1))).toBe(roleById("agitador")!.points);
    expect(roleProgressPoints(me(other, 1))).toBe(0);
  });

  it("Concurseiro: estudos pedidos = 1 por semana jogada, até o limite do bot (ou o teto do papel); outros papéis, 0", () => {
    const concurseiro = (studies: number) => ({ role: { id: "concurseiro" as const, offer: ["concurseiro" as const], progress: progress({ studies }) } });
    const def = roleById("concurseiro")!;
    expect(def.bot.minPerWeek).toBe(1);
    // 4 pontos por estudo, teto de 40 em 10 estudos; a regra do bot força até 6
    expect(def.points).toBe(4);
    expect(unitsToMax(def)).toBe(10);
    expect(def.bot.forceUpTo).toBe(6);
    expect(studiesWanted(concurseiro(0), 1)).toBe(1);
    expect(studiesWanted(concurseiro(0), 3)).toBe(3);
    expect(studiesWanted(concurseiro(0), 12)).toBe(def.bot.forceUpTo ?? unitsToMax(def));
    expect(studiesWanted(concurseiro(0), 12)).toBeLessThanOrEqual(unitsToMax(def));
    expect(studiesWanted({ role: { id: "faz_tudo", offer: ["faz_tudo"], progress: progress() } }, 5)).toBe(0);
  });

  it("Concurseiro: abaixo do mínimo, bot de qualquer perfil vai estudar; no mínimo, segue o score", () => {
    for (const profile of ["bot_grana", "bot_zen", "bot_estudo"]) {
      const base = patch({ ...fresh(1), turn: 1 }, { placeId: "universidade", cash: 200, hours: 40, mealsThisWeek: 3, leisureThisWeek: 1, profile }, 1);
      const behind = patch(base, { role: { id: "concurseiro", offer: ["concurseiro"], progress: progress({ studies: 0 }) } }, 1);
      expect(botChoose(behind).action, profile).toEqual({ type: "DoAction", placeId: "universidade", actionId: "study" });
      // fora da Universidade, caminha até lá
      expect(botChoose(patch(behind, { placeId: "home" }, 1)).action, profile).toMatchObject({ type: "Walk", to: "universidade" });
    }
    // Zen na semana 1 com o estudo da semana feito: a regra não força mais (o Zen sem o papel não escolhe estudar)
    const zen = patch({ ...fresh(1), turn: 1 }, { placeId: "universidade", cash: 200, hours: 40, mealsThisWeek: 3, leisureThisWeek: 1, profile: "bot_zen" }, 1);
    const done = patch(zen, { role: { id: "concurseiro", offer: ["concurseiro"], progress: progress({ studies: 1 }) } }, 1);
    const free = patch(zen, { role: { id: "sossegado", offer: ["sossegado"], progress: progress() } }, 1);
    expect(studiesWanted(me(done, 1), done.week)).toBe(1);
    expect(botChoose(free).action).not.toEqual({ type: "DoAction", placeId: "universidade", actionId: "study" });
  });

  it("no Faz-Tudo cada turno que falta já vale a sua fração para o bot", () => {
    const need = roleById("faz_tudo")!.minShifts!;
    const player = me(patch(fresh(1), { role: { id: "faz_tudo", offer: ["faz_tudo"], progress: progress({ shifts: { atendente: 1 } }) } }, 1), 1);
    expect(roleProgressPoints(player)).toBe(Math.floor(10 / need));
    expect(rolePoints(player)).toBe(0);
  });

  it("pegadinhas da Banca custam −$10 para o Agitador; 0 para os outros", () => {
    expect(pranksCostModifier(holder("agitador"))).toBe(-10);
    for (const id of roleIds.filter((id) => id !== "agitador")) expect(pranksCostModifier(holder(id))).toBe(0);
    expect(pranksCostModifier({ role: { id: null, offer: [], progress: progress() } })).toBe(0);
  });
});
