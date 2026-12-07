// Semana 12 com a ordem girada: separa o efeito de jogar primeiro do efeito de chegar na frente. Só para medir; não faz
// parte do jogo. Na semana 12 a ordem segue o placar (o líder joga primeiro), então posição e colocação coincidem numa
// partida normal. Aqui cada partida é jogada até a abertura da semana 12 e, a partir desse mesmo estado, a semana 12 é
// jogada 4 vezes, com a ordem do turno girada um lugar de cada vez. Cada colocação passa uma vez por cada posição, e a
// vitória por posição dentro de cada colocação mostra o que a ordem sozinha muda. Determinístico.
import balance from "../content/balance.json";
import { newGame, rankPlayers, step } from "../rules";
import type { GameState } from "../rules";
import { chooseFor } from "./bot-strategies";
import { gameSeed, lineupFor, SEATS } from "./dominance-report";
import { freeRoles } from "./role-assign";

export interface RotationOptions {
  readonly games: number;
  readonly seed: number;
}

export interface RotationAnalysis {
  readonly games: number;
  /** `wins[colocação][posição]`: vitórias de quem chegou à semana 12 naquela colocação e jogou naquela posição. */
  readonly wins: readonly (readonly number[])[];
  /** Vitórias por posição, somando todas as colocações (cada colocação passa uma vez por cada posição). */
  readonly byPosition: readonly number[];
  /** Maior diferença, em p.p., entre a melhor e a pior posição dentro de uma mesma colocação. */
  readonly worstGapPp: number;
  /** Partidas em que a ordem girada mudou o vencedor em relação à ordem do placar. */
  readonly winnerChanged: number;
}

/** Meta: dentro de cada colocação, a diferença entre posições fica em até tantos pontos percentuais. */
export const ROTATION_GAP_PP = 5;

const playUntil = (state: GameState, done: (state: GameState) => boolean, choose: (state: GameState) => ReturnType<typeof chooseFor>): GameState => {
  let current = state;
  for (let guard = 0; guard < 20_000 && current.phase === "playing" && !done(current); guard++) {
    const choice = choose(current);
    current = step({ ...current, rngState: choice.rngState }, { ...choice.action, by: current.turn }).state;
  }
  return current;
};

export function runRotation(options: RotationOptions): RotationAnalysis {
  const wins = Array.from({ length: SEATS }, () => Array.from({ length: SEATS }, () => 0));
  let games = 0;
  let winnerChanged = 0;
  for (let i = 0; i < options.games; i++) {
    const seed = gameSeed(options.seed, i);
    const lineup = lineupFor(seed);
    let state = newGame(seed);
    state = { ...state, players: state.players.map((p, k) => ({ ...p, kind: "bot", profile: lineup[k].id })) };
    state = freeRoles(lineup, seed)(state);
    const choose = (s: GameState) => chooseFor(lineup[s.turn], s);
    const opening = playUntil(state, (s) => s.week === balance.weeks, choose);
    if (opening.phase !== "playing") continue;
    games++;
    const standings = rankPlayers(opening.players).ranking.map((row) => row.player);
    let base: number | null = null;
    for (let k = 0; k < SEATS; k++) {
      const order = opening.order.map((_, at) => opening.order[(at + k) % SEATS]);
      const final = playUntil({ ...opening, order, turn: order[0] }, () => false, choose);
      const winner = final.result!.winner;
      if (k === 0) base = winner;
      else if (winner !== base) winnerChanged++;
      wins[standings.indexOf(winner)][order.indexOf(winner)]++;
    }
  }
  const rate = (value: number) => (games === 0 ? 0 : value / games);
  const worstGapPp = Math.max(...wins.map((row) => (Math.max(...row.map(rate)) - Math.min(...row.map(rate))) * 100));
  const byPosition = Array.from({ length: SEATS }, (_, position) => wins.reduce((sum, row) => sum + row[position], 0));
  return { games, wins, byPosition, worstGapPp, winnerChanged };
}

const pct = (value: number) => `${(value * 100).toFixed(1).replace(".", ",")}%`;
const pp = (value: number) => `${value.toFixed(1).replace(".", ",")} p.p.`;

export function renderRotation(analysis: RotationAnalysis): string {
  const n = Math.max(1, analysis.games);
  const lines: string[] = [];
  lines.push("## Semana 12 com a ordem girada", "");
  lines.push(
    `${analysis.games} partidas jogadas até a abertura da semana 12; a semana 12 foi jogada 4 vezes a partir do mesmo estado, com a ordem do turno girada (cada colocação joga uma vez em cada posição). Taxa = vitórias ÷ partidas.`,
    "",
  );
  lines.push("| Colocação antes da semana 12 | Posição 1 | Posição 2 | Posição 3 | Posição 4 | Maior diferença |", "|---|---:|---:|---:|---:|---:|");
  analysis.wins.forEach((row, placement) => {
    const rates = row.map((w) => w / n);
    lines.push(`| ${placement + 1} | ${rates.map(pct).join(" | ")} | ${pp((Math.max(...rates) - Math.min(...rates)) * 100)} |`);
  });
  lines.push(`| Todas (vitórias ÷ rodadas) | ${analysis.byPosition.map((w) => pct(w / (n * 4))).join(" | ")} | |`, "");
  const ok = analysis.worstGapPp <= ROTATION_GAP_PP;
  lines.push(`- Maior diferença dentro de uma colocação: ${pp(analysis.worstGapPp)} (meta: no máximo ${ROTATION_GAP_PP} p.p.) — ${ok ? "dentro da meta" : "fora da meta"}.`);
  lines.push(`- Partidas em que girar a ordem trocou o vencedor ao menos uma vez: ${analysis.winnerChanged} trocas em ${analysis.games * 3} rodadas giradas.`);
  lines.push(
    "- Recurso que só a posição 1 pega na semana 12: nenhum nas regras. Não há vaga de emprego, estoque nem compra única disputada; a Banca do Zoeiro fecha na semana 12; a manchete, o clima, o evento pessoal e a pegadinha comprada na semana 11 valem desde a abertura, antes de alguém jogar. A ordem só muda a sequência das amostras do sorteio dos bots.",
    "",
  );
  return lines.join("\n");
}
