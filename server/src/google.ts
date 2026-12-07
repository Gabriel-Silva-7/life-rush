import { createRemoteJWKSet, jwtVerify } from "jose";
import type { JWTVerifyGetKey } from "jose";
import type { GoogleConfig } from "./config.js";

// Login com Google (OpenID Connect): authorization code + PKCE (S256) + state + nonce. O id_token é validado pelas
// chaves públicas do Google (assinatura RS256, iss, aud, exp) e o nonce tem de bater com o da tentativa.

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
export const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

export interface GoogleClaims {
  readonly sub: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly name: string;
}

export interface GoogleClient {
  authorizeUrl(params: { state: string; nonce: string; codeChallenge: string }): string;
  /** Troca o código (com o verifier do PKCE) pelo id_token. */
  exchange(code: string, codeVerifier: string): Promise<string>;
  /** Valida o id_token e devolve as claims; lança se algo não bater. */
  verify(idToken: string, nonce: string): Promise<GoogleClaims>;
}

export async function verifyGoogleIdToken(idToken: string, options: { jwks: JWTVerifyGetKey; clientId: string; nonce: string }): Promise<GoogleClaims> {
  const { payload } = await jwtVerify(idToken, options.jwks, {
    issuer: GOOGLE_ISSUERS,
    audience: options.clientId,
    algorithms: ["RS256"],
    requiredClaims: ["exp", "iat", "sub", "nonce"],
    clockTolerance: 30,
  });
  if (payload.nonce !== options.nonce) throw new Error("nonce não confere");
  const email = typeof payload.email === "string" ? payload.email : "";
  if (!payload.sub || !email) throw new Error("id_token sem sub ou e-mail");
  return { sub: payload.sub, email, emailVerified: payload.email_verified === true, name: typeof payload.name === "string" ? payload.name : "" };
}

export function createGoogleClient(config: GoogleConfig, deps: { fetch?: typeof fetch; jwks?: JWTVerifyGetKey } = {}): GoogleClient {
  const http = deps.fetch ?? fetch;
  const jwks = deps.jwks ?? createRemoteJWKSet(new URL(JWKS_URL));
  return {
    authorizeUrl({ state, nonce, codeChallenge }) {
      const url = new URL(AUTH_URL);
      url.search = new URLSearchParams({
        response_type: "code",
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        scope: "openid email profile",
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
        prompt: "select_account",
      }).toString();
      return url.toString();
    },
    async exchange(code, codeVerifier) {
      const response = await http(TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          code_verifier: codeVerifier,
          client_id: config.clientId,
          client_secret: config.clientSecret,
          redirect_uri: config.redirectUri,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error(`troca de código recusada (${response.status})`);
      const body = (await response.json()) as { id_token?: unknown };
      if (typeof body.id_token !== "string") throw new Error("resposta sem id_token");
      return body.id_token;
    },
    verify: (idToken, nonce) => verifyGoogleIdToken(idToken, { jwks, clientId: config.clientId, nonce }),
  };
}
