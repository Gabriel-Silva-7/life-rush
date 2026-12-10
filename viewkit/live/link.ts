import { isRoomCode } from "../../rules/online";

// O link de convite é uma query (`/?sala=CÓDIGO`), não um caminho: abre no site estático sem configurar redirecionamento.

export const ROOM_PARAM = "sala";

/** O link que o anfitrião manda: a origem do jogo com `?sala=<código>`. */
export function roomLink(origin: string, code: string): string {
  return `${origin.replace(/\/+$/, "")}/?${ROOM_PARAM}=${code}`;
}

/** O que a pessoa digitou ou colou, no formato do código: maiúsculas, sem espaços nem hífens. Aceita o link inteiro. */
export function normalizeRoomCode(text: string): string {
  const fromLink = /[?&]sala=([^&#\s]+)/i.exec(text)?.[1];
  return (fromLink ?? text).toUpperCase().replace(/[\s-]+/g, "");
}

/**
 * O código de sala da URL. `null`: a URL não tem `?sala=`; `invalid`: tem, mas não é um código possível (link
 * cortado ou digitado errado).
 */
export function roomCodeFromSearch(search: string): string | null | { readonly invalid: string } {
  const raw = new URLSearchParams(search).get(ROOM_PARAM);
  if (raw === null) return null;
  const code = normalizeRoomCode(raw);
  return isRoomCode(code) ? code : { invalid: raw };
}

/** A URL sem `?sala=` (ou com outro código), mantendo os outros parâmetros. */
export function searchWithRoom(search: string, code: string | null): string {
  const params = new URLSearchParams(search);
  if (code === null) params.delete(ROOM_PARAM);
  else params.set(ROOM_PARAM, code);
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}
