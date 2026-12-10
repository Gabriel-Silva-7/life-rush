import { describe, expect, it } from "vitest";
import { actionPreview, attributes, findOffer, offerBlocker, offers, step, turnPreview, viewFor } from "../rules";
import type { ActionPreview, GameState, Offer, PlayerState } from "../rules";
import { effectItems, extraItems, previewHoursText, previewMoneyText, requirementText, spanMoney, visibleBlocker, visibleRequirements } from "../viewkit/actionPreview";
import { describeEvent, offerBlurb, optionLabels } from "../viewkit/describe";
import { actionCost } from "../viewkit/hours";
import { at, fresh, housing, me, patch } from "./helpers";

const offer = (placeId: string, actionId: string, jobId?: string): Offer => {
  const found = findOffer(placeId, actionId, jobId);
  if (!found) throw new Error(`oferta inexistente: ${placeId}/${actionId}`);
  return found;
};

const previewAt = (state: GameState, item: Offer, from?: string): ActionPreview =>
  actionPreview(me(state), state.weather, item, from ? { from } : {});

const req = (preview: ActionPreview, id: string) => preview.requirements.find((item) => item.id === id);

/** Faz a ação de verdade (viajando antes, se preciso) e devolve o que mudou no jogador da vez. */
function realRun(state: GameState, item: Offer) {
  const before = me(state);
  let current = state;
  if (before.placeId !== item.placeId) {
    const walked = step(current, { type: "Walk", to: item.placeId });
    expect(walked.events[0].type).toBe("Walked");
    current = walked.state;
  }
  const done = step(current, {
    type: "DoAction",
    placeId: item.placeId,
    actionId: item.actionId,
    ...(item.kind === "apply" && item.job ? { params: { jobId: item.job } } : {}),
  });
  expect(done.events[0].type).toBe("ActionDone");
  const after = me(done.state);
  return {
    hours: before.hours - after.hours,
    money: after.cash - before.cash,
    health: after.health - before.health,
    education: after.education - before.education,
    happiness: after.happiness - before.happiness,
    stress: after.stress - before.stress,
    fridge: after.fridge - before.fridge,
  };
}

function predicted(preview: ActionPreview) {
  const delta = (attribute: string) => preview.attributes.find((change) => change.attribute === attribute)?.delta.min ?? 0;
  expect(preview.money.min).toBe(preview.money.max);
  return {
    hours: preview.totalHours,
    money: preview.money.min,
    health: delta("health"),
    education: delta("education"),
    happiness: delta("happiness"),
    stress: delta("stress"),
    fridge: preview.fridge,
  };
}

describe("prévia: ação de lugar (praça, academia)", () => {
  it("cumprida, sem caminhada: horas, dinheiro, efeitos e requisitos só de horas", () => {
    const state = at(fresh(1), "parque");
    const preview = previewAt(state, offer("parque", "walk_park"));
    expect(preview).toMatchObject({ walkHours: 0, actionHours: 1, totalHours: 1, price: 0, money: { min: 0, max: 0 }, leisure: true, blocker: null, trip: null });
    expect(preview.attributes.map((change) => [change.attribute, change.delta.min])).toEqual([
      ["health", 1],
      ["happiness", 2],
      ["stress", -4],
    ]);
    expect(preview.requirements).toEqual([{ id: "hours", ok: true, reason: "insufficient_hours", need: 1, have: me(state).hours }]);
  });

  it("com caminhada: a viagem entra nas horas e o requisito de horas é o total", () => {
    const state = at(fresh(1), "home");
    const preview = previewAt(state, offer("academia", "train"));
    expect(preview.walkHours).toBeGreaterThan(0);
    expect(preview.trip?.mode).toBe("foot");
    expect(preview.totalHours).toBe(preview.walkHours + 2);
    expect(req(preview, "hours")).toMatchObject({ ok: true, need: preview.totalHours });
    expect(previewHoursText(preview)).toBe("leva um tempo · caminhada + ação");
  });

  it("não cumprida por tempo: as regras sabem, mas o jogador não vê o requisito (descobre tentando)", () => {
    const state = at(fresh(1), "home", {}, 3);
    const preview = previewAt(state, offer("academia", "train"));
    expect(preview.blocker).toMatchObject({ id: "hours", ok: false, reason: "insufficient_hours", have: 3 });
    expect(visibleBlocker(preview)).toBeNull();
    expect(visibleRequirements(preview).some((item) => item.id === "hours")).toBe(false);
    expect(requirementText(preview.blocker!, offer("academia", "train"), viewFor(state, 0))).toBe("Não dá mais tempo esta semana");
  });

  it("ganho reduzido perto do máximo: a prévia mostra o que entra de fato", () => {
    const state = at(fresh(1), "academia", { health: 90 });
    const preview = previewAt(state, offer("academia", "train"));
    const health = preview.attributes.find((change) => change.attribute === "health")!;
    expect(health).toMatchObject({ nominal: 5, delta: { min: 2, max: 2 } });
    expect(effectItems(preview).find((item) => item.attribute === "health")?.text).toBe("▲ +2 Saúde (reduzido)");
  });
});

