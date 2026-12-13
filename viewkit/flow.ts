// Texto de apresentação do fluxo da partida (clima, resumo da semana, objetivo, resultado). TS puro, testado.
// As regras só emitem dados; aqui os dados viram frases.
import balance from "../content/balance.json";
import { chapterOf, defaultWeeks, moneyOf, objectiveDefs, weekChecklist } from "../rules";
import type { GameView, MaintenanceReport, ObjectiveId, Stats, WeatherId, WeekCheck, WeekEndPreview } from "../rules";

export const weatherNames: Readonly<Record<WeatherId, string>> = { normal: "Dia normal", rain: "Chuva" };

export function weatherText(weather: WeatherId, extra: number): string {
  return extra > 0 ? `${weatherNames[weather]}: caminhar a pé demora mais` : weatherNames[weather];
}

export function objectiveText(id: ObjectiveId, week = 1, weeks = defaultWeeks): { readonly label: string; readonly text: string } {
  const { attribute, label, text, threshold } = objectiveDefs[id];
  if (weeks === defaultWeeks) return { label, text };
  const last = chapterOf(week) * defaultWeeks;
  return { label, text: attribute === "money"
    ? `Aumente seu saldo (mão mais banco, menos dívida) em pelo menos $${threshold} neste capítulo.`
    : `Chegue à semana ${last} com ${statNames[attribute]} ${threshold} ou mais.` };
}

export const statNames = {
  money: "Dinheiro",
  health: "Saúde",
  education: "Educação",
  happiness: "Felicidade",
  stress: "Estresse",
} as const;
export const statKeys = ["money", "health", "education", "happiness", "stress"] as const;
export type StatKey = (typeof statKeys)[number];

export const signed = (n: number) => (n === 0 ? "0" : `${n > 0 ? "+" : "−"}${Math.abs(n)}`);

/** Valor e variação separados: `{ value: "$120", delta: "+40" }` (variação vazia se não mudou). */
export function statWithDelta(key: StatKey, before: number, after: number): { readonly value: string; readonly delta: string } {
  const delta = after - before;
  return { value: money(key, after), delta: delta === 0 ? "" : signed(delta) };
}

/** Dinheiro negativo como “−$80” (não “$-80”). */
export function money(key: StatKey, value: number): string {
  if (key !== "money") return `${value}`;
  return value < 0 ? `−$${Math.abs(value)}` : `$${value}`;
}

export function hungerLine(m: MaintenanceReport): string | null {
  return m.mealsMissing > 0
    ? `Fome: faltaram ${m.mealsMissing} ${m.mealsMissing === 1 ? "refeição" : "refeições"} (Saúde ${signed(m.hungerHealth)}, Estresse ${signed(m.hungerStress)}).`
    : null;
}

export function rentLine(m: MaintenanceReport): string | null {
  if (m.rentLate) {
    const paid = m.rentPaid > 0 ? `−$${m.rentPaid} do banco e da mão; ` : "";
    return `Aluguel atrasado: ${paid}o que faltou virou dívida com multa de $${m.rentFine} (dívida +$${m.rentToDebt}).`;
  }
  return m.rentPaid > 0 ? `Aluguel pago: −$${m.rentPaid} (sai do banco primeiro, depois da mão).` : null;
}

export function hospitalLine(m: MaintenanceReport): string | null {
  return m.hospital ? `Internação: −$${m.hospitalCost}; a próxima semana será mais curta.` : null;
}

/** O que o fim da semana cobrou de um jogador, na ordem das regras (fome, lazer, estresse, desgaste, juros, aluguel, hospital). */
export function maintenanceLines(m: MaintenanceReport): string[] {
  const lines: string[] = [];
  if (m.restStress < 0) lines.push(`Descanso do tempo que sobrou: Estresse ${signed(m.restStress)}.`);
  const hunger = hungerLine(m);
  if (hunger) lines.push(hunger);
  if (m.leisureHappiness < 0) lines.push(`Sem lazer: Felicidade ${signed(m.leisureHappiness)}.`);
  if (m.stressHealth < 0 || m.stressHappiness < 0) lines.push(`Estresse alto: Saúde ${signed(m.stressHealth)}, Felicidade ${signed(m.stressHappiness)}.`);
  if (m.burnout) lines.push("Esgotamento: a próxima semana será mais curta.");
  lines.push(`Pressão da cidade: Estresse ${signed(m.cityStress)}.`);
  lines.push(`Desgaste: Saúde ${signed(m.wearHealth)}, Felicidade ${signed(m.wearHappiness)}.`);
  if (m.interest > 0) lines.push(`Juros da dívida: +$${m.interest}.`);
  const rent = rentLine(m);
  if (rent) lines.push(rent);
  if (m.evictionNotice) lines.push("Aviso de despejo: quite o aluguel atrasado no banco (ou renegocie a dívida) até o fim da próxima semana.");
  if (m.evicted) lines.push(m.homelessNow ? "Despejo: você ficou sem-teto até quitar o aluguel atrasado." : "Despejo: você voltou para o Quarto; os itens de casa ficam bloqueados até quitar.");
  if (m.homelessHealth < 0) lines.push(`Sem-teto: Saúde ${signed(m.homelessHealth)}.`);
  if (m.interestFrozen) lines.push("Juros congelados pela renegociação.");
  const hospital = hospitalLine(m);
  if (hospital) lines.push(hospital);
  // Fim das cargas da semana (depois dos seis passos do contrato): o bônus de sono acaba e o passe envelhece.
  if (m.sleepExpired) lines.push("O bônus de sono acabou com a semana.");
  if (m.passExpired) lines.push("O passe de ônibus venceu: a tarifa volta a valer.");
  else if (m.passWeeksLeft > 0) lines.push(`Passe de ônibus: ${m.passWeeksLeft} ${m.passWeeksLeft === 1 ? "semana restante (renovável)" : "semanas restantes"}.`);
  return lines;
}

