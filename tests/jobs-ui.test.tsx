// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { jobs, shiftHours } from "../rules";
import type { JobState, PlayerState } from "../rules";
import { townLabelOf } from "../viewkit/town";
import { at, fresh } from "./helpers";
import { passWeekEffects, weekLeft } from "./ui";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 30_000 });
beforeAll(async () => { await import("../views/town/TownView"); }, 60_000);

const hours = () => weekLeft();
const dialog = () => screen.getByRole("dialog");
const menuTitle = () => within(dialog()).getByRole("heading", { level: 3 }).textContent;
const offerCard = (job: string) => dialog().querySelector<HTMLElement>(`.pm-offer[data-action="apply_job"][data-job="${job}"]`)!;
const applyButton = (job: string) => within(offerCard(job)).getByRole("button", { name: /^Candidatar-se/ });
/** Abre a prévia da vaga pelo botão “i” e devolve a linha de educação. */
async function educationLine(user: ReturnType<typeof userEvent.setup>, job: string) {
  await user.click(within(offerCard(job)).getByRole("button", { name: /^Prévia:/ }));
  return offerCard(job).querySelector<HTMLElement>('.ap-req[data-req="education"]')!;
}
const chooser = () => screen.queryByRole("group", { name: /^Como ir para/ });

/** Abre o jogo já na Agência (menu aberto), com campos do jogador. */
async function inAgency(fields: Partial<PlayerState> = {}) {
  const user = userEvent.setup();
  render(<App search="" seed={1} initialState={at(fresh(1), "agencia", fields)} animate={false} />);
  // O mapa (carregado sob demanda) já está na tela, como para quem joga.
  await screen.findByRole("button", { name: /^Agência de empregos, / }, { timeout: 10_000 });
  await user.click(await screen.findByRole("button", { name: "Menu de Agência de empregos" }, { timeout: 10_000 }));
  return user;
}

describe("vagas da Agência", () => {
  it("organiza todas as vagas por nível, com lugar e salário descritos no botão", async () => {
    await inAgency();
    expect(menuTitle()).toBe("Agência de empregos");
    const board = within(dialog()).getByRole("group", { name: "Vagas por degrau" });
    expect(within(board).getAllByRole("group").map((group) => group.querySelector("h5")?.textContent))
      .toEqual(["Degrau 1", "Degrau 2", "Degrau 3"]);
    for (const job of jobs) {
      const level = within(board).getByRole("group", { name: `Degrau ${job.level}` });
      expect(within(level).getByRole("heading", { name: job.label, level: 6 })).toBeTruthy();
      const described = applyButton(job.id).getAttribute("aria-describedby")!.split(" ");
      const spoken = described.map((id) => document.getElementById(id)?.textContent).join(" ");
      expect(spoken).toContain(townLabelOf(job.placeId));
      expect(offerCard(job.id).querySelector(".pm-job-pay")?.textContent).toBe(`$${job.wage * shiftHours} por turno · $${job.wage}/h`);
      expect(spoken).toContain(`$${job.wage * shiftHours} por turno · $${job.wage}/h`);
    }
  });

  it("mostra requisitos em todos os degraus antes de abrir a prévia", async () => {
    await inAgency({ education: 25 });
    const requirement = (job: string) => within(offerCard(job)).getByRole("list", { name: "Requisitos da vaga" });
    expect(requirement("atendente").textContent).toBe("Educação sem mínimo");
    expect(requirement("instrutor").textContent).toBe("Cumprido: Educação 20 (você tem 25)");
    expect(requirement("monitor").textContent).toBe("Falta: Educação 30 (você tem 25, faltam 5)");
    expect(requirement("produtor").textContent).toBe("Falta: Educação 40 (você tem 25, faltam 15)");
    expect(dialog().querySelector(".pm-preview")).toBeNull();
  });

  it("percorre as vagas em ordem de degrau e permite candidatura pelo teclado", async () => {
    const user = await inAgency();
    const seen: string[] = [];
    for (let i = 0; i < 16; i++) {
      await user.tab();
      const control = document.activeElement;
      const card = control?.closest<HTMLElement>(".pm-job");
      if (card?.dataset.job && control?.matches(".pm-do")) seen.push(card.dataset.job);
      if (seen.length === jobs.length) break;
    }
    expect(seen).toEqual(jobs.map((job) => job.id));
    expect(document.activeElement).toBe(applyButton("produtor"));
    await user.keyboard("{Enter}");
    expect(hours()).toBe("30 h");
    applyButton("atendente").focus();
    await user.keyboard("{Enter}");
    expect(within(dialog()).getByRole("status").textContent).toMatch(/Contratado como Atendente/);
  });

  it("requisito cumprido ou faltando: ícone e texto (não só cor), com o que falta dito por extenso", async () => {
    const user = await inAgency({ education: 12 });
    const ok = await educationLine(user, "atendente");
    expect(ok.dataset.ok).toBe("true");
    expect(ok.querySelector(".ap-req-mark")?.textContent).toBe("✅");
    expect(ok.textContent).toMatch(/Cumprido: .*Sem exigência/);

    const missing = await educationLine(user, "instrutor");
    expect(missing.dataset.ok).toBe("false");
    expect(missing.querySelector(".ap-req-mark")?.textContent).toBe("❌");
    expect(missing.textContent).toMatch(/Falta: Educação 20 \(você tem 12, faltam 8\)/);
    // O botão fica inativo com o primeiro motivo na própria linha, e o leitor de tela ouve o motivo e a prévia inteira.
    const button = applyButton("instrutor");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    const reason = offerCard("instrutor").querySelector<HTMLElement>(".pm-reason")!;
    expect(reason.textContent).toBe("Precisa de Educação 20; a sua é 12.");
    const described = (button.getAttribute("aria-describedby") ?? "").split(" ");
    expect(described).toContain(reason.id);
    const spoken = described.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    expect(spoken).toMatch(/não cumprido: Educação 20 \(você tem 12, faltam 8\)/);
  });

  it("com educação suficiente o requisito vira ✅ e a candidatura vale", async () => {
    const user = await inAgency({ education: 25 });
    const req = await educationLine(user, "instrutor");
    expect(req.dataset.ok).toBe("true");
    expect(req.textContent).toMatch(/Educação 20 \(você tem 25\)/);
    expect(applyButton("instrutor").getAttribute("aria-disabled")).toBeNull();
    expect(offerCard("instrutor").querySelector(".pm-reason")).toBeNull();
  });
});

