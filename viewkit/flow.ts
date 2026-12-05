// Texto de apresentação do fluxo da partida (clima, resumo da semana, objetivo, resultado). TS puro, testado.
// As regras só emitem dados; aqui os dados viram frases.
import { objectiveDefs } from "../rules";
import type { GameView, MaintenanceReport, ObjectiveId, Stats, WeatherId } from "../rules";

export const weatherNames: Readonly<Record<WeatherId, string>> = { normal: "Dia normal", rain: "Chuva" };

export function weatherText(weather: WeatherId, extra: number): string {
  return extra > 0 ? `${weatherNames[weather]}: +${extra} h em cada caminhada` : weatherNames[weather];
}

export function objectiveText(id: ObjectiveId): { readonly label: string; readonly text: string } {
  const { label, text } = objectiveDefs[id];
  return { label, text };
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

/** O que o fim da semana cobrou de um jogador, na ordem das regras (fome, lazer, estresse, desgaste, aluguel, hospital). */
export function maintenanceLines(m: MaintenanceReport): string[] {
  const lines: string[] = [];
  if (m.mealsMissing > 0) lines.push(`Fome: faltaram ${m.mealsMissing} ${m.mealsMissing === 1 ? "refeição" : "refeições"} (Saúde ${signed(m.hungerHealth)}, Estresse ${signed(m.hungerStress)}).`);
  if (m.leisureHappiness < 0) lines.push(`Sem lazer: Felicidade ${signed(m.leisureHappiness)}.`);
  if (m.stressHealth < 0 || m.stressHappiness < 0) lines.push(`Estresse alto: Saúde ${signed(m.stressHealth)}, Felicidade ${signed(m.stressHappiness)}.`);
  if (m.burnout) lines.push(`Esgotamento: a próxima semana terá ${m.nextHours} h.`);
  lines.push(`Pressão da cidade: Estresse ${signed(m.cityStress)}.`);
  lines.push(`Desgaste: Saúde ${signed(m.wearHealth)}, Felicidade ${signed(m.wearHappiness)}, roupa ${signed(m.clothesWear)}.`);
  if (m.rentPaid > 0) lines.push(`Aluguel: −$${m.rentPaid}.`);
  if (m.hospital) lines.push(`Internação: −$${m.hospitalCost}; a próxima semana terá ${m.nextHours} h.`);
  // Fim das cargas da semana (depois dos seis passos do contrato): o bônus de sono acaba e o passe envelhece.
  if (m.sleepExpired) lines.push("O bônus de sono acabou com a semana.");
  if (m.passExpired) lines.push("O passe de ônibus venceu: a tarifa volta a valer.");
  else if (m.passWeeksLeft > 0) lines.push(`Passe de ônibus: ${m.passWeeksLeft} ${m.passWeeksLeft === 1 ? "semana restante (renovável)" : "semanas restantes"}.`);
  return lines;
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
