// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { jobs, shiftHours } from "../rules";
import type { JobState, PlayerState } from "../rules";
import { jobListing } from "../viewkit/jobs";
import { townLabelOf } from "../viewkit/town";
import { at, fresh } from "./helpers";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});
vi.setConfig({ testTimeout: 30_000 });

const hud = (label: RegExp) => screen.getByLabelText(label).textContent;
const hours = () => hud(/Horas restantes/);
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
  await user.click(await screen.findByRole("button", { name: "Menu de Agência de empregos" }, { timeout: 10_000 }));
  return user;
}

describe("vagas da Agência", () => {
  it("cada vaga diz cargo, lugar, salário por hora e turno, com o nome real do lugar", async () => {
    await inAgency();
    expect(menuTitle()).toBe("Agência de empregos");
    for (const job of jobs) {
      const title = within(offerCard(job.id)).getByRole("heading", { level: 4 }).textContent;
      expect(title).toBe(jobListing(job, townLabelOf));
    }
    expect(within(offerCard("atendente")).getByRole("heading", { level: 4 }).textContent).toBe(`Atendente · Lanchonete · $5/h · turno de ${shiftHours} h`);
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
    expect(hours()).toBe("59 h");

    const go = within(dialog()).getByRole("button", { name: /^Ir pra lá, Lanchonete/ });
    const cost = Number(/Ir pra lá · (\d+) h/.exec(go.textContent ?? "")?.[1]);
    expect(cost).toBeGreaterThan(0);
    // Nada de teletransporte: o boneco só chega gastando as horas da viagem.
    expect(hours()).toBe("59 h");
    await user.click(go);
    expect(hours()).toBe(`${59 - cost} h`);
    expect(menuTitle()).toBe("Lanchonete");
  });

  it("com carro (outra forma de ir que ajuda), “Ir pra lá” abre a escolha a pé/ônibus/carro e nada é cobrado até confirmar", async () => {
    const user = await inAgency({ transport: { car: true, ticket: false, pass: 0 } });
    await user.click(within(offerCard("atendente")).getByRole("button", { name: /^Candidatar-se: Atendente/ }));
    const go = within(dialog()).getByRole("button", { name: "Ir pra lá, Lanchonete, escolher como ir" });
    expect(go.textContent).toBe("Ir pra lá · escolher como ir");
    await user.click(go);
    expect(screen.queryByRole("dialog", { name: /Agência/ })).toBeNull();
    const box = chooser()!;
    expect(box).toBeTruthy();
    expect(within(box).getByRole("radio", { name: /A pé/ })).toBeTruthy();
    expect(within(box).getByRole("radio", { name: /Carro/ })).toBeTruthy();
    expect(hours()).toBe("59 h");
    await user.click(within(box).getByRole("button", { name: /^Ir para Lanchonete/ }));
    expect(menuTitle()).toBe("Lanchonete");
    expect(Number.parseInt(hours() ?? "", 10)).toBeLessThan(59);
  });

  it("sem horas para a viagem o botão fica inativo e explica", async () => {
    const user = await inAgency({ hours: 2 });
    await user.click(within(offerCard("atendente")).getByRole("button", { name: /^Candidatar-se: Atendente/ }));
    const go = within(dialog()).getByRole("button", { name: /^Ir pra lá, Lanchonete/ });
    expect(go.getAttribute("aria-disabled")).toBe("true");
    expect(within(dialog()).getByText(/Faltam \d+ h/)).toBeTruthy();
    await user.click(go);
    expect(menuTitle()).toBe("Agência de empregos");
  });

  it("a vaga atual aparece como “Seu emprego”, com o lugar para trabalhar", async () => {
    await inAgency({ job: { jobId: "atendente", xp: 2, promoted: false } });
    const card = offerCard("atendente");
    expect(within(card).getByRole("button", { name: /seu emprego atual/ }).textContent).toBe("Seu emprego");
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
    expect(hours()).toBe("60 h");
    expect(document.activeElement).toBe(within(ask).getByRole("button", { name: "Cancelar" }));

    await user.click(within(ask).getByRole("button", { name: "Cancelar" }));
    expect(within(dialog()).queryByRole("group", { name: "Confirmar troca de emprego" })).toBeNull();
    expect(hours()).toBe("60 h");
    expect(within(dialog()).getByRole("status").textContent).toBe("");

    await user.click(within(offerCard("atendente")).getByRole("button", { name: /^Candidatar-se: Atendente/ }));
    await user.click(within(dialog()).getByRole("button", { name: "Continuar" }));
    expect(hours()).toBe("59 h");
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
    expect(hours()).toBe("60 h");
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
    expect(hours()).toBe("59 h");
    await user.click(applyButton("instrutor"));
    expect(within(dialog()).queryByRole("group", { name: "Confirmar troca de emprego" })).toBeNull();
    // Indisponível: o clique não chega às regras (sem “Nada mudou”); o motivo já estava na linha e a prévia abre.
    expect(hours()).toBe("59 h");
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