describe("prévia: vaga de emprego", () => {
  it("vaga sem exigência: requisito cumprido com o texto da vaga", () => {
    const state = at(fresh(1), "agencia");
    const item = offer("agencia", "apply_job", "atendente");
    const preview = previewAt(state, item);
    expect(preview.blocker).toBeNull();
    expect(preview.jobId).toBe("atendente");
    expect(req(preview, "education")).toMatchObject({ ok: true, need: 0 });
    expect(requirementText(req(preview, "education")!, item, viewFor(state, 0))).toBe("Sem exigência: qualquer pessoa pode se candidatar");
  });

  it("educação abaixo do mínimo: ❌ com o que falta, e é o primeiro motivo", () => {
    const state = at(fresh(1), "agencia", { education: 12 });
    const item = offer("agencia", "apply_job", "instrutor");
    const preview = previewAt(state, item);
    expect(preview.blocker).toMatchObject({ id: "education", ok: false, reason: "education_required", need: 20, have: 12 });
    expect(requirementText(preview.blocker!, item, viewFor(state, 0))).toBe("Falta: Educação 20 (você tem 12, faltam 8)");
  });

  it("de outro lugar: soma a caminhada até a Agência", () => {
    const state = at(fresh(1), "home");
    const preview = previewAt(state, offer("agencia", "apply_job", "atendente"));
    expect(preview.walkHours).toBeGreaterThan(0);
    expect(preview.totalHours).toBe(preview.walkHours + 1);
  });

  it("turno: sem o emprego falta o emprego; com ele, renda e promoção prevista", () => {
    const item = offer("fastfood", "work_shift");
    const none = previewAt(at(fresh(1), "fastfood"), item);
    expect(none.blocker).toMatchObject({ id: "job", reason: "no_job" });
    expect(none.income).toBe(0);
    const working = previewAt(at(fresh(1), "fastfood", { job: { jobId: "atendente", xp: 5, promoted: false } }), item);
    expect(working).toMatchObject({ blocker: null, income: 36, money: { min: 36, max: 36 }, promotes: true });
    expect(previewMoneyText(working)).toBe("ganha +$36");
  });
});

describe("prévia: compras (loja de móveis, mercado, transporte)", () => {
  it("geladeira: preço e requisito de dinheiro cumprido", () => {
    const state = at(fresh(1), "shopping");
    const preview = previewAt(state, offer("shopping", "buy_fridge"));
    expect(preview).toMatchObject({ price: 90, money: { min: -90, max: -90 }, blocker: null });
    expect(req(preview, "money")).toMatchObject({ ok: true, need: 90, have: 120 });
    expect(previewMoneyText(preview)).toBe("paga $90");
  });

  it("geladeira já comprada: “já tem” é o primeiro motivo", () => {
    const state = at(fresh(1), "shopping", { equipment: { fridge: true, bed: false, luxuryBed: false } });
    expect(previewAt(state, offer("shopping", "buy_fridge")).blocker).toMatchObject({ id: "notOwned", reason: "already_owned" });
  });

  it("cesta sem geladeira e sem dinheiro: os dois ❌, a geladeira primeiro (como nas regras)", () => {
    const state = at(fresh(1), "mercado", { cash: 5 });
    const preview = previewAt(state, offer("mercado", "buy_food"));
    expect(preview.requirements.filter((item) => !item.ok).map((item) => item.id)).toEqual(["fridge", "money"]);
    expect(preview.blocker?.reason).toBe("no_fridge");
    expect(preview.fridge).toBe(4);
  });

  it("de casa até a Revenda: caminhada + compra do carro", () => {
    const state = at(fresh(1), "home", { cash: 300 });
    const preview = previewAt(state, offer("revenda", "buy_car"));
    expect(preview.walkHours).toBeGreaterThan(0);
    expect(preview).toMatchObject({ price: 240, actionHours: 1, blocker: null });
  });

  it("bilhete do ônibus: sem horas, só a tarifa", () => {
    const preview = previewAt(at(fresh(1), "terminal"), offer("terminal", "buy_ticket"));
    expect(preview.totalHours).toBe(0);
    expect(req(preview, "hours")).toBeUndefined();
    expect(previewHoursText(preview)).toBe("sem gastar tempo");
  });
});

