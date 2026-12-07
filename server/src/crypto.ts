import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Token aleatório de 256 bits, em base64url. É o que vai ao navegador; no banco fica só o hash. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/** HMAC-SHA-256 com o SESSION_SECRET: um vazamento só do banco não revela nem valida tokens. */
export function hashToken(secret: string, token: string): string {
  return createHmac("sha256", secret).update(token).digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** SHA-256 puro em base64url: o `code_challenge` do PKCE (S256). */
export function sha256Base64Url(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}
