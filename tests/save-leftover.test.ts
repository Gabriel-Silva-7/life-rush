import { describe, expect, it } from "vitest";
import { decodeSave, encodeSave, sessionFromGame } from "../rules";
import { fresh } from "./helpers";

// A preferência “não perguntar de novo” sobre horas sobrando viaja no salvamento da partida solo como campo opcional:
// ausente quando desligada (o texto do save fica igual ao de antes), `true` quando ligada.

const session = sessionFromGame(fresh(1), 1);

describe("“não perguntar de novo” no formato do salvamento", () => {
  it("desligada: o campo não existe e a leitura devolve falso", () => {
    const text = encodeSave(session, 0)!;
    expect("skipLeftover" in JSON.parse(text)).toBe(false);
    expect(text).toBe(encodeSave(session, 0, null, false));
    const parsed = decodeSave(text);
    expect(parsed.ok && parsed.skipLeftover).toBe(false);
  });

  it("ligada: grava `true` e a leitura devolve verdadeiro", () => {
    const text = encodeSave(session, 0, null, true)!;
    expect(JSON.parse(text).skipLeftover).toBe(true);
    const parsed = decodeSave(text);
    expect(parsed.ok && parsed.skipLeftover).toBe(true);
  });

  it("valor que não é `true` torna o save corrompido", () => {
    const raw = JSON.parse(encodeSave(session, 0)!);
    for (const value of [false, "sim", 1, null]) {
      const parsed = decodeSave(JSON.stringify({ ...raw, skipLeftover: value }));
      expect(parsed.ok ? null : parsed.refusal).toBe("corrupt");
    }
  });
});
