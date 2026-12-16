import { protectedResourceMetadata } from "@/lib/oauth/server";

export function GET() {
  return Response.json(protectedResourceMetadata(), { headers: { "Cache-Control": "no-store" } });
}
