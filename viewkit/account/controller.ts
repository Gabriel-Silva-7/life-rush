import type { Session } from "../../rules";
import type { AccountApi } from "./api";
import { readGameKey, writeGameKey } from "./gamekey";
import type { AccountStorage, GameKey } from "./gamekey";
import { emptyTrack, evaluateSeat } from "./progress";
import type { SeatTrack } from "./progress";
import type { AccountSummary, Award, Providers, XpPublicConfig } from "./types";

// Controlador de contas: um armazém externo (como o motor de som), fora do React. Faz três coisas:
//  1. a conta do navegador (cookie httpOnly) e, no hot-seat, contas de lugares extras (token SÓ em memória);
//  2. `observe(session)`: lê o estado da partida depois de cada transição e envia o que foi cumprido (XP e conquistas);
//  3. os avisos discretos ("+XP", "Conquista!").
// Nunca altera a partida. Se a API cai, tudo que é de conta fica quieto e o jogo segue (só "contas indisponíveis").

export type Availability = "checking" | "available" | "unavailable";
export type SeatChoice = "guest" | "main" | "other";

export interface Toast {
  readonly id: number;
  readonly kind: "xp" | "achievement";
  readonly text: string;
}

export interface AccountState {
  readonly availability: Availability;
  readonly providers: Providers;
  readonly config: XpPublicConfig | null;
  readonly main: AccountSummary | null;
  /** E-mail da conta local que o Google pediu para vincular (pede a senha). */
  readonly pendingLink: string | null;
  /** Contas de lugares extras (hot-seat): só o nome. O token nunca sai do controlador. */
  readonly seatLogins: Readonly<Record<number, { readonly displayName: string }>>;
  readonly choices: Readonly<Record<number, SeatChoice>>;
  readonly toasts: readonly Toast[];
  readonly notice: string | null;
  /** Link de redefinição de senha aberto (o token é descartado da URL na hora). */
  readonly resetToken: string | null;
  /** Algo pede para abrir a tela Conta (voltar do Google, link de e-mail). */
  readonly panelRequest: boolean;
  /** Há contas ligadas à partida em andamento. */
  readonly tracking: boolean;
}

export type Outcome = { readonly ok: true } | { readonly ok: false; readonly message: string };

interface Binding {
  readonly slot: number;
  readonly via: "main" | "seat";
  readonly token?: string;
  readonly owner: string;
  readonly name: string;
}

interface Runtime {
  readonly gameId: string;
  readonly seed: number;
  readonly humans: number;
  readonly bindings: ReadonlyMap<number, Binding>;
  tracks: Map<number, SeatTrack>;
}

export interface ControllerDeps {
  readonly api: AccountApi;
  readonly storage: () => AccountStorage | null;
  /** Endereço que inicia o login com Google (navegação completa, não `fetch`). */
  readonly googleUrl?: string;
  readonly newId?: () => string;
  readonly toastMs?: number;
}

export interface AccountController {
  readonly googleUrl: string;
  getState(): AccountState;
  subscribe(listener: () => void): () => void;
  init(): Promise<void>;
  handleUrl(search: string): string;
  observe(session: Session): void;
  gameStarted(session: Session): void;
  gameResumed(session: Session): void;
  login(email: string, password: string): Promise<Outcome>;
  register(input: { email: string; password: string; displayName: string }): Promise<Outcome>;
  logout(): Promise<void>;
  linkGoogle(password: string): Promise<Outcome>;
  forgot(email: string): Promise<Outcome>;
  resetPassword(password: string): Promise<Outcome>;
  seatLogin(slot: number, email: string, password: string): Promise<Outcome>;
  seatLogout(slot: number): Promise<void>;
  choose(slot: number, choice: SeatChoice): void;
  refresh(): Promise<void>;
  exportData(): Promise<{ ok: true; data: unknown } | { ok: false; message: string }>;
  deleteAccount(password: string): Promise<Outcome>;
  dismissToast(id: number): void;
  clearNotice(): void;
  ackPanelRequest(): void;
}

const RETRY_MS = [5_000, 15_000, 45_000, 60_000];
const MAX_RETRIES = 10;

const errorNotes: Readonly<Record<string, string>> = {
  cancelado: "O login com o Google foi cancelado.",
  estado: "Não foi possível concluir o login com o Google. Tente de novo.",
  token: "Não foi possível validar o login com o Google. Tente de novo.",
  email_nao_verificado: "O Google informou que esse e-mail não está verificado.",
};

