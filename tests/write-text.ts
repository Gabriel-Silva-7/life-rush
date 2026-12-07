import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Grava um texto UTF-8, criando as pastas que faltam. Só o harness usa; os testes não gravam arquivos. */
export function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, "utf8");
}
