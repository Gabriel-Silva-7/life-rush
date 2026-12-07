import type { SaveProblem, SaveRefusal } from "../../rules";
import type { BlockedKind } from "./store";

// Texto de apresentação dos jogos salvos que não abrem. As regras só dizem o motivo em dados; aqui viram frases.

/** A frase principal para um jogo salvo que não pode ser continuado. */
export const blockedTitle: Readonly<Record<BlockedKind, string>> = {
  unsupported: "Esse jogo salvo é de uma versão antiga e não pode ser continuado.",
  corrupt: "Esse jogo salvo está danificado e não pode ser continuado.",
  not_solo: "Esse jogo salvo é de uma partida com mais de um humano e não pode ser continuado.",
};

const problemText = (problem: SaveProblem): string => {
  const id = problem.id === undefined ? "" : ` “${problem.id}”`;
  switch (problem.kind) {
    case "place": return `O lugar${id} não existe mais.`;
    case "job": return `O emprego${id} não existe mais.`;
    case "event": return `O evento${id} não existe mais.`;
    case "objective": return `O objetivo${id} não existe mais.`;
    case "role": return `O papel${id} não existe mais.`;
    case "pet": return `O pet${id} não existe mais.`;
    case "prank": return `A pegadinha${id} não existe mais.`;
    case "item": return `O item${id} não existe mais.`;
    case "news": return `A manchete${id} não existe mais.`;
    case "range": return "Um número do jogo está fora dos limites de hoje.";
    case "field": return "Falta um dado que a versão de hoje do jogo precisa.";
    case "format": return "O texto guardado não tem o formato esperado.";
  }
};

/** Por que não abre, em frases curtas (sem repetir; no máximo `limit`). */
export function blockedReasons(refusal: SaveRefusal, problems: readonly SaveProblem[], limit = 3): readonly string[] {
  if (refusal === "newer_version") return ["Ele foi gravado por uma versão mais nova do jogo."];
  if (refusal === "unknown_version") return ["O formato desse save não é mais lido por esta versão do jogo."];
  if (refusal === "not_solo") return ["Só a partida solo, de 1 humano contra 3 bots, é salva e continuada."];
  if (refusal === "corrupt" && problems.length === 0) return ["O texto guardado não pôde ser lido."];
  return [...new Set(problems.map(problemText))].slice(0, limit);
}

/** Nome de arquivo do save baixado: o espaço manual ou o salvamento automático. */
export const downloadName = (slot: number | null): string => (slot === null ? "life-rush-salvamento-automatico.json" : `life-rush-espaco-${slot}.json`);

/** Entrega um texto ao jogador como arquivo (sem rede): o navegador baixa o JSON exatamente como está guardado. */
export function downloadText(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
