import { decodeSave, encodeSave, saveInfo } from "../../rules";
import type { SaveInfo, Session } from "../../rules";

// Salvamento local: a ÚNICA ponte entre o formato de `rules/save.ts` e o `localStorage`. Sem rede, sem conta, sem
// biblioteca. A chave é própria (namespace vj26) e nunca é a do Som (`vj26.sound`). Só a partida SOLO (1 humano + 3
// bots) é salva, e só UMA: a mais recente neste aparelho. Partidas com 2+ humanos nunca tocam no armazenamento.

/** Chave do navegador (namespace vj26). Guarda só o save da partida; a preferência de som tem a chave dela. */
export const SAVE_STORAGE_KEY = "vj26.save";

export interface SaveStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * O que há guardado agora. `unavailable`: o navegador bloqueou o armazenamento (ou uma gravação anterior falhou, e o
 * que está lá pode estar velho). `corrupt`: não é um save. `unsupported`: save de outra versão do formato ou do
 * conteúdo do jogo. `not_solo`: save de uma partida com 2+ humanos (só pode vir de uma versão anterior), não retomável.
 * Nenhum deles é apagado ao ler.
 */
export type SaveLoad =
  | { readonly kind: "none" | "unavailable" | "corrupt" | "unsupported" | "not_solo" }
  | { readonly kind: "ok"; readonly session: Session; readonly seenWeek: number; readonly info: SaveInfo };

/** `saved`; `failed` (armazenamento bloqueado/cheio, o jogo segue na aba); `conflict` (outra aba salvou antes, nada foi sobrescrito). */
export type SaveWrite = "saved" | "failed" | "conflict";

export interface SaveStore {
  /** Lê (e valida) o que está guardado; também registra o que esta aba "viu", base do controle de duas abas. */
  load(): SaveLoad;
  /**
   * Grava a partida solo atual, a menos que o armazenamento tenha mudado desde o último `load`/`write` desta aba.
   * Partida com 2+ humanos (ou configuração): não faz nada, nem lê o armazenamento (`saved`, sem efeito).
   */
  write(session: Session, seenWeek: number): SaveWrite;
}

/**
 * O armazenamento pode lançar (bloqueado, modo privado): vira `null`. Controle de duas abas: a aba guarda o texto que
 * leu ou gravou por último; antes de gravar, confere se o armazenamento ainda tem exatamente esse texto. Se outra aba
 * gravou no meio, esta NÃO sobrescreve (`conflict`): o jogo desta aba segue, só deixa de salvar.
 */
export function createSaveStore(storage: () => SaveStorage | null): SaveStore {
  let known: string | null = null;
  let broken = false;
  const open = (): SaveStorage | null => {
    try {
      return storage();
    } catch {
      return null;
    }
  };
  return {
    load() {
      const area = open();
      if (broken || !area) return { kind: "unavailable" };
      let raw: string | null;
      try {
        raw = area.getItem(SAVE_STORAGE_KEY);
      } catch {
        return { kind: "unavailable" };
      }
      known = raw;
      if (raw === null) return { kind: "none" };
      const parsed = decodeSave(raw);
      if (parsed.ok) return { kind: "ok", session: parsed.session, seenWeek: parsed.seenWeek, info: saveInfo(parsed.session) };
      return { kind: parsed.refusal === "corrupt" ? "corrupt" : parsed.refusal === "not_solo" ? "not_solo" : "unsupported" };
    },
    write(session, seenWeek) {
      const text = encodeSave(session, seenWeek);
      if (text === null) return "saved";
      const area = open();
      try {
        if (!area) throw new Error("sem armazenamento");
        if (area.getItem(SAVE_STORAGE_KEY) !== known) return "conflict";
        area.setItem(SAVE_STORAGE_KEY, text);
      } catch {
        broken = true;
        return "failed";
      }
      known = text;
      broken = false;
      return "saved";
    },
  };
}

/** O `localStorage` do navegador; o simples acesso à propriedade já pode lançar (armazenamento bloqueado). */
export const browserSaveStorage = (): SaveStorage | null => window.localStorage;
