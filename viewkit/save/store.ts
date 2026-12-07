import { decodeSave, encodeSave, saveInfo, slotCount, slotInfo } from "../../rules";
import type { SaveInfo, SaveProblem, SaveRefusal, Session, SlotInfo } from "../../rules";

// Salvamento local: a ÚNICA ponte entre o formato de `rules/save.ts` e o `localStorage`. Sem rede, sem conta, sem
// biblioteca. As chaves são próprias (namespace vj26) e nunca são a do Som (`vj26.sound`). Só a partida SOLO (1 humano
// + 3 bots) é salva; partidas com 2+ humanos nunca tocam no armazenamento. Há o salvamento automático (uma chave) e
// três espaços manuais (uma chave cada): um espaço nunca toca no automático nem nos outros espaços, e cada um guarda
// o mesmo payload versionado.

/** Chave do salvamento automático (namespace vj26). A versão do formato vai dentro do payload. */
export const SAVE_STORAGE_KEY = "vj26.save";

/** Chave de um espaço manual (1 a `slotCount`). */
export const slotStorageKey = (slot: number): string => `${SAVE_STORAGE_KEY}.slot${slot}`;

export interface SaveStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Por que um save guardado não abre, no vocabulário da interface: texto danificado, versão/conteúdo que não cabe, ou 2+ humanos. */
export type BlockedKind = "corrupt" | "unsupported" | "not_solo";

interface Blocked {
  readonly kind: BlockedKind;
  readonly refusal: SaveRefusal;
  readonly problems: readonly SaveProblem[];
  /** O texto exatamente como está guardado (para o jogador baixar). */
  readonly raw: string;
}

/**
 * O que há guardado agora. `unavailable`: o navegador bloqueou o armazenamento (ou uma gravação anterior falhou, e o
 * que está lá pode estar velho). Os `Blocked` não são apagados ao ler. `ok` traz a sessão pronta para jogar, já migrada
 * e adaptada ao conteúdo de hoje.
 */
export type SaveLoad =
  | { readonly kind: "none" | "unavailable" }
  | ({ readonly kind: BlockedKind } & Blocked)
  | {
      readonly kind: "ok";
      readonly session: Session;
      readonly seenWeek: number;
      readonly name: string | null;
      /** “Não perguntar de novo” sobre horas sobrando ao encerrar a semana. */
      readonly skipLeftover: boolean;
      readonly info: SaveInfo;
      /** O conteúdo do jogo mudou depois de gravar, mas a partida cabe no de hoje. */
      readonly contentChanged: boolean;
    };

/** O que a lista de espaços mostra de cada um. */
export type SlotEntry =
  | { readonly slot: number; readonly kind: "empty" | "unavailable" }
  | ({ readonly slot: number; readonly kind: BlockedKind } & Blocked)
  | { readonly slot: number; readonly kind: "ok"; readonly info: SlotInfo };

/** `saved`; `failed` (armazenamento bloqueado/cheio, o jogo segue na aba); `conflict` (outra aba salvou antes, nada foi sobrescrito). */
export type SaveWrite = "saved" | "failed" | "conflict";

export interface SaveStore {
  /** Lê (e valida) o salvamento automático; também registra o que esta aba "viu", base do controle de duas abas. */
  load(): SaveLoad;
  /**
   * Grava a partida solo atual no salvamento automático, a menos que o armazenamento tenha mudado desde o último
   * `load`/`write` desta aba. Partida com 2+ humanos (ou configuração): não faz nada, nem lê o armazenamento (`saved`,
   * sem efeito). Se o texto já é o que está guardado, não grava de novo.
   */
  write(session: Session, seenWeek: number, skipLeftover?: boolean): SaveWrite;
  /** O texto do salvamento automático como está guardado (`null` se não há ou não dá para ler). */
  raw(): string | null;
  /** Os espaços manuais, do primeiro ao último. */
  slots(): readonly SlotEntry[];
  /** Lê (e valida) um espaço. */
  loadSlot(slot: number): SaveLoad;
  /** Grava a partida solo atual num espaço (substitui o que houver: quem chama confirma). Hot-seat e configuração: `skipped`. */
  saveSlot(slot: number, session: Session, seenWeek: number, name: string | null, skipLeftover?: boolean): SaveWrite | "skipped";
  /** Apaga um espaço (quem chama confirma). */
  deleteSlot(slot: number): "deleted" | "failed";
  /** O texto de um espaço como está guardado. */
  slotRaw(slot: number): string | null;
}

