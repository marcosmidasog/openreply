import { oauthMetadata } from "@/lib/oauth/server";

export function GET() {
  return Response.json(oauthMetadata(), { headers: { "Cache-Control": "no-store" } });
}
