import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hash, verify } from "@node-rs/argon2";
import type { Argon2Params } from "./config.js";
import { readLines } from "./config.js";

// Senhas: argon2id (o padrão do @node-rs/argon2) e política mínima: 10 caracteres e fora de uma lista local de comuns.

export const passwordMin = 10;
export const passwordMax = 128;

export type PasswordRefusal = "too_short" | "too_long" | "common" | "contains_email";

export const passwordMessages: Readonly<Record<PasswordRefusal, string>> = {
  too_short: `A senha precisa ter pelo menos ${passwordMin} caracteres.`,
  too_long: `A senha pode ter no máximo ${passwordMax} caracteres.`,
  common: "Essa senha é muito comum. Escolha outra, de preferência uma frase.",
  contains_email: "A senha não pode conter o seu e-mail.",
};

const here = dirname(fileURLToPath(import.meta.url));

export function loadCommonPasswords(file?: string): ReadonlySet<string> {
  const path = file ?? join(here, here.endsWith(join("dist", "src")) ? join("..", "..", "data") : join("..", "data"), "common-passwords.txt");
  return new Set(readLines(path).map((line) => line.toLowerCase()));
}

const squash = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** `null` = vale. Confere tamanho, a lista local (também sem sufixo numérico/símbolos) e o e-mail dentro da senha. */
export function checkPassword(password: string, email: string, common: ReadonlySet<string>): PasswordRefusal | null {
  if (Array.from(password).length < passwordMin) return "too_short";
  if (password.length > passwordMax) return "too_long";
  const lower = password.toLowerCase();
  const bare = squash(password);
  const stem = lower.replace(/[^\p{L}]+$/u, "");
  if (common.has(lower) || common.has(bare) || (stem.length >= 4 && common.has(stem))) return "common";
  if (/^(.)\1+$/u.test(password)) return "common";
  const local = email.split("@")[0];
  if (local.length >= 4 && bare.includes(squash(local))) return "contains_email";
  return null;
}

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(passwordHash: string, password: string): Promise<boolean>;
  /** Faz o mesmo trabalho de uma verificação, para o tempo não mostrar se o e-mail existe. */
  burn(password: string): Promise<void>;
}

export function createHasher(params: Argon2Params): PasswordHasher {
  let dummy: Promise<string> | null = null;
  return {
    hash: (password) => hash(password, params),
    async verify(passwordHash, password) {
      try {
        return await verify(passwordHash, password);
      } catch {
        return false;
      }
    },
    async burn(password) {
      dummy ??= hash("senha-falsa-para-igualar-o-tempo", params);
      await verify(await dummy, password).catch(() => false);
    },
  };
}
