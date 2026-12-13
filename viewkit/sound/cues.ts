// Sinais sonoros de feedback: quais existem, quando tocam e como soam. TS puro, sem DOM (testado com doubles).
// São efeitos iniciais, originais e sintetizados na hora (Web Audio); a direção sonora final e a música estão em aberto.
import type { GameEvent } from "../../rules";
import { feedbackForEvent } from "../feedback";

/**
 * Sinais da partida, cada um com um significado:
 * - `move`: deslocamento aceito (a regra cobrou a viagem);
 * - `confirm`: ação aceita sem som próprio (efeito genérico);
 * - `turnEnd`: o PRÓPRIO jogador confirmou o fim do turno (`TurnEnded` dele). No solo isso leva ao resumo da semana; no
 *   hot-seat pode acontecer antes de a semana fechar (passagem para o próximo humano), por isso o nome é do turno;
 * - `gameEnd`: o fim do turno que encerrou a partida (o resultado final abre em seguida).
 * Sons de retorno das ações (qual ação usa qual vem de content/feedback.json):
 * - `register`: moedas e caixa registradora (trabalho); `bite`: mordida; `page`: página virando; `cheer`: festa curta;
 *   `snooze`: sono; `bag`: sacola e moedas saindo; `vaultIn` / `vaultOut`: moedas entrando no cofre ou saindo dele;
 *   `stamp`: carimbo do aluguel pago; `refuse`: “não” curto da ação recusada.
 * - `finalWeek`: chamada curta de abertura da última semana (toca quando o aviso “Última semana” aparece).
 */
export type Cue =
  | "move" | "confirm" | "turnEnd" | "gameEnd"
  | "register" | "bite" | "page" | "cheer" | "snooze" | "bag" | "vaultIn" | "vaultOut" | "stamp" | "refuse"
  | "finalWeek" | "clockWarning";

/** Uma nota: onda, instante e duração (s), frequência inicial e final (Hz, glissando opcional) e ganho de pico. */
export interface Note {
  readonly wave: OscillatorType;
  readonly at: number;
  readonly dur: number;
  readonly freq: number;
  readonly to?: number;
  readonly gain: number;
}

/** Teto de volume por nota e de duração por sinal: o som é discreto e curto (conferido em teste). */
export const PEAK_GAIN = 0.1;
export const MAX_CUE_SECONDS = 0.6;

export const recipes: Readonly<Record<Cue, readonly Note[]>> = {
  clockWarning: [
    { wave: "sine", at: 0, dur: 0.1, freq: 660, gain: 0.07 },
    { wave: "sine", at: 0.13, dur: 0.14, freq: 660, gain: 0.06 },
  ],
  // Um toque grave e macio que sobe um pouco: o passo.
  move: [{ wave: "sine", at: 0, dur: 0.12, freq: 262, to: 349, gain: 0.08 }],
  // Duas notas ascendentes e curtas (quinta justa): “feito”.
  confirm: [
    { wave: "triangle", at: 0, dur: 0.1, freq: 440, gain: 0.07 },
    { wave: "triangle", at: 0.08, dur: 0.17, freq: 659, gain: 0.07 },
  ],
  // Três notas descendentes e calmas: a semana (ou a vez) se fecha.
  turnEnd: [
    { wave: "sine", at: 0, dur: 0.2, freq: 659, gain: 0.07 },
    { wave: "sine", at: 0.12, dur: 0.22, freq: 494, gain: 0.07 },
    { wave: "sine", at: 0.24, dur: 0.34, freq: 392, gain: 0.07 },
  ],
  // Arpejo ascendente com um brilho final: a partida acabou.
  gameEnd: [
    { wave: "sine", at: 0, dur: 0.16, freq: 392, gain: 0.07 },
    { wave: "sine", at: 0.09, dur: 0.16, freq: 494, gain: 0.07 },
    { wave: "sine", at: 0.18, dur: 0.16, freq: 587, gain: 0.07 },
    { wave: "sine", at: 0.27, dur: 0.31, freq: 784, gain: 0.08 },
    { wave: "sine", at: 0.27, dur: 0.28, freq: 1568, gain: 0.02 },
  ],
  // Dois tilintares agudos e o “plim” da gaveta do caixa.
  register: [
    { wave: "triangle", at: 0, dur: 0.07, freq: 1568, gain: 0.05 },
    { wave: "triangle", at: 0.06, dur: 0.07, freq: 1976, gain: 0.05 },
    { wave: "square", at: 0.14, dur: 0.05, freq: 180, to: 120, gain: 0.03 },
    { wave: "sine", at: 0.17, dur: 0.3, freq: 2637, gain: 0.05 },
  ],
  // Dois estalos graves e rápidos que descem: a mordida.
  bite: [
    { wave: "square", at: 0, dur: 0.05, freq: 330, to: 150, gain: 0.04 },
    { wave: "square", at: 0.09, dur: 0.06, freq: 300, to: 130, gain: 0.04 },
  ],
  // Um sopro rápido que sobe e desce: a página virando.
  page: [
    { wave: "sine", at: 0, dur: 0.1, freq: 700, to: 1500, gain: 0.04 },
    { wave: "triangle", at: 0.08, dur: 0.14, freq: 1300, to: 900, gain: 0.04 },
  ],
  // Arpejo maior rápido: ânimo depois do treino ou do passeio.
  cheer: [
    { wave: "triangle", at: 0, dur: 0.09, freq: 523, gain: 0.06 },
    { wave: "triangle", at: 0.07, dur: 0.09, freq: 659, gain: 0.06 },
    { wave: "triangle", at: 0.14, dur: 0.09, freq: 784, gain: 0.06 },
    { wave: "triangle", at: 0.21, dur: 0.2, freq: 1047, gain: 0.06 },
  ],
  // Duas notas lentas e graves que caem: o sono.
  snooze: [
    { wave: "sine", at: 0, dur: 0.24, freq: 392, to: 349, gain: 0.05 },
    { wave: "sine", at: 0.22, dur: 0.34, freq: 330, to: 262, gain: 0.05 },
  ],
  // Farfalhar curto e duas moedas que caem: a compra.
  bag: [
    { wave: "sawtooth", at: 0, dur: 0.06, freq: 220, to: 160, gain: 0.025 },
    { wave: "triangle", at: 0.07, dur: 0.08, freq: 1319, gain: 0.05 },
    { wave: "triangle", at: 0.15, dur: 0.12, freq: 988, gain: 0.05 },
  ],
  // Moedas descendo para dentro do cofre.
  vaultIn: [
    { wave: "triangle", at: 0, dur: 0.07, freq: 1568, gain: 0.05 },
    { wave: "triangle", at: 0.07, dur: 0.07, freq: 1175, gain: 0.05 },
    { wave: "sine", at: 0.15, dur: 0.18, freq: 196, to: 147, gain: 0.06 },
  ],
  // Cofre abrindo e moedas subindo para a mão.
  vaultOut: [
    { wave: "sine", at: 0, dur: 0.14, freq: 147, to: 196, gain: 0.06 },
    { wave: "triangle", at: 0.12, dur: 0.07, freq: 1175, gain: 0.05 },
    { wave: "triangle", at: 0.19, dur: 0.1, freq: 1568, gain: 0.05 },
  ],
  // Batida grave e seca: o carimbo.
  stamp: [
    { wave: "sine", at: 0, dur: 0.16, freq: 150, to: 55, gain: 0.09 },
    { wave: "square", at: 0, dur: 0.03, freq: 900, to: 300, gain: 0.02 },
  ],
  // Chamada de abertura: duas batidas curtas e um acorde que sobe, com brilho no fim. A reta final começou.
  finalWeek: [
    { wave: "square", at: 0, dur: 0.07, freq: 392, gain: 0.035 },
    { wave: "square", at: 0.1, dur: 0.07, freq: 392, gain: 0.035 },
    { wave: "triangle", at: 0.2, dur: 0.36, freq: 523, gain: 0.07 },
    { wave: "triangle", at: 0.2, dur: 0.36, freq: 784, gain: 0.05 },
    { wave: "sine", at: 0.3, dur: 0.26, freq: 1047, gain: 0.03 },
  ],
  // “Hã-hã”: duas notas graves e curtas, a segunda mais baixa. Sem brilho de recompensa.
  refuse: [
    { wave: "square", at: 0, dur: 0.08, freq: 233, gain: 0.035 },
    { wave: "square", at: 0.11, dur: 0.12, freq: 185, gain: 0.035 },
  ],
};