describe("contratação e “Ir pra lá”", () => {
  it("depois de se candidatar confirma a contratação e o botão leva pelo fluxo normal de viagem, com o mesmo custo", async () => {
    const user = await inAgency();
    await user.click(within(offerCard("atendente")).getByRole("button", { name: /^Candidatar-se: Atendente/ }));
    expect(within(dialog()).getByRole("status").textContent).toMatch(/Contratado como Atendente! Trabalhe na Lanchonete\./);
    expect(hours()).toBe("29 h");

    const go = within(dialog()).getByRole("button", { name: /^Ir pra lá, Lanchonete/ });
    expect(go.textContent).toBe("Ir pra lá");
    // Nada de teletransporte: o boneco só chega gastando as horas da viagem.
    expect(hours()).toBe("29 h");
    await user.click(go);
    expect(hours()).toBe("28 h");
    expect(menuTitle()).toBe("Lanchonete");
  });

  it("com carro, mas num trecho de 1 h (Agência → Lanchonete), o carro não ajuda: “Ir pra lá” vai a pé direto", async () => {
    // Com a reescala de 30 h, da Agência (zona do meio) todo destino fica a 1 h: nenhum trecho dali tem escolha de modo.
    const user = await inAgency({ transport: { car: true, ticket: false, pass: 0 } });
    await user.click(within(offerCard("atendente")).getByRole("button", { name: /^Candidatar-se: Atendente/ }));
    const go = within(dialog()).getByRole("button", { name: /^Ir pra lá, Lanchonete, a pé/ });
    expect(go.textContent).toBe("Ir pra lá");
    expect(hours()).toBe("29 h");
    await user.click(go);
    expect(chooser()).toBeNull();
    expect(menuTitle()).toBe("Lanchonete");
    expect(hours()).toBe("28 h");
  });

  it("candidatar-se com a última hora encerra a semana sozinha (semana cheia)", async () => {
    const user = await inAgency({ hours: 1 });
    await user.click(within(offerCard("atendente")).getByRole("button", { name: /^Candidatar-se: Atendente/ }));
    // Depois das cartas, o resumo traz o aviso da semana cheia.
    await passWeekEffects(user);
    expect(document.body.textContent).toContain("Semana cheia");
  });

  it("a vaga atual aparece como “Seu emprego”, com o lugar para trabalhar", async () => {
    await inAgency({ job: { jobId: "atendente", xp: 2, promoted: false } });
    const card = offerCard("atendente");
    expect(within(card).getByRole("button", { name: /seu emprego atual/ }).textContent).toBe("Seu emprego");
    expect(within(dialog()).getByRole("button", { name: /^Trabalhar: Lanchonete/ })).toBeTruthy();
    expect(card.textContent).toMatch(/Este é o seu emprego\. Trabalhe na Lanchonete\./);
  });
});

