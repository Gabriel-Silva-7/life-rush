import { describe, expect, it } from "vitest";
import { spenderProfiles, spenderShare } from "./spender";

describe("bot que gasta tudo na semana 1", () => {
  it.each(spenderProfiles)("%s sai da dívida e está empregado no começo da semana 8 em ao menos 95% das sementes", (profile) => {
    const { share, runs } = spenderShare(profile, 100);
    // a recuperação exige ter passado pela dívida: a mão zerada obriga a pegar empréstimo para comer
    expect(runs.filter((run) => run.worstDebt > 0).length).toBeGreaterThan(90);
    expect(share).toBeGreaterThanOrEqual(0.95);
  }, 300_000);
});
