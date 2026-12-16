import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ store: new Map<string, string>(), create: vi.fn(), updateMany: vi.fn() }));
vi.mock("@/lib/queue/client", () => ({
  getRedisConnection: () => ({
    set: async (k: string, v: string) => { state.store.set(k, v); return "OK"; },
    getdel: async (k: string) => { const v = state.store.get(k) ?? null; state.store.delete(k); return v; },
  }),
}));
vi.mock("@/lib/db/client", () => ({ prisma: { serviceKey: { create: state.create, updateMany: state.updateMany } } }));

import { exchangeToken, issueCode, parseAuthorizeRequest, registerClient } from "../lib/oauth/server";

const verifier = "v".repeat(50);
const challenge = createHash("sha256").update(verifier).digest("base64url");
const redirect = "https://claude.ai/api/mcp/auth_callback";

beforeEach(() => {
  vi.clearAllMocks();
  state.store.clear();
  vi.stubEnv("NEXTAUTH_SECRET", "test-secret");
  vi.stubEnv("NEXTAUTH_URL", "https://dm.example.test");
  state.create.mockResolvedValue({ id: "key1" });
});

function authorize(clientId: string) {
  return parseAuthorizeRequest({
    client_id: clientId, redirect_uri: redirect, response_type: "code",
    code_challenge: challenge, code_challenge_method: "S256", state: "xyz",
  });
}

describe("OAuth server", () => {
  it("only registers Claude or loopback callbacks", () => {
    expect(() => registerClient({ redirect_uris: ["https://evil.example/cb"] })).toThrow();
    expect(registerClient({ redirect_uris: [redirect, "http://localhost:3333/cb"] }).client_id).toMatch(/^mdc_/);
  });

  it("rejects tampered client ids and unregistered redirects", () => {
    const { client_id } = registerClient({ redirect_uris: [redirect] });
    expect(() => authorize(client_id.slice(0, -2) + "xx")).toThrow();
    expect(() => parseAuthorizeRequest({ client_id, redirect_uri: "https://claude.ai/other", response_type: "code", code_challenge: challenge, code_challenge_method: "S256" })).toThrow();
  });

  it("exchanges a code once, with PKCE, for a workspace key and rotates refresh tokens", async () => {
    const { client_id } = registerClient({ redirect_uris: [redirect], client_name: "Claude" });
    const code = await issueCode(authorize(client_id), "ws1");
    const form = (extra: Record<string, string>) => new URLSearchParams({ client_id, redirect_uri: redirect, ...extra });

    await expect(exchangeToken(form({ grant_type: "authorization_code", code, code_verifier: "wrong".repeat(10) }))).rejects.toMatchObject({ code: "invalid_grant" });
    const code2 = await issueCode(authorize(client_id), "ws1");
    const tokens = await exchangeToken(form({ grant_type: "authorization_code", code: code2, code_verifier: verifier }));
    expect(tokens.access_token).toMatch(/^orp_[A-Za-z0-9_-]{43}$/);
    expect(state.create.mock.calls[0][0].data).toMatchObject({ workspaceId: "ws1", scopes: ["campaigns:read", "campaigns:write"] });
    await expect(exchangeToken(form({ grant_type: "authorization_code", code: code2, code_verifier: verifier }))).rejects.toMatchObject({ code: "invalid_grant" });

    const refreshed = await exchangeToken(new URLSearchParams({ grant_type: "refresh_token", client_id, refresh_token: tokens.refresh_token }));
    expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);
    expect(state.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: "key1" }) }));
    await expect(exchangeToken(new URLSearchParams({ grant_type: "refresh_token", client_id, refresh_token: tokens.refresh_token }))).rejects.toMatchObject({ code: "invalid_grant" });
  });
});
