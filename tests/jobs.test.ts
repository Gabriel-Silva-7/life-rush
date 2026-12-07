import { describe, expect, it } from "vitest";
import map from "../content/map.json";
import { destinationsFor } from "../viewkit";
import { hiredText, inPlace, jobListing, jobSwitch } from "../viewkit/jobs";
import { requirementText } from "../viewkit/actionPreview";
import { goThere } from "../viewkit/travel";
import { townLabelOf } from "../viewkit/town";
import { menuSections, venueById, visibleOffers } from "../viewkit/venues";
import { actionPreview, findOffer, jobById, jobLostBy, jobs, offersAt, places, shiftHours, step, viewFor } from "../rules";
import { at, fresh, me, patch } from "./helpers";

const atendente = jobById("atendente")!;
const instrutor = jobById("instrutor")!;
const placeName = (id: string) => places.find((place) => place.id === id)!.label;

describe("o que se perde ao trocar de emprego", () => {
  const apply = (job: string) => ({ kind: "apply" as const, job });
  const current = { jobId: "atendente", xp: 3, promoted: false };

  it("candidatar-se a outra vaga larga o emprego de hoje; o resto não perde nada", () => {
    expect(jobLostBy(current, apply("repositor"))).toBe(current);
    expect(jobLostBy(current, apply("atendente"))).toBeNull(); // a mesma vaga é recusada, nada se perde
    expect(jobLostBy(null, apply("repositor"))).toBeNull(); // primeiro emprego
    expect(jobLostBy(current, { kind: "work", job: "atendente" })).toBeNull();
    expect(jobLostBy(current, { kind: "action" })).toBeNull();
  });

  it("a regra do motor segue a mesma: trocar zera o xp e a promoção, e a função concorda com o resultado", () => {
    const worker = { jobId: "atendente", xp: 5, promoted: true };
    const state = at(fresh(1), "agencia", { job: worker, education: 90 });
    const offer = findOffer("agencia", "apply_job", "repositor")!;
    expect(jobLostBy(me(state).job, offer)).toEqual(worker);
    const next = step(state, { type: "DoAction", placeId: "agencia", actionId: "apply_job", params: { jobId: "repositor" } }).state;
    expect(me(next).job).toEqual({ jobId: "repositor", xp: 0, promoted: false });
  });

  it("o aviso nomeia o emprego atual e diz o que se perde; promovido, avisa do aumento", () => {
    const offer = findOffer("agencia", "apply_job", "repositor")!;
    expect(jobSwitch(current, offer)?.warning).toBe("Você vai largar o emprego de Atendente e perder o progresso para a promoção. Continuar?");
    expect(jobSwitch({ ...current, promoted: true }, offer)?.warning).toBe(
      "Você vai largar o emprego de Atendente e perder o progresso para a promoção. O aumento da promoção também se perde. Continuar?",
    );
    expect(jobSwitch(null, offer)).toBeNull();
    expect(jobSwitch(current, findOffer("agencia", "apply_job", "atendente")!)).toBeNull();
    expect(jobSwitch(current, findOffer("fastfood", "work_shift")!)).toBeNull();
  });
});

describe("a vaga mostra onde fica e quanto paga", () => {
  it("formato: cargo · lugar · salário por hora · turno", () => {
    expect(jobListing(atendente)).toBe(`Atendente · Lanchonete · $${atendente.wage}/h · turno de ${shiftHours} h`);
    expect(jobListing(atendente, townLabelOf)).toBe("Atendente · Lanchonete · $5/h · turno de 6 h");
  });

  it("o lugar e os números de toda vaga vêm dos dados, não de texto escrito à mão", () => {
    for (const job of jobs) {
      expect(jobListing(job)).toBe(`${job.label} · ${placeName(job.placeId)} · $${job.wage}/h · turno de ${shiftHours} h`);
      expect(jobListing(job, townLabelOf)).toContain(townLabelOf(job.placeId));
    }
  });

  it("o artigo do lugar vem dos dados e cobre todo lugar de trabalho", () => {
    expect(inPlace("fastfood", townLabelOf)).toBe("na Lanchonete");
    expect(inPlace("mercado", townLabelOf)).toBe("no Mercado");
    expect(inPlace("cinema")).toBe("em Cinema"); // sem artigo nos dados: forma neutra
    for (const job of jobs) expect(venueById[job.placeId].article, job.placeId).toMatch(/^[ao]$/);
  });

  it("a Lanchonete tem o mesmo nome nas regras e na cena, e o menu não promete o que não existe", () => {
    expect(map.places.find((place) => place.id === "fastfood")?.label).toBe("Lanchonete");
    expect(townLabelOf("fastfood")).toBe("Lanchonete");
    expect(venueById.agencia).not.toHaveProperty("future");
    expect(venueById.fastfood).not.toHaveProperty("future");
  });
});

