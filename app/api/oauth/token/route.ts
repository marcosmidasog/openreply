import { exchangeToken, OAuthError } from "@/lib/oauth/server";

export async function POST(request: Request) {
  try {
    const type = request.headers.get("content-type") ?? "";
    const form = type.includes("application/json")
      ? new URLSearchParams(Object.entries((await request.json()) as Record<string, string>))
      : new URLSearchParams(await request.text());
    const tokens = await exchangeToken(form);
    return Response.json(tokens, { headers: { "Cache-Control": "no-store", Pragma: "no-cache" } });
  } catch (error) {
    const e = error instanceof OAuthError ? error : new OAuthError("server_error", "Token request failed", 500);
    if (!(error instanceof OAuthError)) console.error("[oauth] token error", error);
    return Response.json(
      { error: e.code, error_description: e.message },
      { status: e.status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