describe("trocar de emprego pede confirmação", () => {
  const repositor: JobState = { jobId: "repositor", xp: 4, promoted: false };

  it("avisa antes, não muda nada ao cancelar e só troca ao continuar", async () => {
    const user = await inAgency({ job: repositor });
    await user.click(within(offerCard("atendente")).getByRole("button", { name: /^Candidatar-se: Atendente/ }));
    const ask = within(dialog()).getByRole("group", { name: "Confirmar troca de emprego" });
    expect(ask.textContent).toContain("Você vai largar o emprego de Repositor e perder o progresso para a promoção. Continuar?");
    expect(hours()).toBe("30 h");
    expect(document.activeElement).toBe(within(ask).getByRole("button", { name: "Cancelar" }));

    await user.click(within(ask).getByRole("button", { name: "Cancelar" }));
    expect(within(dialog()).queryByRole("group", { name: "Confirmar troca de emprego" })).toBeNull();
    expect(hours()).toBe("30 h");
    expect(within(dialog()).getByRole("status").textContent).toBe("");

    await user.click(within(offerCard("atendente")).getByRole("button", { name: /^Candidatar-se: Atendente/ }));
    await user.click(within(dialog()).getByRole("button", { name: "Continuar" }));
    expect(hours()).toBe("29 h");
    expect(within(dialog()).getByRole("status").textContent).toMatch(/Contratado como Atendente!/);
    expect(within(offerCard("repositor")).getByRole("button", { name: /^Candidatar-se: Repositor/ })).toBeTruthy();
    expect(within(offerCard("atendente")).getByRole("button", { name: /seu emprego atual/ })).toBeTruthy();
  });

  it("Escape cancela só a pergunta e não fecha o menu", async () => {
    const user = await inAgency({ job: repositor });
    await user.click(within(offerCard("atendente")).getByRole("button", { name: /^Candidatar-se: Atendente/ }));
    await user.keyboard("{Escape}");
    expect(within(dialog()).queryByRole("group", { name: "Confirmar troca de emprego" })).toBeNull();
    expect(menuTitle()).toBe("Agência de empregos");
    expect(hours()).toBe("30 h");
  });

  it("promovido: o aviso também diz que o aumento se perde", async () => {
    const user = await inAgency({ job: { ...repositor, promoted: true } });
    await user.click(within(offerCard("atendente")).getByRole("button", { name: /^Candidatar-se: Atendente/ }));
    expect(within(dialog()).getByRole("group", { name: "Confirmar troca de emprego" }).textContent).toMatch(/aumento da promoção também se perde/);
  });

  it("primeiro emprego e vaga bloqueada não pedem confirmação", async () => {
    const user = await inAgency({ education: 0 });
    await user.click(within(offerCard("atendente")).getByRole("button", { name: /^Candidatar-se: Atendente/ }));
    expect(within(dialog()).queryByRole("group", { name: "Confirmar troca de emprego" })).toBeNull();
    expect(hours()).toBe("29 h");
    await user.click(applyButton("instrutor"));
    expect(within(dialog()).queryByRole("group", { name: "Confirmar troca de emprego" })).toBeNull();
    // Indisponível: o clique não chega às regras (sem “Nada mudou”); o motivo já estava na linha e a prévia abre.
    expect(hours()).toBe("29 h");
    expect(within(dialog()).getByRole("status").textContent).not.toMatch(/Nada mudou/);
    expect(offerCard("instrutor").querySelector(".pm-reason")?.textContent).toBe("Precisa de Educação 20; a sua é 0.");
    expect(offerCard("instrutor").querySelector('.ap-req[data-req="education"]')?.textContent).toMatch(/Falta: Educação 20/);
  });
});

describe("Lanchonete: trabalho e refeição em seções separadas", () => {
  it("“Trabalho” e “Comer” têm títulos próprios e cada oferta fica na sua seção", async () => {
    const user = userEvent.setup();
    render(<App search="" seed={1} initialState={at(fresh(1), "fastfood", { job: { jobId: "atendente", xp: 0, promoted: false } })} animate={false} />);
    await user.click(await screen.findByRole("button", { name: "Menu de Lanchonete" }, { timeout: 10_000 }));
    expect(menuTitle()).toBe("Lanchonete");
    const work = within(dialog()).getByRole("group", { name: "Trabalho" });
    const eat = within(dialog()).getByRole("group", { name: "Comer" });
    expect(within(work).getByRole("button", { name: /^Turno de Atendente/ })).toBeTruthy();
    expect(within(work).queryByRole("button", { name: /Comer no balcão/ })).toBeNull();
    expect(within(eat).getByRole("button", { name: /^Comer no balcão/ })).toBeTruthy();
    expect(within(eat).queryByRole("button", { name: /Turno/ })).toBeNull();
    // Quem trabalha aqui vê o trabalho primeiro.
    const order = [...dialog().querySelectorAll(".pm-section-title")].map((node) => node.textContent);
    expect(order).toEqual(["Trabalho", "Comer"]);
  });
});