describe("requisitos da vaga (pela prévia da ação)", () => {
  const education = (have: number, jobId: string) => {
    const offer = findOffer("agencia", "apply_job", jobId)!;
    const state = at(fresh(1), "agencia", { education: have });
    const item = actionPreview(me(state), state.weather, offer).requirements.find((entry) => entry.id === "education")!;
    return { ...item, text: requirementText(item, offer, viewFor(state, 0)) };
  };

  it("cumprido: mostra a exigência e o que o jogador tem", () => {
    expect(education(35, "instrutor")).toMatchObject({ ok: true, text: `Educação ${instrutor.minEducation} (você tem 35)` });
    expect(education(instrutor.minEducation, "instrutor").ok).toBe(true);
  });

  it("faltando: diz exatamente quanto falta, com os números reais da vaga", () => {
    expect(education(12, "instrutor")).toMatchObject({
      ok: false,
      text: `Falta: Educação ${instrutor.minEducation} (você tem 12, faltam ${instrutor.minEducation - 12})`,
    });
  });

  it("vaga sem exigência diz isso e conta como cumprida", () => {
    const req = education(0, atendente.id);
    expect(req).toMatchObject({ ok: true, need: 0 });
    expect(req.text).toMatch(/Sem exigência/);
  });

  it("a oferta bloqueada concorda com o requisito não cumprido", () => {
    const state = at(fresh(1), "agencia", { education: 5 });
    for (const job of jobs) {
      const req = education(5, job.id);
      const blocked = step(state, { type: "DoAction", placeId: "agencia", actionId: "apply_job", params: { jobId: job.id } }).events[0];
      expect(blocked.type === "ActionRejected" && blocked.reason === "education_required", job.id).toBe(!req.ok);
    }
  });
});

describe("contratação", () => {
  it("a frase diz o cargo e onde trabalhar, com o nome atual do lugar", () => {
    expect(hiredText(atendente, townLabelOf)).toEqual({ lead: "Contratado como Atendente!", where: "Trabalhe na Lanchonete." });
    expect(hiredText(jobById("repositor")!, townLabelOf)).toEqual({ lead: "Contratado como Repositor!", where: "Trabalhe no Mercado." });
  });

  it("“Ir pra lá” usa a mesma cotação da viagem: só a pé mostra as horas; com carro, abre a escolha", () => {
    const state = viewFor(at(fresh(1), "agencia"), 0);
    const trip = destinationsFor(state).find((destination) => destination.place.id === "fastfood")?.trip;
    const foot = trip!.options[0].quote.hours;
    expect(goThere(trip, "Lanchonete")).toEqual({
      chooses: false,
      blocked: null,
      text: `Ir pra lá · ${foot} h`,
      label: `Ir pra lá, Lanchonete, a pé, ${foot} horas`,
    });

    const car = viewFor(at(fresh(1), "agencia", { transport: { car: true, ticket: false, pass: 0 } }), 0);
    const carTrip = destinationsFor(car).find((destination) => destination.place.id === "fastfood")?.trip;
    expect(carTrip?.alternatives).toBe(true);
    expect(goThere(carTrip, "Lanchonete")).toMatchObject({ chooses: true, text: "Ir pra lá · escolher como ir" });
  });

  it("sem horas para ir a pé, o botão diz por quê; sem destino (já está lá), não há botão", () => {
    const state = viewFor(at(fresh(1), "agencia", {}, 1), 0);
    const trip = destinationsFor(state).find((destination) => destination.place.id === "fastfood")?.trip;
    const result = goThere(trip, "Lanchonete");
    expect(result?.blocked).toMatch(/Faltam \d+ h/);
    expect(goThere(undefined, "Lanchonete")).toBeNull();
  });
});

describe("menu do lugar separa trabalho do resto", () => {
  const view = (job: { jobId: string; xp: number; promoted: boolean } | null) => viewFor(patch(at(fresh(1), "fastfood"), { job }), 0);

  it("a Lanchonete tem as duas coisas: “Trabalho” e “Comer”, cada oferta numa só seção", () => {
    const state = view(null);
    const sections = menuSections("fastfood", visibleOffers(state, "fastfood"), null);
    expect(sections.map((section) => section.title).sort()).toEqual(["Comer", "Trabalho"]);
    const work = sections.find((section) => section.id === "work")!;
    const eat = sections.find((section) => section.id === "actions")!;
    expect(work.offers.map((offer) => offer.actionId)).toEqual(["work_shift"]);
    expect(eat.offers.map((offer) => offer.actionId)).toEqual(["eat_fast"]);
  });

  it("quem trabalha ali vê o trabalho primeiro; os outros, a refeição", () => {
    const list = visibleOffers(view(null), "fastfood");
    expect(menuSections("fastfood", list, null)[0].id).toBe("actions");
    expect(menuSections("fastfood", list, "atendente")[0].id).toBe("work");
    expect(menuSections("fastfood", list, "repositor")[0].id).toBe("actions");
  });

  it("lugar com uma coisa só (Agência) fica numa lista sem título", () => {
    const list = offersAt("agencia");
    expect(menuSections("agencia", list, null)).toEqual([{ id: "all", title: null, offers: list }]);
  });
});
