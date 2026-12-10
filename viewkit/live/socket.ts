import { currentContentVersion } from "../../rules";
import { PROTOCOL_VERSION } from "../../rules/online";
import type { ClientMessage, ServerMessage } from "../../rules/online";

// A conexão ao vivo de uma sala. O navegador manda sozinho o cookie do lugar e o `Origin` no upgrade; aqui só abrimos o
// socket, mandamos o `hello` (versão do protocolo e do conteúdo) e repassamos as mensagens do servidor já lidas. O
// cliente só manda intenções; tudo o que mostra vem do servidor.

/** O mínimo de um WebSocket que usamos (o do navegador, ou um falso nos testes). */
export interface SocketLike {
  readonly readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onclose: ((event: { readonly code: number; readonly reason: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type SocketFactory = (url: string) => SocketLike;

/** Mensagens que o cliente manda (o `v` entra aqui). */
export type Outbound = ClientMessage extends infer M ? (M extends { readonly v: number } ? Omit<M, "v"> : never) : never;

export interface RoomSocketHandlers {
  readonly onMessage: (message: ServerMessage) => void;
  /** A conexão fechou sem que este lado pedisse (queda, servidor reiniciando, tirado da sala...). */
  readonly onClose: (code: number, reason: string) => void;
}

export interface RoomSocket {
  send(message: Outbound): boolean;
  /** A conexão está aberta agora. */
  isOpen(): boolean;
  /** Fecha por vontade deste lado (sem chamar `onClose`). */
  close(): void;
}

const OPEN = 1;

/** Lê uma mensagem do servidor. Só confere a forma geral; o resto é do servidor, que é a fonte da verdade. */
export function readServerMessage(data: unknown): ServerMessage | null {
  if (typeof data !== "string") return null;
  try {
    const raw = JSON.parse(data) as unknown;
    if (typeof raw !== "object" || raw === null || typeof (raw as { type?: unknown }).type !== "string") return null;
    return raw as ServerMessage;
  } catch {
    return null;
  }
}

/** `wss://` a partir da base da API (`https://` → `wss://`, `http://` → `ws://`). */
export function socketUrl(apiBase: string, code: string): string {
  return `${apiBase.replace(/^http/i, "ws")}/rooms/${encodeURIComponent(code)}/ws`;
}

export function openRoomSocket(factory: SocketFactory, url: string, handlers: RoomSocketHandlers): RoomSocket {
  const socket = factory(url);
  let closedByUs = false;
  const send = (message: Outbound): boolean => {
    if (socket.readyState !== OPEN) return false;
    socket.send(JSON.stringify({ v: PROTOCOL_VERSION, ...message }));
    return true;
  };
  socket.onopen = () => {
    send({ type: "hello", contentVersion: currentContentVersion() });
  };
  socket.onmessage = (event) => {
    if (closedByUs) return;
    const message = readServerMessage(event.data);
    if (message) handlers.onMessage(message);
  };
  socket.onclose = (event) => {
    if (!closedByUs) handlers.onClose(event.code, event.reason);
  };
  socket.onerror = () => {};
  return {
    send,
    isOpen: () => !closedByUs && socket.readyState === OPEN,
    close() {
      if (closedByUs) return;
      closedByUs = true;
      socket.close(1000, "bye");
    },
  };
}