describe("prévia: curso (estudar)", () => {
  it("com dinheiro e horas: educação sobe, estresse sobe", () => {
    const preview = previewAt(at(fresh(1), "universidade"), offer("universidade", "study"));
    expect(preview.blocker).toBeNull();
    expect(effectItems(preview).map((item) => item.text)).toEqual(["▲ +4 Educação", "▲ +4 Estresse"]);
    expect(effectItems(preview).map((item) => item.tone)).toEqual(["good", "bad"]);
  });

  it("sem dinheiro: ❌ com o valor que falta; vindo de casa, a caminhada entra no tempo", () => {
    const state = at(fresh(1), "home", { cash: 5, bank: 40 });
    const item = offer("universidade", "study");
    const preview = previewAt(state, item);
    expect(preview.walkHours).toBeGreaterThan(0);
    expect(preview.blocker).toMatchObject({ id: "money", need: 10, have: 5 });
    expect(requirementText(preview.blocker!, item, viewFor(state, 0))).toBe("Falta: $10 em mão (você tem $5, faltam $5; há $40 no banco)");
  });
});

describe("resultado sorteado: faixa", () => {
  it("nenhuma ação do catálogo é sorteada hoje: toda prévia sai com um número só", () => {
    const state = at(fresh(1), "home", { cash: 500 });
    for (const item of offers) {
      const preview = previewAt(state, item);
      expect(preview.random).toBe(false);
      expect(preview.money.min).toBe(preview.money.max);
      for (const change of preview.attributes) expect(change.delta.min).toBe(change.delta.max);
    }
  });

  it("uma faixa vira “ganha de $0 a $60” (dinheiro) e seta com “de … a …” (atributo)", () => {
    expect(previewMoneyText({ money: { min: 0, max: 60 } })).toBe("ganha de $0 a $60");
    expect(previewMoneyText({ money: { min: -40, max: -10 } })).toBe("paga de $10 a $40");
    expect(previewMoneyText({ money: { min: -10, max: 20 } })).toBe("de −$10 a +$20");
    expect(spanMoney({ min: 0, max: 60 })).toBe("de $0 a $60");
    const [item] = effectItems({ attributes: [{ attribute: "happiness", delta: { min: 0, max: 4 }, nominal: 4 }] });
    expect(item.text).toBe("▲ de 0 a +4 Felicidade");
    expect(item.spoken).toBe("Felicidade sobe de 0 a 4");
  });
});

