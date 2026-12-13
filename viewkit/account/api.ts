import type { AccountSummary, ApiResult, Providers, ReportRequest, ReportResponse, XpPublicConfig } from "./types";

// Cliente da API de contas. A base vem do build (VITE_API_URL); as chamadas levam o cookie de sessão (`credentials:
// "include"`, a API fica em outra origem do mesmo domínio). Se a API não responde, o resultado é `offline` e o jogo não
// muda em nada. Nenhuma credencial é guardada aqui: a sessão principal é um cookie httpOnly (o JS nem a vê) e a de um
// lugar extra do hot-seat é um token que o controlador só mantém em memória.

export interface AccountApi {
  providers(): Promise<ApiResult<Providers>>;
  config(): Promise<ApiResult<XpPublicConfig>>;
  me(bearer?: string): Promise<ApiResult<{ account: AccountSummary | null }>>;
  register(input: { email: string; password: string; displayName: string }): Promise<ApiResult<{ ok: true }>>;
  login(input: { email: string; password: string }, mode: "cookie" | "token"): Promise<ApiResult<{ account: AccountSummary; token?: string }>>;
  logout(bearer?: string): Promise<ApiResult<{ ok: true }>>;
  googlePending(): Promise<ApiResult<{ email: string }>>;
  googleLink(password: string): Promise<ApiResult<{ account: AccountSummary }>>;
  forgot(email: string): Promise<ApiResult<{ ok: true }>>;
  reset(input: { token: string; password: string }): Promise<ApiResult<{ ok: true }>>;
  verifyEmail(token: string): Promise<ApiResult<{ ok: true }>>;
  report(request: ReportRequest, bearer?: string): Promise<ApiResult<ReportResponse>>;
  exportData(): Promise<ApiResult<unknown>>;
  deleteAccount(input: { password?: string }): Promise<ApiResult<{ ok: true }>>;
}

type Fetch = typeof fetch;

/** `base`: a URL da API até o prefixo, por exemplo `https://api.exemplo.com/api`. */
export function createAccountApi(base: string, fetchImpl: Fetch = (...args) => fetch(...args)): AccountApi {
  async function call<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown, bearer?: string): Promise<ApiResult<T>> {
    let response: Response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        method,
        credentials: "include",
        headers: { accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }), ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      return { ok: false, kind: "offline", status: 0, code: "offline", message: "Contas indisponíveis." };
    }
    let json: unknown = null;
    try {
      json = await response.json();
    } catch {
      json = null;
    }
    if (response.ok) return json === null ? { ok: false, kind: "offline", status: response.status, code: "resposta_invalida", message: "Contas indisponíveis." } : { ok: true, data: json as T };
    const error = (json && typeof json === "object" ? json : {}) as { error?: string; message?: string; retryAfter?: number };
    const status = response.status;
    // Proxy fora do ar / servidor reiniciando: 502-504 e respostas sem o formato da API contam como "indisponível".
    const kind = status === 401 ? "unauthenticated" : status === 429 ? "limited" : status >= 502 && status <= 504 ? "offline" : status >= 500 ? "error" : "refused";
    return {
      ok: false,
      kind,
      status,
      code: error.error ?? "erro",
      message: kind === "offline" ? "Contas indisponíveis." : (error.message ?? "Algo deu errado."),
      ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}),
    };
  }
  return {
    providers: () => call("GET", "/auth/providers"),
    config: () => call("GET", "/xp/config"),
    me: (bearer) => call("GET", "/auth/me", undefined, bearer),
    register: (input) => call("POST", "/auth/register", input),
    login: (input, mode) => call("POST", "/auth/login", { ...input, ...(mode === "token" ? { mode } : {}) }),
    logout: (bearer) => call("POST", "/auth/logout", {}, bearer),
    googlePending: () => call("GET", "/auth/google/pending"),
    googleLink: (password) => call("POST", "/auth/google/link", { password }),
    forgot: (email) => call("POST", "/auth/password/forgot", { email }),
    reset: (input) => call("POST", "/auth/password/reset", input),
    verifyEmail: (token) => call("POST", "/auth/email/verify", { token }),
    report: (request, bearer) => call("POST", "/xp/report", request, bearer),
    exportData: () => call("GET", "/account/export"),
    deleteAccount: (input) => call("DELETE", "/account", { confirm: "EXCLUIR", ...input }),
  };
}