const blockedKind = (refusal: SaveRefusal): BlockedKind => (refusal === "corrupt" ? "corrupt" : refusal === "not_solo" ? "not_solo" : "unsupported");

function readText(text: string): SaveLoad {
  const parsed = decodeSave(text);
  if (parsed.ok) {
    return { kind: "ok", session: parsed.session, seenWeek: parsed.seenWeek, name: parsed.name, skipLeftover: parsed.skipLeftover, info: saveInfo(parsed.session), contentChanged: parsed.contentChanged };
  }
  return { kind: blockedKind(parsed.refusal), refusal: parsed.refusal, problems: parsed.problems, raw: text };
}

/**
 * O armazenamento pode lançar (bloqueado, modo privado): vira `null`. Controle de duas abas no salvamento automático: a
 * aba guarda o texto que leu ou gravou por último; antes de gravar, confere se o armazenamento ainda tem exatamente
 * esse texto. Se outra aba gravou no meio, esta NÃO sobrescreve (`conflict`): o jogo desta aba segue, só deixa de salvar.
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
  const read = (key: string): string | null | undefined => {
    try {
      const area = open();
      return area ? area.getItem(key) : undefined;
    } catch {
      return undefined;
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
      return raw === null ? { kind: "none" } : readText(raw);
    },
    write(session, seenWeek, skipLeftover = false) {
      const text = encodeSave(session, seenWeek, null, skipLeftover);
      if (text === null) return "saved";
      const area = open();
      try {
        if (!area) throw new Error("sem armazenamento");
        const stored = area.getItem(SAVE_STORAGE_KEY);
        if (stored !== known) return "conflict";
        if (stored !== text) area.setItem(SAVE_STORAGE_KEY, text);
      } catch {
        broken = true;
        return "failed";
      }
      known = text;
      broken = false;
      return "saved";
    },
    raw() {
      return read(SAVE_STORAGE_KEY) ?? null;
    },
    slots() {
      return Array.from({ length: slotCount }, (_, index): SlotEntry => {
        const slot = index + 1;
        const raw = read(slotStorageKey(slot));
        if (raw === undefined) return { slot, kind: "unavailable" };
        if (raw === null) return { slot, kind: "empty" };
        const load = readText(raw);
        if (load.kind === "ok") return { slot, kind: "ok", info: slotInfo(load.session, load.name) };
        return "raw" in load ? { slot, ...load } : { slot, kind: "unavailable" };
      });
    },
    loadSlot(slot) {
      const raw = read(slotStorageKey(slot));
      if (raw === undefined) return { kind: "unavailable" };
      return raw === null ? { kind: "none" } : readText(raw);
    },
    saveSlot(slot, session, seenWeek, name, skipLeftover = false) {
      const text = encodeSave(session, seenWeek, name, skipLeftover);
      if (text === null) return "skipped";
      try {
        const area = open();
        if (!area) throw new Error("sem armazenamento");
        area.setItem(slotStorageKey(slot), text);
        return "saved";
      } catch {
        return "failed";
      }
    },
    deleteSlot(slot) {
      try {
        const area = open();
        if (!area) throw new Error("sem armazenamento");
        area.removeItem(slotStorageKey(slot));
        return "deleted";
      } catch {
        return "failed";
      }
    },
    slotRaw(slot) {
      return read(slotStorageKey(slot)) ?? null;
    },
  };
}

/** O `localStorage` do navegador; o simples acesso à propriedade já pode lançar (armazenamento bloqueado). */
export const browserSaveStorage = (): SaveStorage | null => window.localStorage;
