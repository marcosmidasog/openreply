import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { getRedisConnection } from "@/lib/queue/client";
import { getBaseUrl } from "@/lib/env";
import { hashServiceToken, newServiceToken } from "@/lib/integrations/auth";

/**
 * Minimal OAuth 2.1 authorization server so Claude (web, desktop and mobile)
 * can connect to the MCP endpoint: dynamic client registration, the
 * authorization code flow with PKCE (S256), and refresh tokens.
 *
 * Access tokens are ordinary service keys, so the MCP endpoint keeps a single
 * way of authenticating and every connection shows up, revocable, with the
 * other keys. Clients are stateless: the client id carries its redirect URIs,
 * signed with the server secret.
 */

export const OAUTH_SCOPES = ["campaigns:read", "campaigns:write"] as const;
const ACCESS_TOKEN_DAYS = 30;
const REFRESH_TOKEN_SECONDS = 180 * 24 * 60 * 60;
const CODE_SECONDS = 10 * 60;

export class OAuthError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

function secret(): string {
  const value = process.env.NEXTAUTH_SECRET;
  if (!value) throw new OAuthError("server_error", "Server secret missing", 500);
  return value;
}

const sign = (payload: string) => createHmac("sha256", secret()).update(payload).digest("base64url");
const sha256 = (value: string) => createHash("sha256").update(value).digest("base64url");

export function oauthMetadata() {
  const base = getBaseUrl().replace(/\/$/, "");
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [...OAUTH_SCOPES],
  };
}

export function protectedResourceMetadata() {
  const base = getBaseUrl().replace(/\/$/, "");
  return {
    resource: `${base}/api/mcp`,
    authorization_servers: [base],
    scopes_supported: [...OAUTH_SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "Midas DM",
  };
}

/** Claude's own callbacks, plus loopback addresses for desktop and CLI clients. */
export function isAllowedRedirectUri(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash) return false;
  if (url.protocol === "https:") return url.hostname === "claude.ai" || url.hostname === "claude.com";
  return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
}

export function registerClient(body: unknown) {
  const input = (body ?? {}) as { redirect_uris?: unknown; client_name?: unknown };
  const redirectUris = Array.isArray(input.redirect_uris) ? input.redirect_uris : [];
  if (
    redirectUris.length === 0 ||
    redirectUris.length > 5 ||
    !redirectUris.every((uri) => typeof uri === "string" && isAllowedRedirectUri(uri))
  ) {
    throw new OAuthError("invalid_redirect_uri", "Only Claude callback URLs are allowed");
  }
  const name = typeof input.client_name === "string" ? input.client_name.slice(0, 80) : "Claude";
  const payload = Buffer.from(JSON.stringify({ r: redirectUris, n: name })).toString("base64url");
  return {
    client_id: `mdc_${payload}.${sign(payload)}`,
    client_name: name,
    redirect_uris: redirectUris as string[],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    client_id_issued_at: Math.floor(Date.now() / 1000),
  };
}

