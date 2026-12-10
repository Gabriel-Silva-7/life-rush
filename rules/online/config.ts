import balance from "../../content/balance.json";
import online from "../../content/online.json";

// Os números da sala online, lidos de `content/online.json` e convertidos para ms. Nada de regra de jogo: só a sala.

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** Opções do relógio por vez (o anfitrião escolhe no saguão). */
export type ClockOption = "normal" | "fast" | "off";
export const clockOptions: readonly ClockOption[] = ["normal", "fast", "off"];

const clockSeconds = online.clock.options as Readonly<Record<ClockOption, number | null>>;

export const onlineConfig = {
  /** Versão do protocolo: toda mensagem leva `v`; outra versão recebe `outdated`. */
  protocolVersion: online.protocolVersion,
  /** Lugares da partida (sempre 4) e humanos no máximo. */
  seats: balance.hotSeat.participants,
  /** Humanos para o anfitrião poder começar. */
  minHumans: online.minHumans,
  /** Salas abertas ao mesmo tempo num servidor. */
  maxRooms: online.maxRooms,
  nameMaxLength: balance.hotSeat.nameMaxLength,
  /** Tempo fora até o `autoProfile` jogar pelo lugar. */
  autoAfterMs: online.autoAfterSeconds * SECOND,
  /** Tempo fora do anfitrião no saguão até o papel passar ao próximo humano. */
  hostHandoffMs: online.hostHandoffSeconds * SECOND,
  /** O relógio da vez começa no `ready` do jogador ou depois disto, o que vier primeiro. */
  readyGraceMs: online.readyGraceSeconds * SECOND,
  /** Intervalo do ping do servidor (a rede fecha conexões ociosas por volta de 100 s). */
  pingMs: online.pingSeconds * SECOND,
  /** Pings seguidos sem pong até a conexão ser dada como caída. */
  missedPongs: online.missedPongs,
  /** Reconexão do cliente: uma espera por tentativa, depois `everyMs`; cada espera varia `jitter` para mais ou menos. */
  reconnect: {
    delaysMs: online.reconnect.delaysSeconds.map((seconds) => seconds * SECOND) as readonly number[],
    everyMs: online.reconnect.everySeconds * SECOND,
    jitter: online.reconnect.jitter,
    giveUpMs: online.reconnect.giveUpMinutes * MINUTE,
  },
  defaultClock: online.clock.default as ClockOption,
  roomLifetimeMs: online.roomLifetimeHours * 60 * MINUTE,
  noHumanCloseMs: online.noHumanCloseMinutes * MINUTE,
  lobbyExpireMs: online.lobbyExpireMinutes * MINUTE,
  endedKeepMs: online.endedKeepMinutes * MINUTE,
  /** Quantos `id` de ação por lugar a sala lembra (idempotência no reenvio). */
  recentActions: online.recentActions,
  maxMessageChars: online.message.maxChars,
  maxString: online.message.maxString,
  badMessagesBeforeClose: online.message.badMessagesBeforeClose,
  codeAlphabet: online.code.alphabet,
  codeLength: online.code.length,
} as const;

/** Tempo por vez de uma opção do relógio, em ms; `null` = sem relógio. */
export function clockLimitMs(option: ClockOption): number | null {
  const seconds = clockSeconds[option];
  return seconds === null ? null : seconds * SECOND;
}

/**
 * Espera antes da tentativa de reconexão número `attempt` (0 = a primeira): crescente pela lista e depois fixa, variando
 * `jitter` para mais ou para menos com `random` (de 0 a 1) para que os aparelhos de uma sala não voltem todos juntos.
 */
export function reconnectDelayMs(attempt: number, random: number): number {
  const { delaysMs, everyMs, jitter } = onlineConfig.reconnect;
  const base = delaysMs[Math.max(0, Math.trunc(attempt))] ?? everyMs;
  const spread = Math.min(1, Math.max(0, random)) * 2 - 1;
  return Math.max(0, Math.round(base * (1 + jitter * spread)));
}

/** O servidor pode abrir mais uma sala com `open` salas abertas? */
export function canOpenRoom(open: number): boolean {
  return open < onlineConfig.maxRooms;
}

/** O texto tem a forma de um código de sala (6 símbolos do alfabeto sem ambíguos). */
export function isRoomCode(text: string): boolean {
  return text.length === onlineConfig.codeLength && [...text].every((char) => onlineConfig.codeAlphabet.includes(char));
}

/**
 * Código de sala a partir de inteiros aleatórios (o servidor usa `crypto.randomInt`; aqui não há fonte de acaso). Cada
 * inteiro escolhe um símbolo (módulo o tamanho do alfabeto).
 */
export function roomCodeFrom(draws: readonly number[]): string {
  const alphabet = onlineConfig.codeAlphabet;
  if (draws.length < onlineConfig.codeLength) throw new Error("Faltam sorteios para o código da sala.");
  return draws
    .slice(0, onlineConfig.codeLength)
    .map((draw) => alphabet[((Math.trunc(draw) % alphabet.length) + alphabet.length) % alphabet.length])
    .join("");
}