/** Duração total de um sinal, em segundos. */
export function cueSeconds(cue: Cue): number {
  return Math.max(...recipes[cue].map((note) => note.at + note.dur));
}

export interface CueDecision {
  readonly cue: Cue;
  /** O evento que causou o sinal: a identidade dele evita tocar duas vezes pelo mesmo acontecimento. */
  readonly trigger: GameEvent;
}

/**
 * Qual sinal (se algum) cabe a uma jogada. `own` são os eventos da jogada de `actor` (o jogador que agiu); só contam os
 * eventos dele (`player === actor`), então nada de outro jogador toca. Um sinal por jogada, nesta ordem: fim da partida,
 * aluguel pago na virada, fim do turno, ação ou operação do banco aceita (o som do efeito dela), ação recusada (`refuse`)
 * e deslocamento. Escolha de evento e recusas de deslocamento ou de fim de turno não tocam. `gameEnded` vem do estado
 * depois da jogada (a partida acabou?), não de eventos dos bots.
 */
export function cueFor(own: readonly GameEvent[], actor: number, gameEnded: boolean): CueDecision | null {
  const mine = (event: GameEvent) => "player" in event && event.player === actor;
  const turnEnded = own.find((event) => event.type === "TurnEnded" && mine(event));
  if (turnEnded && gameEnded) return { cue: "gameEnd", trigger: turnEnded };
  if (turnEnded) {
    const rent = own.find((event) => event.type === "WeekEnded" && feedbackForEvent(event, actor) !== null);
    const paid = rent && feedbackForEvent(rent, actor);
    return paid ? { cue: paid.sound, trigger: rent } : { cue: "turnEnd", trigger: turnEnded };
  }
  const done = own.find((event) => (event.type === "ActionDone" || event.type === "BankDone" || event.type === "PrankSent" || event.type === "InsuranceBought") && mine(event));
  const effect = done && feedbackForEvent(done, actor);
  if (done && effect) return { cue: effect.sound, trigger: done };
  const refused = own.find((event) => (event.type === "ActionRejected" || event.type === "BankRejected" || event.type === "PrankRejected" || event.type === "InsuranceRejected") && mine(event));
  const no = refused && feedbackForEvent(refused, actor);
  if (refused && no) return { cue: no.sound, trigger: refused };
  const walked = own.find((event) => event.type === "Walked" && mine(event));
  if (walked) return { cue: "move", trigger: walked };
  return null;
}
