import balance from "../content/balance.json";

export const defaultWeeks = balance.weeks;
export const durationOptions: readonly number[] = [defaultWeeks, ...balance.longGame.weeks];

export function isDuration(value: unknown): value is number {
  return typeof value === "number" && durationOptions.includes(value);
}

export const chapterOf = (week: number): number => Math.ceil(week / defaultWeeks);
export const weekInChapter = (week: number): number => (week - 1) % defaultWeeks + 1;

export function chapterCost(base: number, week: number): number {
  const increase = balance.longGame.costPctPerChapter * (chapterOf(week) - 1);
  return increase === 0 ? base : Math.floor(base * (100 + increase) / 100);
}