/** Explicação, no primeiro resumo da partida, da cobrança de Estresse que todo jogador recebe na virada. */
export function cityPressureNote(): string {
  return `Pressão da cidade: a correria pesa em todos os jogadores, por isso cada um ganha +${balance.weekEnd.cityStress} de Estresse a cada virada de semana.`;
}

/** Só o primeiro resumo da partida (semana 1) traz a explicação da pressão da cidade. */
export const explainsCityPressure = (week: number) => week === 1;

/**
 * Frases do aviso antes de encerrar a semana, uma por pendência, com os números da prévia das regras. Variações que
 * não mudam nada (atributo já no limite) ficam de fora da frase.
 */
export function weekEndWarnings(preview: WeekEndPreview): string[] {
  const lines: string[] = [];
  if (preview.mealsMissing > 0) {
    const effects: string[] = [];
    if (preview.hungerHealth < 0) effects.push(`perder ${-preview.hungerHealth} de ${statNames.health}`);
    if (preview.hungerStress > 0) effects.push(`ganhar ${preview.hungerStress} de ${statNames.stress}`);
    const eaten = `Você comeu ${preview.mealsEaten} de ${preview.mealsRequired} ${preview.mealsRequired === 1 ? "refeição" : "refeições"}`;
    lines.push(effects.length > 0 ? `${eaten}: vai ${effects.join(" e ")}.` : `${eaten}.`);
  }
  if (preview.leisureMissing) {
    lines.push(
      preview.leisureHappiness < 0
        ? `Você não teve lazer nesta semana: vai perder ${-preview.leisureHappiness} de ${statNames.happiness}.`
        : "Você não teve lazer nesta semana.",
    );
  }
  if (preview.rentDue > 0) {
    lines.push(
      preview.rentShort > 0
        ? `O aluguel de $${preview.rentDue} vence hoje e banco e mão não cobrem tudo: faltam $${preview.rentShort}, que viram dívida com multa de $${preview.rentFine} (e aviso de despejo).`
        : `O aluguel de $${preview.rentDue} vence hoje: a virada cobra do banco e depois da mão, sem multa (ou pague em casa).`,
    );
  }
  return lines;
}

export const weekEndQuestion = "Encerrar mesmo assim?";

/** Frase da pergunta sobre o tempo que sobra ao encerrar a semana (sem número: o tempo fica escondido). */
export const leftoverHoursText = (hours: number) => (hours > 0 ? "Ainda sobra tempo nesta semana: o que sobrar vira descanso." : "A semana acabou.");

/** Rótulo da opção que desliga a pergunta das horas sobrando até o fim da partida. */
export const skipLeftoverLabel = "Não perguntar de novo";

/** Um item do resumo curto do que falta na semana. */
export function weekCheckText(check: WeekCheck): string {
  switch (check.id) {
    case "meals":
      return check.missing === 1 ? "falta 1 refeição" : `faltam ${check.missing} refeições`;
    case "leisure":
      return "sem lazer";
    case "rent":
      return "aluguel vence hoje";
    case "hours":
      return "tempo sobrando";
  }
}

/** Resumo curto ao lado do botão de encerrar: os itens pendentes separados por vírgula, ou “tudo em dia”. */
export function weekChecklistText(list: readonly WeekCheck[]): string {
  return list.length === 0 ? "tudo em dia" : list.map(weekCheckText).join(", ");
}

export function statsRow(stats: Stats): readonly [StatKey, number][] {
  return statKeys.map((key) => [key, stats[key]] as [StatKey, number]);
}

/** Frase do resultado para o humano. */
export function resultHeadline(view: GameView): string {
  const result = view.result;
  if (!result) return "";
  const winner = view.players[result.winner];
  // Tela compartilhada (hot-seat): "você" não é ninguém em particular.
  return !view.shared && result.winner === view.viewer ? "Você venceu!" : `${winner.name} venceu.`;
}

export function objectiveProgress(view: GameView) {
  if (view.shared || !view.objective) return null;
  const { label, attribute, threshold } = objectiveDefs[view.objective.id];
  const current = attribute === "money" ? moneyOf(view.player) - (view.objective.startMoney ?? 0) : view.player[attribute];
  return { label, attribute, current, threshold };
}

export function nextObjective(view: GameView): string {
  if (view.roleChoice) return "Escolha seu papel";
  if (view.pendingEvent) return "Resolva o evento da semana";
  const checks = weekChecklist(view.player, view.week);
  if (checks.some((check) => check.id === "rent")) return "Pague o aluguel em casa";
  const meals = checks.find((check) => check.id === "meals");
  if (meals?.id === "meals") return meals.missing === 1 ? "Faça mais 1 refeição" : `Faça mais ${meals.missing} refeições`;
  if (checks.some((check) => check.id === "leisure")) return "Reserve um tempo para lazer";
  const progress = objectiveProgress(view);
  if (!progress) return "Avance no seu papel e no placar";
  const { attribute, threshold, current } = progress;
  const remaining = threshold - current;
  if (remaining <= 0) return `Mantenha a meta de ${statNames[attribute]}`;
  if (attribute === "money") return `Poupe mais $${remaining}`;
  return `Ganhe ${remaining} de ${statNames[attribute]}`;
}