export function createAccountController(deps: ControllerDeps): AccountController {
  const { api } = deps;
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const toastMs = deps.toastMs ?? 5_000;
  const listeners = new Set<() => void>();
  const seatTokens = new Map<number, { token: string; account: AccountSummary }>();
  const flushing = new Set<number>();
  const retries = new Map<number, { count: number; timer: ReturnType<typeof setTimeout> }>();
  let runtime: Runtime | null = null;
  let toastSeq = 0;
  let ready: Promise<void> = Promise.resolve();

  let state: AccountState = {
    availability: "checking",
    providers: { google: false, passwordReset: false, emailVerification: false },
    config: null,
    main: null,
    pendingLink: null,
    seatLogins: {},
    choices: {},
    toasts: [],
    notice: null,
    resetToken: null,
    panelRequest: false,
    tracking: false,
  };

  function set(patch: Partial<AccountState>) {
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener();
  }

  const mapSeatLogins = () => Object.fromEntries([...seatTokens].map(([slot, entry]) => [slot, { displayName: entry.account.displayName }]));

  function persist() {
    if (!runtime) return;
    const key: GameKey = { v: 1, gameId: runtime.gameId, seed: runtime.seed, seats: Object.fromEntries([...runtime.tracks].map(([slot, track]) => [String(slot), track])) };
    writeGameKey(deps.storage(), key);
  }

  function toast(kind: Toast["kind"], text: string) {
    const id = ++toastSeq;
    set({ toasts: [...state.toasts, { id, kind, text }].slice(-4) });
    setTimeout(() => dismiss(id), toastMs);
  }
  const dismiss = (id: number) => {
    if (state.toasts.some((entry) => entry.id === id)) set({ toasts: state.toasts.filter((entry) => entry.id !== id) });
  };

  function achievementName(id: string): string {
    return state.config?.achievements.find((entry) => entry.id === id)?.name ?? id;
  }

  function celebrate(binding: Binding, awards: readonly Award[]) {
    const who = runtime && runtime.humans >= 2 ? `${binding.name}: ` : "";
    for (const award of awards) {
      if (award.kind === "achievement") toast("achievement", `${who}Conquista! ${achievementName(award.ref ?? "")}`);
      else toast("xp", `${who}+${award.xp} XP${award.kind === "end" ? " · fim da partida" : ""}`);
    }
  }

  function applyMain(patch: (main: AccountSummary) => AccountSummary) {
    if (state.main) set({ main: patch(state.main) });
  }

  function scheduleRetry(slot: number) {
    const entry = retries.get(slot) ?? { count: 0, timer: undefined as unknown as ReturnType<typeof setTimeout> };
    if (entry.count >= MAX_RETRIES) return;
    clearTimeout(entry.timer);
    const timer = setTimeout(() => void flush(slot), RETRY_MS[Math.min(entry.count, RETRY_MS.length - 1)]);
    retries.set(slot, { count: entry.count + 1, timer });
  }

  /** Envia, em ordem, o que está pendente do lugar. Para na primeira falha de rede (e tenta de novo depois). */
  async function flush(slot: number): Promise<void> {
    const current = runtime;
    const binding = current?.bindings.get(slot);
    if (!current || !binding || flushing.has(slot)) return;
    flushing.add(slot);
    try {
      for (;;) {
        const track = current.tracks.get(slot);
        const body = track?.pending[0];
        if (!track || !body) break;
        if (binding.via === "main" && state.main?.id !== binding.owner) break; // outra conta (ou ninguém): nada é creditado
        const result = await api.report({ ...body, gameId: current.gameId, seat: slot }, binding.token);
        if (runtime !== current) return; // a partida mudou enquanto esperava
        if (result.ok || result.kind === "refused") {
          // Relê o registro: durante a espera `evaluate` pode ter enfileirado mais coisa (sempre no fim da lista).
          const latest = current.tracks.get(slot) ?? track;
          current.tracks.set(slot, { ...latest, pending: latest.pending.slice(1) });
          persist();
          retries.delete(slot);
          if (result.ok) {
            if (binding.via === "main") {
              const earned = result.data.awards.filter((award) => award.kind === "achievement" && award.ref);
              applyMain((main) => ({
                ...main,
                xp: result.data.xp,
                level: result.data.level,
                achievements: [...main.achievements, ...earned.map((award) => ({ id: award.ref!, earnedAt: new Date().toISOString() }))],
              }));
            }
            celebrate(binding, result.data.awards);
          }
          continue;
        }
        if (result.kind === "unauthenticated" && binding.via === "main") void refreshMe();
        else scheduleRetry(slot);
        break;
      }
    } finally {
      flushing.delete(slot);
    }
  }

  function evaluate(session: Session) {
    const game = session.game;
    if (!runtime || !game) return;
    let queued = false;
    for (const slot of runtime.bindings.keys()) {
      const track = runtime.tracks.get(slot);
      if (!track) continue;
      const { track: next, reports } = evaluateSeat(game, slot, track);
      if (next !== track) {
        runtime.tracks.set(slot, { ...next, pending: [...next.pending, ...reports] });
        queued = true;
      }
    }
    if (queued) persist();
    for (const slot of runtime.bindings.keys()) if ((runtime.tracks.get(slot)?.pending.length ?? 0) > 0) void flush(slot);
  }

  async function refreshMe(): Promise<void> {
    const result = await api.me();
    if (result.ok) set({ main: result.data.account, availability: "available" });
    else if (result.kind === "unauthenticated") set({ main: null, availability: "available" });
    else if (result.kind === "offline") set({ availability: "unavailable" });
  }

  async function login(email: string, password: string): Promise<Outcome> {
    const result = await api.login({ email, password }, "cookie");
    if (!result.ok) {
      if (result.kind === "offline") set({ availability: "unavailable" });
      return failure(result);
    }
    set({ main: result.data.account, availability: "available", notice: null });
    return { ok: true };
  }

  const failure = (result: { message: string; retryAfter?: number }): Outcome => ({
    ok: false,
    message: result.retryAfter ? `${result.message} Tente de novo em ${result.retryAfter} s.` : result.message,
  });

  return {
    googleUrl: deps.googleUrl ?? "/api/auth/google/start",
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    init() {
      ready = (async () => {
        const [providers, config, me] = await Promise.all([api.providers(), api.config(), api.me()]);
        if (!providers.ok && providers.kind === "offline") {
          set({ availability: "unavailable" });
          return;
        }
        set({
          availability: "available",
          providers: providers.ok ? providers.data : state.providers,
          config: config.ok ? config.data : null,
          main: me.ok ? me.data.account : null,
        });
      })();
      return ready;
    },

    /** Reconhece o que volta pela URL (Google, links de e-mail), descarta o parâmetro e devolve a query limpa. */
    handleUrl(search) {
      const params = new URLSearchParams(search);
      const conta = params.get("conta");
      const reset = params.get("redefinir");
      const verify = params.get("verificar");
      if (!conta && !reset && !verify) return search;
      const motivo = params.get("motivo");
      for (const key of ["conta", "motivo", "redefinir", "verificar"]) params.delete(key);
      if (reset) set({ resetToken: reset, panelRequest: true });
      if (conta === "ok") set({ notice: "Você entrou com o Google.", panelRequest: true });
      if (conta === "erro") set({ notice: errorNotes[motivo ?? ""] ?? errorNotes.estado, panelRequest: true });
      if (conta === "vincular") {
        void api.googlePending().then((result) => {
          if (result.ok) set({ pendingLink: result.data.email, panelRequest: true });
        });
      }
      if (verify) {
        void api.verifyEmail(verify).then((result) => set({ notice: result.ok ? "E-mail confirmado." : "Esse link não vale mais.", panelRequest: true }));
      }
      if (conta === "ok") void ready.then(refreshMe);
      const rest = params.toString();
      return rest ? `?${rest}` : "";
    },

    observe(session) {
      if (session.phase === "setup" || !session.game) {
        if (runtime) {
          for (const entry of retries.values()) clearTimeout(entry.timer);
          retries.clear();
          runtime = null;
          set({ tracking: false });
        }
        return;
      }
      evaluate(session);
    },

    gameStarted(session) {
      for (const entry of retries.values()) clearTimeout(entry.timer);
      retries.clear();
      runtime = null;
      const game = session.game;
      if (!game) return;
      const humans = game.players.flatMap((player, slot) => (player.kind === "human" ? [slot] : []));
      const bindings = new Map<number, Binding>();
      const used = new Set<string>();
      for (const slot of humans) {
        const choice = state.choices[slot] ?? (slot === humans[0] ? "main" : "guest");
        const name = game.players[slot].name;
        let binding: Binding | null = null;
        if (choice === "other" && seatTokens.has(slot)) {
          const entry = seatTokens.get(slot)!;
          binding = { slot, via: "seat", token: entry.token, owner: entry.account.id, name };
        } else if (choice === "main" && state.main) {
          binding = { slot, via: "main", owner: state.main.id, name };
        }
        // Uma conta ocupa um lugar só por partida.
        if (binding && !used.has(binding.owner)) {
          used.add(binding.owner);
          bindings.set(slot, binding);
        }
      }
      if (bindings.size === 0) {
        writeGameKey(deps.storage(), null);
        set({ tracking: false });
        return;
      }
      runtime = {
        gameId: newId(),
        seed: session.seed,
        humans: humans.length,
        bindings,
        tracks: new Map([...bindings].map(([slot, binding]) => [slot, emptyTrack(binding.owner, binding.via)])),
      };
      persist();
      set({ tracking: true });
      evaluate(session);
    },

    /** Retomar o save solo: só continua a contar se a chave local é desta mesma partida (semente) e desta conta. */
    gameResumed(session) {
      void ready.then(() => {
        runtime = null;
        const game = session.game;
        const key = readGameKey(deps.storage());
        const main = state.main;
        if (!game || !key || !main || key.seed !== session.seed) {
          set({ tracking: false });
          return;
        }
        const bindings = new Map<number, Binding>();
        const tracks = new Map<number, SeatTrack>();
        for (const [slotText, track] of Object.entries(key.seats)) {
          const slot = Number(slotText);
          if (track.via === "main" && track.owner === main.id && game.players[slot]?.kind === "human") {
            bindings.set(slot, { slot, via: "main", owner: main.id, name: game.players[slot].name });
            tracks.set(slot, track);
          }
        }
        if (bindings.size === 0) {
          set({ tracking: false });
          return;
        }
        runtime = { gameId: key.gameId, seed: key.seed, humans: 1, bindings, tracks };
        set({ tracking: true });
        evaluate(session);
      });
    },

    login,

    async register(input) {
      const result = await api.register(input);
      if (!result.ok) return failure(result);
      const entered = await login(input.email, input.password);
      return entered.ok ? entered : { ok: false, message: "Cadastro recebido, mas não foi possível entrar agora. Se você já tem conta com esse e-mail, use “Entrar”." };
    },

    async logout() {
      await api.logout();
      set({ main: null, pendingLink: null });
    },

    async linkGoogle(password) {
      const result = await api.googleLink(password);
      if (!result.ok) return failure(result);
      set({ main: result.data.account, pendingLink: null, notice: "Google vinculado à sua conta." });
      return { ok: true };
    },

    async forgot(email) {
      const result = await api.forgot(email);
      return result.ok ? { ok: true } : failure(result);
    },

    async resetPassword(password) {
      const token = state.resetToken;
      if (!token) return { ok: false, message: "Esse link não vale mais." };
      const result = await api.reset({ token, password });
      if (!result.ok) return failure(result);
      set({ resetToken: null, notice: "Senha trocada. Entre com a nova senha." });
      return { ok: true };
    },

    async seatLogin(slot, email, password) {
      const result = await api.login({ email, password }, "token");
      if (!result.ok) return failure(result);
      const { account, token } = result.data;
      const taken = state.main?.id === account.id || [...seatTokens].some(([other, entry]) => other !== slot && entry.account.id === account.id);
      if (!token || taken) {
        if (token) void api.logout(token);
        return { ok: false, message: "Essa conta já está em outro lugar desta partida." };
      }
      seatTokens.set(slot, { token, account });
      set({ seatLogins: mapSeatLogins(), choices: { ...state.choices, [slot]: "other" } });
      return { ok: true };
    },

    async seatLogout(slot) {
      const entry = seatTokens.get(slot);
      seatTokens.delete(slot);
      set({ seatLogins: mapSeatLogins(), choices: { ...state.choices, [slot]: "guest" } });
      if (entry) await api.logout(entry.token);
    },

    choose(slot, choice) {
      set({ choices: { ...state.choices, [slot]: choice } });
    },

    refresh: refreshMe,

    async exportData() {
      const result = await api.exportData();
      return result.ok ? { ok: true, data: result.data } : { ok: false, message: result.message };
    },

    async deleteAccount(password) {
      const result = await api.deleteAccount(password ? { password } : {});
      if (!result.ok) return failure(result);
      set({ main: null, notice: "Conta excluída. Seus dados foram apagados." });
      return { ok: true };
    },

    dismissToast: dismiss,
    clearNotice: () => set({ notice: null }),
    ackPanelRequest: () => set({ panelRequest: false }),
  };
}
