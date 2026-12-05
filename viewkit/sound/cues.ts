// Sinais sonoros de feedback: quais existem, quando tocam e como soam. TS puro, sem DOM (testado com doubles).
// São efeitos iniciais, originais e sintetizados na hora (Web Audio); a direção sonora final e a música estão em aberto.
import type { GameEvent } from "../../rules";

/**
 * Os quatro sinais, cada um com um significado:
 * - `move`: deslocamento aceito (a regra cobrou a viagem);
 * - `confirm`: ação ou compra aceita (a regra aplicou a ação);
 * - `turnEnd`: o PRÓPRIO jogador confirmou o fim do turno (`TurnEnded` dele). No solo isso leva ao resumo da semana; no
 *   hot-seat pode acontecer antes de a semana fechar (passagem para o próximo humano), por isso o nome é do turno;
 * - `gameEnd`: o fim do turno que encerrou a partida (o resultado final abre em seguida).
 */
export type Cue = "move" | "confirm" | "turnEnd" | "gameEnd";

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
export const MAX_CUE_SECONDS = 1;

export const recipes: Readonly<Record<Cue, readonly Note[]>> = {
  // Um toque grave e macio que sobe um pouco: o passo.
  move: [{ wave: "sine", at: 0, dur: 0.12, freq: 262, to: 349, gain: 0.08 }],
  // Duas notas ascendentes e curtas (quinta justa): “feito”.
  confirm: [
    { wave: "triangle", at: 0, dur: 0.1, freq: 440, gain: 0.07 },
    { wave: "triangle", at: 0.08, dur: 0.17, freq: 659, gain: 0.07 },
  ],
  // Três notas descendentes e calmas: a semana (ou a vez) se fecha.
  turnEnd: [
    { wave: "sine", at: 0, dur: 0.26, freq: 659, gain: 0.07 },
    { wave: "sine", at: 0.14, dur: 0.3, freq: 494, gain: 0.07 },
    { wave: "sine", at: 0.28, dur: 0.45, freq: 392, gain: 0.07 },
  ],
  // Arpejo ascendente com um brilho final: a partida acabou.
  gameEnd: [
    { wave: "sine", at: 0, dur: 0.2, freq: 392, gain: 0.07 },
    { wave: "sine", at: 0.11, dur: 0.2, freq: 494, gain: 0.07 },
    { wave: "sine", at: 0.22, dur: 0.2, freq: 587, gain: 0.07 },
    { wave: "sine", at: 0.33, dur: 0.6, freq: 784, gain: 0.08 },
    { wave: "sine", at: 0.33, dur: 0.45, freq: 1568, gain: 0.02 },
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
 * Qual sinal (se algum) cabe a uma jogada. `own` são os eventos da jogada de `actor` (o humano que agiu); só contam os
 * eventos dele (`player === actor`), então recusas (`WalkRejected`, `ActionRejected`, `EndWeekRejected`…), escolhas de
 * evento, e qualquer coisa de outro jogador nunca tocam. `gameEnded` vem do estado depois da jogada (a partida acabou?),
 * não de eventos dos bots.
 */
export function cueFor(own: readonly GameEvent[], actor: number, gameEnded: boolean): CueDecision | null {
  const mine = (event: GameEvent) => "player" in event && event.player === actor;
  const turnEnded = own.find((event) => event.type === "TurnEnded" && mine(event));
  if (turnEnded) return { cue: gameEnded ? "gameEnd" : "turnEnd", trigger: turnEnded };
  const done = own.find((event) => event.type === "ActionDone" && mine(event));
  if (done) return { cue: "confirm", trigger: done };
  const walked = own.find((event) => event.type === "Walked" && mine(event));
  if (walked) return { cue: "move", trigger: walked };
  return null;
}