export function readClient(clientId: string | null | undefined): { redirectUris: string[]; name: string } {
  const match = clientId?.match(/^mdc_([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/);
  if (!match) throw new OAuthError("invalid_client", "Unknown client", 401);
  const [, payload, signature] = match;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    throw new OAuthError("invalid_client", "Unknown client", 401);
  }
  const data = JSON.parse(Buffer.from(payload, "base64url").toString()) as { r: string[]; n: string };
  return { redirectUris: data.r, name: data.n };
}

export type AuthorizeRequest = {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string | null;
  scopes: string[];
};

/** Validates the query of /oauth/authorize. Errors here must not redirect. */
export function parseAuthorizeRequest(params: Record<string, string | undefined>): AuthorizeRequest {
  const client = readClient(params.client_id);
  const redirectUri = params.redirect_uri ?? "";
  if (!client.redirectUris.includes(redirectUri) || !isAllowedRedirectUri(redirectUri)) {
    throw new OAuthError("invalid_request", "Redirect URI not registered for this client");
  }
  if (params.response_type !== "code") throw new OAuthError("unsupported_response_type", "Only code is supported");
  if (params.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(params.code_challenge ?? "")) {
    throw new OAuthError("invalid_request", "PKCE with S256 is required");
  }
  const requested = (params.scope ?? OAUTH_SCOPES.join(" ")).split(/\s+/).filter(Boolean);
  const scopes = requested.filter((scope): scope is (typeof OAUTH_SCOPES)[number] =>
    (OAUTH_SCOPES as readonly string[]).includes(scope),
  );
  return {
    clientId: params.client_id!,
    redirectUri,
    codeChallenge: params.code_challenge!,
    state: params.state ?? null,
    scopes: scopes.length > 0 ? scopes : [...OAUTH_SCOPES],
  };
}

export async function issueCode(request: AuthorizeRequest, workspaceId: string): Promise<string> {
  const code = randomBytes(32).toString("base64url");
  await getRedisConnection().set(
    `oauth:code:${sha256(code)}`,
    JSON.stringify({ ...request, workspaceId }),
    "EX",
    CODE_SECONDS,
  );
  return code;
}

async function issueTokens(workspaceId: string, clientName: string, scopes: string[], clientId: string) {
  const accessToken = newServiceToken();
  const key = await prisma.serviceKey.create({
    data: {
      workspaceId,
      name: `${clientName} (conector)`.slice(0, 100),
      tokenHash: hashServiceToken(accessToken),
      scopes,
      expiresAt: new Date(Date.now() + ACCESS_TOKEN_DAYS * 24 * 60 * 60 * 1000),
    },
  });
  const refreshToken = `mdr_${randomBytes(32).toString("base64url")}`;
  await getRedisConnection().set(
    `oauth:refresh:${sha256(refreshToken)}`,
    JSON.stringify({ workspaceId, clientId, scopes, keyId: key.id }),
    "EX",
    REFRESH_TOKEN_SECONDS,
  );
  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_DAYS * 24 * 60 * 60,
    refresh_token: refreshToken,
    scope: scopes.join(" "),
  };
}

export async function exchangeToken(form: URLSearchParams) {
  const grantType = form.get("grant_type");
  const clientId = form.get("client_id");
  const client = readClient(clientId);

  if (grantType === "authorization_code") {
    const code = form.get("code") ?? "";
    const raw = await getRedisConnection().getdel(`oauth:code:${sha256(code)}`);
    if (!raw) throw new OAuthError("invalid_grant", "Code is invalid or expired");
    const stored = JSON.parse(raw) as AuthorizeRequest & { workspaceId: string };
    if (stored.clientId !== clientId || stored.redirectUri !== form.get("redirect_uri")) {
      throw new OAuthError("invalid_grant", "Code was issued to another client");
    }
    if (sha256(form.get("code_verifier") ?? "") !== stored.codeChallenge) {
      throw new OAuthError("invalid_grant", "PKCE verification failed");
    }
    return issueTokens(stored.workspaceId, client.name, stored.scopes, clientId!);
  }

  if (grantType === "refresh_token") {
    const token = form.get("refresh_token") ?? "";
    const raw = await getRedisConnection().getdel(`oauth:refresh:${sha256(token)}`);
    if (!raw) throw new OAuthError("invalid_grant", "Refresh token is invalid or expired");
    const stored = JSON.parse(raw) as { workspaceId: string; clientId: string; scopes: string[]; keyId: string };
    if (stored.clientId !== clientId) throw new OAuthError("invalid_grant", "Refresh token belongs to another client");
    await prisma.serviceKey.updateMany({
      where: { id: stored.keyId, workspaceId: stored.workspaceId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return issueTokens(stored.workspaceId, client.name, stored.scopes, clientId!);
  }

  throw new OAuthError("unsupported_grant_type", "Unsupported grant type");
}
