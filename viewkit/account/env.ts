import { createAccountApi } from "./api";
import { createAccountController } from "./controller";
import type { AccountController } from "./controller";
import { browserAccountStorage } from "./gamekey";
import type { AccountStorage } from "./gamekey";

/**
 * Liga as contas só se o build trouxe a URL da API (`VITE_API_URL`). Sem ela devolve `null`: o jogo fica 100%
 * convidado, sem botão Conta, sem nenhuma requisição de rede e sem gravar nada de conta no navegador.
 */
export function accountsFromEnv(
  apiUrl: string | undefined,
  deps: { storage?: () => AccountStorage | null; fetch?: typeof fetch } = {},
): AccountController | null {
  const base = (apiUrl ?? "").trim().replace(/\/+$/, "");
  if (base === "") return null;
  return createAccountController({
    api: createAccountApi(`${base}/api`, deps.fetch),
    googleUrl: `${base}/api/auth/google/start`,
    storage: deps.storage ?? browserAccountStorage,
  });
}
