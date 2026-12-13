import xpContent from "../content/xp.json";
import type { AccountApi } from "../viewkit/account";
import type { AccountStorage } from "../viewkit/account";
import type { AccountSummary, ApiResult, ReportRequest, ReportResponse, XpPublicConfig } from "../viewkit/account/types";

/** localStorage de mentira com `removeItem` (a chave da conta é removida quando ninguém está logado). */
export class Store implements AccountStorage {
  readonly data = new Map<string, string>();
  getItem(key: string) { return this.data.get(key) ?? null; }
  setItem(key: string, value: string) { this.data.set(key, value); }
  removeItem(key: string) { this.data.delete(key); }
  /** Tudo que há guardado, num texto só (para provar que nenhuma credencial foi parar ali). */
  dump() { return [...this.data].map(([key, value]) => `${key}=${value}`).join("\n"); }
}

const config: XpPublicConfig = {
  provisional: true,
  achievementXp: xpContent.achievementXp,
  achievements: xpContent.achievements.map(({ id, name, description }) => ({ id, name, description })),
};

interface User { id: string; email: string; password: string; name: string; xp: number; achievements: string[] }

/**
 * Servidor de contas em memória: o MESMO contrato da API real (idempotência por (gameId, lugar, semana), fim uma vez,
 * conquistas uma vez por conta, 16 XP por semana no máximo), sem rede. Serve para testar o controlador e a interface.
 */
export class FakeServer {
  users: User[] = [];
  /** Sessões abertas: token (ou "cookie") → id do usuário. */
  sessions = new Map<string, string>();
  cookie: string | null = null;
  down = false;
  failNext = 0;
  weeks = new Set<string>();
  ends = new Set<string>();
  reports: { request: ReportRequest; as: string }[] = [];
  google = true;
  passwordReset = false;
  private seq = 0;

  constructor(private readonly legacyXp = false) {}

  addUser(email: string, password: string, name = "Ana"): User {
    const user = { id: `u${++this.seq}`, email, password, name, xp: 0, achievements: [] };
    this.users.push(user);
    return user;
  }

  summary(user: User): AccountSummary {
    let level = 1;
    let rest = user.xp;
    while (rest >= 100 + 50 * (level - 1)) {
      rest -= 100 + 50 * (level - 1);
      level += 1;
    }
    return {
      id: user.id, displayName: user.name, email: user.email, emailVerified: false, hasPassword: true, googleLinked: false, xp: user.xp,
      level: { level, into: rest, needed: 100 + 50 * (level - 1), title: level >= 5 ? "Morador" : "Recém-chegado" },
      achievements: user.achievements.map((id) => ({ id, earnedAt: "2026-12-05T00:00:00.000Z" })),
    };
  }

  private gate<T>(): ApiResult<T> | null {
    if (this.down) return { ok: false, kind: "offline", status: 0, code: "offline", message: "Contas indisponíveis." };
    if (this.failNext > 0) {
      this.failNext -= 1;
      return { ok: false, kind: "offline", status: 502, code: "offline", message: "Contas indisponíveis." };
    }
    return null;
  }

  private who(bearer?: string): User | null {
    const id = this.sessions.get(bearer ?? this.cookie ?? "");
    return this.users.find((user) => user.id === id) ?? null;
  }

  api(): AccountApi {
    const ok = <T>(data: T): ApiResult<T> => ({ ok: true, data });
    const bad = <T>(kind: "unauthenticated" | "refused", code: string, message: string): ApiResult<T> => ({ ok: false, kind, status: kind === "refused" ? 409 : 401, code, message });
    const achievements = config.achievements.filter(({ id }) => !this.legacyXp || id !== "long_game");
    return {
      providers: async () => this.gate() ?? ok({ google: this.google, passwordReset: this.passwordReset, emailVerification: false }),
      config: async () => this.gate() ?? ok({ ...config, achievements }),
      me: async (bearer) => {
        const blocked = this.gate<{ account: AccountSummary | null }>();
        if (blocked) return blocked;
        const user = this.who(bearer);
        return ok({ account: user ? this.summary(user) : null });
      },
      register: async (input) => {
        const blocked = this.gate<{ ok: true }>();
        if (blocked) return blocked;
        if (!this.users.some((user) => user.email === input.email)) this.addUser(input.email, input.password, input.displayName || "Jogador");
        return ok({ ok: true });
      },
      login: async (input, mode) => {
        const blocked = this.gate<{ account: AccountSummary; token?: string }>();
        if (blocked) return blocked;
        const user = this.users.find((entry) => entry.email === input.email && entry.password === input.password);
        if (!user) return bad("unauthenticated", "credenciais_invalidas", "E-mail ou senha incorretos.");
        if (mode === "token") {
          const token = `tok-${++this.seq}`;
          this.sessions.set(token, user.id);
          return ok({ account: this.summary(user), token });
        }
        this.cookie = `cookie-${++this.seq}`;
        this.sessions.set(this.cookie, user.id);
        return ok({ account: this.summary(user) });
      },
      logout: async (bearer) => {
        this.sessions.delete(bearer ?? this.cookie ?? "");
        if (!bearer) this.cookie = null;
        return ok({ ok: true });
      },
      googlePending: async () => bad("unauthenticated", "sem_pedido", "Nada pendente."),
      googleLink: async () => bad("unauthenticated", "sem_pedido", "Nada pendente."),
      forgot: async () => ok({ ok: true }),
      reset: async () => ok({ ok: true }),
      verifyEmail: async () => ok({ ok: true }),
      report: async (request, bearer) => {
        const blocked = this.gate<ReportResponse>();
        if (blocked) return blocked;
        const user = this.who(bearer);
        if (!user) return bad("unauthenticated", "nao_autenticado", "Entre na sua conta.");
        this.reports.push({ request, as: user.id });
        if (request.achievements.some((id) => !achievements.some((entry) => entry.id === id))) {
          return bad("refused", "unknown_achievement", "Conquista desconhecida.");
        }
        const awards: ReportResponse["awards"][number][] = [];
        let duplicate = false;
        if (request.kind === "week") {
          const key = `${request.gameId}:${request.seat}:${request.week}`;
          if (this.weeks.has(key)) duplicate = true;
          else {
            this.weeks.add(key);
            const items = [request.meals, request.leisure, request.noBurnout, request.noHospital].filter(Boolean).length;
            awards.push({ kind: "week", xp: Math.min(16, 10 + 2 * items) });
          }
        } else if (request.kind === "end") {
          const key = `${request.gameId}:${request.seat}`;
          if (this.ends.has(key)) duplicate = true;
          else {
            this.ends.add(key);
            awards.push({ kind: "end", xp: 50 + ([0, 40, 25, 15, 5][request.place] ?? 0) + (request.objectiveDone ? 30 : 0) + Math.min(29, Math.floor(request.score / 20)) });
          }
        }
        for (const id of request.achievements) {
          if (!user.achievements.includes(id)) {
            user.achievements.push(id);
            awards.push({ kind: "achievement", xp: 25, ref: id });
          }
        }
        user.xp += awards.reduce((sum, award) => sum + award.xp, 0);
        return ok({ duplicate, awards, xp: user.xp, level: this.summary(user).level });
      },
      exportData: async () => ok({ exported: true }),
      deleteAccount: async () => {
        const user = this.who();
        this.users = this.users.filter((entry) => entry !== user);
        this.cookie = null;
        return ok({ ok: true });
      },
    };
  }
}

/** Deixa as promessas pendentes (envios do controlador) terminarem. */
export const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};