describe("a prévia é a regra: mesmo motivo que `offerBlocker`", () => {
  const variants: Partial<PlayerState>[] = [
    {},
    { cash: 0 },
    { hours: 0 },
    { hours: 1, cash: 10 },
    { education: 50, cash: 999 },
    { debt: 200, cash: 400 },
    { equipment: { fridge: true, bed: true, luxuryBed: true }, fridge: 14, cash: 999 },
    { equipment: { fridge: true, bed: false, luxuryBed: false }, fridge: 0 },
    { housing: housing("nice", 4), equipment: { fridge: true, bed: false, luxuryBed: true }, fridge: 3 },
    { job: { jobId: "atendente", xp: 5, promoted: false } },
    { transport: { car: true, ticket: true, pass: 2 }, cash: 999 },
    { transport: { car: false, ticket: false, pass: 1 }, cash: 999 },
    { restBonus: { level: "simple", charges: 2 } },
    // aluguel, despejo e rede de segurança
    { housing: housing("couch", 1), cash: 200 },
    { housing: housing("couch", 1), cash: 20 },
    { housing: housing("couch", 1, { rentPaid: true }), cash: 200 },
    { housing: housing("nice", 1), debt: 200, cash: 500 },
    { housing: housing("couch", 2, { rentArrears: 88, evicted: true, homeless: true }), debt: 88, cash: 50, equipment: { fridge: true, bed: true, luxuryBed: false }, fridge: 4 },
    { housing: housing("couch", 3, { rentArrears: 88, evictionNotice: 1 }), debt: 88, cash: 0 },
    { gigsThisWeek: 1, renegotiations: 1, debt: 40 },
  ];

  it("no lugar da ação, o primeiro ❌ é exatamente a recusa das regras (todas as ofertas × vários estados)", () => {
    let checked = 0;
    for (const fields of variants) {
      for (const item of offers) {
        const state = at(fresh(1), item.placeId, fields, fields.hours ?? me(fresh(1)).hours);
        const preview = previewAt(state, item);
        expect(preview.blocker?.reason ?? null, `${item.placeId}/${item.actionId}/${item.job ?? ""} ${JSON.stringify(fields)}`).toBe(
          offerBlocker(me(state), item),
        );
        checked++;
      }
    }
    expect(checked).toBe(variants.length * offers.length);
  });

  it("o relógio usa a mesma conta (`actionCost` = horas da prévia)", () => {
    const state = at(fresh(1), "home", { restBonus: { level: "simple", charges: 1 } });
    for (const item of offers) {
      const preview = previewAt(state, item);
      expect(actionCost(viewFor(state, 0), item)).toMatchObject({ walk: preview.walkHours, action: preview.actionHours, total: preview.totalHours });
    }
  });
});

describe("prévia × resultado real (horas, dinheiro e atributos batem)", () => {
  const rich: Partial<PlayerState> = {
    cash: 500,
    equipment: { fridge: true, bed: true, luxuryBed: false },
    fridge: 4,
    job: { jobId: "atendente", xp: 5, promoted: false },
  };
  const sample: [string, string, string?][] = [
    ["parque", "walk_park"],
    ["academia", "train"],
    ["universidade", "study"],
    ["centro_cultural", "culture"],
    ["fastfood", "eat_fast"],
    ["fastfood", "work_shift"],
    ["mercado", "buy_food"],
    ["mercado", "buy_food_small"],
    ["home", "cook"],
    ["home", "rest"],
    ["shopping", "buy_luxury_bed"],
    ["revenda", "buy_car"],
    ["terminal", "buy_pass"],
    ["agencia", "apply_job", "repositor"],
    ["cobertura", "move_nice"],
  ];

  it.each(sample)("%s/%s no próprio lugar", (placeId, actionId, jobId) => {
    const item = offer(placeId, actionId, jobId);
    const state = at(fresh(1), placeId, rich);
    expect(realRun(state, item)).toEqual(predicted(previewAt(state, item)));
  });

  it.each(sample.filter(([placeId]) => placeId !== "home"))("%s/%s vindo de casa (caminhada + ação)", (placeId, actionId, jobId) => {
    const item = offer(placeId, actionId, jobId);
    const state = at(fresh(1), "home", rich);
    const preview = previewAt(state, item);
    expect(preview.walkHours + preview.actionHours).toBe(preview.totalHours);
    expect(realRun(state, item)).toEqual(predicted(preview));
  });

  it("com bônus de sono: a caminhada gasta a carga e a ação usa o que sobra, como na regra", () => {
    const item = offer("universidade", "study");
    const state = at(fresh(1), "home", { cash: 100, restBonus: { level: "simple", charges: 1 } });
    const preview = previewAt(state, item);
    expect(preview.trip?.sleepSaved).toBeGreaterThan(0);
    expect(preview.sleepSaved).toBe(0);
    expect(realRun(state, item)).toEqual(predicted(preview));
  });

  it("com chuva: a hora a mais da caminhada aparece e bate com a regra", () => {
    const item = offer("academia", "train");
    const state = { ...at(fresh(1), "home"), weather: "rain" as const };
    const preview = previewAt(state, item);
    expect(preview.trip?.weatherHours).toBe(1);
    expect(realRun(state, item)).toEqual(predicted(preview));
  });
});

