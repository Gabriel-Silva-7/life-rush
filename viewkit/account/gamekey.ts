import type { SeatTrack } from "./progress";

// Chave local da conta: `vj26.account.game` guarda, para a partida em curso, o gameId (UUID novo a cada partida), a
// semente e o registro por lugar (semanas já enviadas, conquistas já pedidas, envios pendentes). NUNCA guarda senha,
// token de sessão nem cookie. É separada de `vj26.save` (o formato do save não muda) e de `vj26.sound`.

export const ACCOUNT_GAME_KEY = "vj26.account.game";

export interface AccountStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface GameKey {
  readonly v: 1;
  readonly gameId: string;
  readonly seed: number;
  readonly seats: Readonly<Record<string, SeatTrack>>;
}

export const browserAccountStorage = (): AccountStorage | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function validTrack(value: unknown): value is SeatTrack {
  if (!isRecord(value)) return false;
  return (
    typeof value.owner === "string" &&
    (value.via === "main" || value.via === "seat") &&
    Number.isInteger(value.lastWeek) &&
    typeof value.contiguous === "boolean" &&
    typeof value.burnout === "boolean" &&
    typeof value.moneyNegative === "boolean" &&
    typeof value.ended === "boolean" &&
    Array.isArray(value.claimed) && value.claimed.every((id) => typeof id === "string") &&
    Array.isArray(value.pending) && value.pending.every(isRecord)
  );
}

/** Lê e valida a chave; qualquer coisa fora do formato vira `null` (sem apagar, sem lançar). */
export function readGameKey(storage: AccountStorage | null): GameKey | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(ACCOUNT_GAME_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.v !== 1 || typeof parsed.gameId !== "string" || !UUID.test(parsed.gameId) || !Number.isInteger(parsed.seed) || !isRecord(parsed.seats)) return null;
    for (const track of Object.values(parsed.seats)) if (!validTrack(track)) return null;
    return parsed as unknown as GameKey;
  } catch {
    return null;
  }
}

/** Grava a chave. Lugares de conta extra (token só em memória) não entram: o hot-seat não é retomável. */
export function writeGameKey(storage: AccountStorage | null, key: GameKey | null): void {
  if (!storage) return;
  try {
    if (key === null) {
      storage.removeItem(ACCOUNT_GAME_KEY);
      return;
    }
    const seats = Object.fromEntries(Object.entries(key.seats).filter(([, track]) => track.via === "main"));
    if (Object.keys(seats).length === 0) storage.removeItem(ACCOUNT_GAME_KEY);
    else storage.setItem(ACCOUNT_GAME_KEY, JSON.stringify({ ...key, seats }));
  } catch {
    // Armazenamento bloqueado ou cheio: a conta segue em memória nesta aba.
  }
}
