// E-mail e nome de exibição: normalização e validação simples (a prova real do e-mail é o link enviado, não a regex).

export function normalizeEmail(raw: string): string {
  return raw.normalize("NFKC").trim().toLowerCase();
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && EMAIL.test(email) && email.split("@").length === 2;
}

export const displayNameMax = 24;

/** Limpa o nome (espaços e controles); vazio vira o começo do e-mail. */
export function cleanDisplayName(raw: unknown, email: string): string {
  const text = typeof raw === "string" ? raw.normalize("NFKC").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() : "";
  const name = text || email.split("@")[0];
  return Array.from(name).slice(0, displayNameMax).join("");
}