describe("hot-seat: a prévia é do jogador da vez", () => {
  it("`turnPreview` lê o jogador de `state.turn`, não o primeiro", () => {
    const base = at(fresh(1), "universidade", { cash: 0 });
    const second = patch({ ...base, turn: 1 }, { placeId: "universidade", cash: 200 }, 1);
    expect(turnPreview(base, "universidade", "study")?.blocker?.reason).toBe("insufficient_money");
    expect(turnPreview(second, "universidade", "study")?.blocker).toBeNull();
    expect(turnPreview(second, "universidade", "inexistente")).toBeNull();
  });

  it("não muda o estado", () => {
    const state = at(fresh(1), "home");
    const snapshot = JSON.stringify(state);
    for (const item of offers) previewAt(state, item);
    expect(JSON.stringify(state)).toBe(snapshot);
    for (const attribute of attributes) expect(typeof me(state)[attribute]).toBe("number");
  });
});

describe("prévia das ações de aluguel e da rede de segurança", () => {
  const preview = (placeId: string, actionId: string, fields: Partial<PlayerState>) =>
    previewAt(at(fresh(1), placeId, fields, fields.hours ?? me(fresh(1)).hours), offer(placeId, actionId));

  it("Pagar aluguel: 1 h, o aluguel da moradia sai da mão; fora da semana ou já pago diz por quê", () => {
    const due = preview("home", "pay_rent", { housing: housing("couch", 1), cash: 200 });
    expect(due).toMatchObject({ actionHours: 1, totalHours: 1, price: 80, money: { min: -80, max: -80 }, blocker: null });
    const early = preview("home", "pay_rent", { housing: housing("couch", 3) });
    expect(early.blocker).toMatchObject({ id: "rentDue", reason: "rent_not_due", have: 3 });
    expect(requirementText(early.blocker!, offer("home", "pay_rent"), viewFor(at(fresh(1), "home", { housing: housing("couch", 3) }), 0))).toBe("Falta: semana do vencimento (faltam 3 semanas)");
    expect(preview("home", "pay_rent", { housing: housing("couch", 1, { rentPaid: true }) }).blocker).toMatchObject({ id: "rentDue", reason: "rent_paid" });
    expect(preview("home", "pay_rent", { housing: housing("couch", 1), cash: 30 }).blocker).toMatchObject({ id: "money", need: 80, have: 30 });
    expect(preview("cobertura", "pay_rent", { housing: housing("nice", 1), cash: 500 }).price).toBe(400);
  });

  it("Descansar na praça: 2 h, grátis, Saúde +1 e Estresse −3", () => {
    const rest = preview("parque", "rest_park", { health: 50, stress: 40 });
    expect(rest).toMatchObject({ actionHours: 2, price: 0, money: { min: 0, max: 0 }, blocker: null });
    expect(rest.attributes.map((change) => [change.attribute, change.delta.min])).toEqual([["health", 1], ["stress", -3]]);
  });

  it("Bico na feira: 2 h, +$15, Estresse +2; feito na semana, diz que vale uma vez", () => {
    const gig = preview("mercado", "odd_job", { stress: 20 });
    expect(gig).toMatchObject({ actionHours: 2, price: 0, income: 15, money: { min: 15, max: 15 }, blocker: null });
    expect(gig.attributes.map((change) => [change.attribute, change.delta.min])).toEqual([["stress", 2]]);
    const used = preview("mercado", "odd_job", { gigsThisWeek: 1 });
    expect(used.blocker).toMatchObject({ id: "weekly", reason: "weekly_limit" });
    expect(requirementText(used.blocker!, offer("mercado", "odd_job"), viewFor(at(fresh(1), "mercado", { gigsThisWeek: 1 }), 0))).toBe("Falta: a próxima semana (vale uma vez por semana)");
  });

  it("Renegociar dívida: 1 h, grátis; sem dívida ou já usada diz por quê", () => {
    expect(preview("banco", "renegotiate", { debt: 80 })).toMatchObject({ actionHours: 1, price: 0, money: { min: 0, max: 0 }, blocker: null });
    expect(preview("banco", "renegotiate", { debt: 0 }).blocker).toMatchObject({ id: "hasDebt", reason: "no_debt" });
    const used = preview("banco", "renegotiate", { debt: 80, renegotiations: 1 });
    expect(used.blocker).toMatchObject({ id: "renegotiation", reason: "already_renegotiated" });
    expect(requirementText(used.blocker!, offer("banco", "renegotiate"), viewFor(at(fresh(1), "banco", { debt: 80, renegotiations: 1 }), 0))).toBe(
      "Falta: renegociação ainda não usada (vale uma vez por partida)",
    );
  });

  it("de longe: a caminhada entra nas horas (ir à praça descansar)", () => {
    const far = previewAt(at(fresh(1), "home"), offer("parque", "rest_park"));
    expect(far.walkHours).toBeGreaterThan(0);
    expect(far.totalHours).toBe(far.walkHours + 2);
  });

  it("sem-teto em casa: falta uma casa; despejado: a geladeira está bloqueada", () => {
    const homeless = { housing: housing("couch", 2, { rentArrears: 88, evicted: true, homeless: true }), debt: 88, equipment: { fridge: true, bed: true, luxuryBed: false }, fridge: 4 };
    const rest = preview("home", "rest", homeless);
    expect(rest.blocker).toMatchObject({ id: "resident", reason: "not_resident" });
    expect(requirementText(rest.blocker!, offer("home", "rest"), viewFor(at(fresh(1), "home", homeless), 0))).toBe("Falta: uma casa (quite o aluguel atrasado no Banco)");
    const basket = preview("mercado", "buy_food", { ...homeless, cash: 100 });
    expect(basket.blocker).toMatchObject({ id: "fridge", reason: "no_fridge" });
    expect(requirementText(basket.blocker!, offer("mercado", "buy_food"), viewFor(at(fresh(1), "mercado", homeless), 0))).toBe("Falta: quitar o aluguel atrasado (a geladeira está bloqueada)");
  });
});

