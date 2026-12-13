export type MusicScene = "main" | "calm" | "finale";

export interface MusicNote {
  readonly at: number;
  readonly duration: number;
  readonly frequency: number;
  readonly endFrequency?: number;
  readonly wave: OscillatorType;
  readonly peak: number;
  readonly attack: number;
}

const beat = 60 / 96;
const bar = 4 * beat;
export const LOOP_SECONDS = 32 * bar;
export const FINALE_SECONDS = 4.5;
export const MUSIC_LEVEL = 0.22;

const harmony = [
  [43, 59, 62, 66, 69], [47, 57, 62, 66, 69], [45, 55, 60, 64, 71], [50, 60, 64, 66, 69],
  [43, 59, 62, 66, 71], [40, 55, 59, 62, 66], [45, 55, 60, 64, 69], [50, 60, 64, 67, 69],
  [48, 55, 59, 64, 67], [47, 57, 62, 66, 69], [46, 57, 62, 65, 69], [45, 55, 60, 64, 67],
  [48, 55, 59, 62, 64], [40, 55, 59, 62, 66], [45, 55, 60, 64, 71], [50, 60, 64, 66, 69],
] as const;

// Cada frase tem quatro compassos com entradas em colcheias. Zero marca uma pausa.
const phrases = [
  [0, 71, 74, 0, 76, 0, 69, 0, 0, 66, 69, 71, 0, 74, 0, 0, 72, 0, 76, 0, 79, 76, 0, 71, 0, 69, 0, 66, 64, 0, 0, 0],
  [0, 71, 74, 0, 81, 0, 78, 0, 76, 0, 71, 0, 67, 0, 69, 0, 72, 0, 0, 71, 69, 0, 76, 0, 74, 72, 0, 69, 67, 0, 0, 0],
  [0, 74, 76, 0, 81, 79, 0, 76, 74, 0, 78, 0, 81, 0, 0, 0, 77, 0, 76, 74, 0, 69, 72, 0, 76, 0, 79, 0, 84, 0, 83, 0],
  [79, 0, 76, 0, 74, 76, 0, 0, 71, 0, 74, 0, 78, 76, 0, 0, 72, 0, 76, 0, 74, 0, 71, 0, 69, 0, 64, 0, 66, 0, 0, 0],
] as const;

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

function arrangement(calm: boolean): MusicNote[] {
  const notes: MusicNote[] = [];
  function add(at: number, duration: number, frequency: number, wave: OscillatorType, peak: number, attack: number, endFrequency?: number) {
    notes.push({ at, duration: Math.min(duration, LOOP_SECONDS - at - 0.02), frequency, wave, peak, attack, endFrequency });
  }

  for (let measure = 0; measure < 32; measure += 1) {
    const section = measure >= 16 ? 8 : 0;
    const [root, ...chord] = harmony[section + measure % 8];
    const start = measure * bar;
    const phrase = phrases[section / 4 + Math.floor(measure % 8 / 4)];
    const reprise = measure % 16 >= 8;

    for (const [index, pitch] of chord.entries()) {
      const offset = calm ? index * 0.22 : index * 0.016 + (measure % 2 ? 0.5 * beat : 0);
      add(start + offset, calm ? 1.55 : 0.68, hz(pitch), "sine", calm ? 0.033 : 0.029, calm ? 0.09 : 0.022);
      if (!calm) add(start + 2.5 * beat + index * 0.016, 0.52, hz(pitch), "triangle", 0.017, 0.024);
    }

    add(start, calm ? 1.35 : 0.82, hz(root), "sine", calm ? 0.085 : 0.115, 0.028);
    if (!calm) {
      add(start + 2 * beat, 0.83, hz(root + (reprise ? 7 : 12)), "triangle", 0.070, 0.025);
      for (const step of [0, 1.5, 2.5, 3.5]) {
        add(start + step * beat, 0.10, step === 0 ? 105 : 330, "sine", step === 0 ? 0.10 : 0.024, 0.012, step === 0 ? 49 : 185);
      }
    }

    for (let eighth = 0; eighth < 8; eighth += 1) {
      const pitch = phrase[measure % 4 * 8 + eighth];
      if (!pitch || (calm && eighth % 2)) continue;
      const at = start + (eighth / 2 + (eighth % 2) * 0.06) * beat;
      const accent = reprise && (eighth === 2 || eighth === 4) ? 2 : 0;
      add(at, calm ? 0.87 : 0.44, hz(pitch + accent - (calm ? 12 : 0)), calm ? "sine" : "triangle", calm ? 0.062 : 0.10, calm ? 0.065 : 0.025);
    }
  }
  return notes.sort((a, b) => a.at - b.at);
}

function closing(): MusicNote[] {
  const motif = [[0, 69], [0.34, 71], [0.70, 74], [1.18, 78], [1.88, 79]] as const;
  const chord = [43, 55, 59, 62, 69, 74];
  return [
    ...motif.map(([at, pitch]) => ({ at, duration: at < 1.8 ? 0.66 : 2.35, frequency: hz(pitch), wave: "triangle" as const, peak: 0.096, attack: 0.04 })),
    ...chord.map((pitch, index) => ({ at: 1.84 + index * 0.05, duration: 2.25, frequency: hz(pitch), wave: "sine" as const, peak: index === 0 ? 0.108 : 0.043, attack: 0.075 })),
  ].sort((a, b) => a.at - b.at);
}

export const scores: Record<MusicScene, readonly MusicNote[]> = {
  main: arrangement(false),
  calm: arrangement(true),
  finale: closing(),
};
