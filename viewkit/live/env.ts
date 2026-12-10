import { createLiveApi } from "./api";
import type { LiveApi } from "./api";
import { openRoomSocket, socketUrl } from "./socket";
import type { RoomSocket, RoomSocketHandlers, SocketFactory } from "./socket";

// O online ao vivo ("Convidar amigos") só existe quando o build traz a URL da API (VITE_API_URL) E a chave VITE_LIVE=1.
// Sem as duas, nada dele aparece e não há nenhuma requisição de sala.

/** O que o online usa do navegador: área de transferência, compartilhar e a URL da página. Os testes trocam tudo. */
export interface LiveDeps {
  readonly fetch?: typeof fetch;
  readonly socket?: SocketFactory;
  /** Origem do jogo, para o link de convite (padrão: a da página). */
  readonly origin?: string;
  /** Copia o texto; `false` se o navegador não deixou. */
  readonly copy?: (text: string) => Promise<boolean>;
  /** Folha de compartilhar do aparelho; ausente quando o navegador não tem. */
  readonly share?: (data: { readonly title: string; readonly text: string; readonly url: string }) => Promise<"shared" | "cancelled" | "failed">;
  /** Põe (ou tira) o código da sala na barra de endereço, para recarregar a página voltar à sala. */
  readonly setRoomInUrl?: (code: string | null) => void;
  /** Recarrega a página (versão nova do jogo). */
  readonly reload?: () => void;
  /** Agenda `run` para daqui a `ms` (a espera da reconexão); devolve como cancelar. */
  readonly schedule?: (run: () => void, ms: number) => () => void;
  /** Relógio do aparelho, em ms (só mede quanto tempo a reconexão já tentou). */
  readonly now?: () => number;
  /** Número de 0 a 1 para variar a espera da reconexão. */
  readonly random?: () => number;
  /**
   * Avisa quando o aparelho volta (a aba fica visível de novo ou a rede volta): a reconexão tenta na hora, sem esperar.
   * Devolve como parar de avisar.
   */
  readonly onResume?: (run: () => void) => () => void;
}

export interface LiveClient {
  readonly api: LiveApi;
  readonly origin: string;
  connect(code: string, handlers: RoomSocketHandlers): RoomSocket;
  copy(text: string): Promise<boolean>;
  readonly share?: NonNullable<LiveDeps["share"]>;
  setRoomInUrl(code: string | null): void;
  reload(): void;
  schedule(run: () => void, ms: number): () => void;
  now(): number;
  random(): number;
  onResume(run: () => void): () => void;
}

const timer = (run: () => void, ms: number) => {
  const id = setTimeout(run, ms);
  return () => clearTimeout(id);
};

/** A aba volta a ficar visível (o celular corta a conexão em segundo plano) ou a rede volta. */
function resumeEvents(run: () => void): () => void {
  if (typeof document === "undefined" || typeof window === "undefined") return () => {};
  const visible = () => {
    if (document.visibilityState === "visible") run();
  };
  document.addEventListener("visibilitychange", visible);
  window.addEventListener("online", run);
  return () => {
    document.removeEventListener("visibilitychange", visible);
    window.removeEventListener("online", run);
  };
}

/** A chave VITE_LIVE liga o online: só "1" ou "true". */
export function liveFlagOn(flag: unknown): boolean {
  return typeof flag === "string" && /^(1|true)$/i.test(flag.trim());
}

/** O online desta build, ou `null` (sem VITE_API_URL ou sem VITE_LIVE=1). */
export function liveFromEnv(apiUrl: string | undefined, flag: unknown, deps: LiveDeps = {}): LiveClient | null {
  const base = (apiUrl ?? "").trim().replace(/\/+$/, "");
  if (base === "" || !liveFlagOn(flag)) return null;
  const api = `${base}/api`;
  const factory: SocketFactory = deps.socket ?? ((url) => new WebSocket(url) as unknown as ReturnType<SocketFactory>);
  return {
    api: createLiveApi(api, deps.fetch),
    origin: deps.origin ?? (typeof location === "undefined" ? "" : location.origin),
    connect: (code, handlers) => openRoomSocket(factory, socketUrl(api, code), handlers),
    copy: deps.copy ?? (async () => false),
    ...(deps.share ? { share: deps.share } : {}),
    setRoomInUrl: deps.setRoomInUrl ?? (() => {}),
    reload: deps.reload ?? (() => {}),
    schedule: deps.schedule ?? timer,
    now: deps.now ?? Date.now,
    random: deps.random ?? Math.random,
    onResume: deps.onResume ?? resumeEvents,
  };
}

/** As peças do navegador: `navigator.clipboard`, `navigator.share` (só se existir) e `history.replaceState`. */
export function browserLiveDeps(searchWithRoom: (search: string, code: string | null) => string): LiveDeps {
  const nav = typeof navigator === "undefined" ? undefined : navigator;
  return {
    origin: location.origin,
    copy: async (text) => {
      try {
        if (!nav?.clipboard) return false;
        await nav.clipboard.writeText(text);
        return true;
      } catch {
        return false;
      }
    },
    ...(nav && typeof nav.share === "function"
      ? {
          share: async (data: { title: string; text: string; url: string }) => {
            try {
              await nav.share(data);
              return "shared" as const;
            } catch (error) {
              return error instanceof DOMException && error.name === "AbortError" ? ("cancelled" as const) : ("failed" as const);
            }
          },
        }
      : {}),
    setRoomInUrl: (code) => {
      const search = searchWithRoom(location.search, code);
      history.replaceState(history.state, "", `${location.pathname}${search}${location.hash}`);
    },
    reload: () => location.reload(),
  };
}