describe("textos com os números da regra (promoção, turno, evento)", () => {
  const instrutor = { job: { jobId: "instrutor", xp: 5, promoted: false }, education: 60 };

  it("prévia do turno que promove: “$48 → $60 por turno” (Instrutor, $12/h; 12 × 125 / 100 = $15/h; turno de 4 h)", () => {
    const state = at(fresh(1), "academia", instrutor);
    const preview = previewAt(state, offer("academia", "work_shift"));
    expect(preview.promotion).toEqual({ before: 48, after: 60 });
    expect(extraItems(preview)).toContain("este turno dá a promoção: $48 → $60 por turno");
  });

  it("depois do turno: o texto da promoção traz o pagamento novo, não “25%”", () => {
    const state = at(fresh(1), "academia", instrutor);
    const done = step(state, { type: "DoAction", placeId: "academia", actionId: "work_shift" });
    const text = describeEvent(done.events[0], viewFor(done.state, 0));
    expect(text).toContain("Promoção! Pagamento do turno: $48 → $60 por turno.");
    expect(text).not.toContain("25%");
  });

  it("linha do turno: o pagamento de agora e o de depois da promoção, pela mesma conta (sem horas)", () => {
    const work = offer("centro_cultural", "work_shift");
    expect(offerBlurb(work, { job: { jobId: "produtor", xp: 0, promoted: false } })).toBe("Um turno como Produtor paga $60. Promoção depois de 6 turnos: $72 por turno.");
    expect(offerBlurb(work, { job: { jobId: "produtor", xp: 6, promoted: true } })).toBe("Um turno como Produtor paga $72 (já promovido).");
    expect(offerBlurb(work, { job: { jobId: "produtor", xp: 0, promoted: false } })).not.toMatch(/\d h\b|\/h/);
    expect(offerBlurb(work, { job: null })).toBe(work.blurb);
  });

  it("opção de evento na faixa alta: o rótulo mostra o ganho reduzido que a regra aplica", () => {
    const option = { label: "Ir", hours: -4, money: -15, effects: { happiness: 6, stress: -4 }, leisure: 1 };
    const high = me(at(fresh(1), "home", { happiness: 80 }));
    expect(optionLabels(option, high)).toEqual(["perde parte da semana", "−$15", "+3 Felicidade (reduzido)", "−4 Estresse", "conta como lazer"]);
    expect(optionLabels(option, { ...high, happiness: 100 })).toContain("Felicidade já no limite");
    expect(optionLabels(option)).toContain("+6 Felicidade");
  });
});
