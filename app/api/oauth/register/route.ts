import { OAuthError, registerClient } from "@/lib/oauth/server";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    return Response.json(registerClient(body), { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const e = error instanceof OAuthError ? error : new OAuthError("server_error", "Registration failed", 500);
    return Response.json({ error: e.code, error_description: e.message }, { status: e.status });
  }
}
