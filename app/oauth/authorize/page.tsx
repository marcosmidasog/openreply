import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";
import { issueCode, OAuthError, parseAuthorizeRequest, readClient } from "@/lib/oauth/server";

export const metadata = { title: "Conectar con Midas DM", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Params = Record<string, string | undefined>;

function withQuery(base: string, values: Record<string, string | null>) {
  const url = new URL(base);
  for (const [key, value] of Object.entries(values)) if (value) url.searchParams.set(key, value);
  return url.toString();
}

async function decide(formData: FormData) {
  "use server";
  const params = Object.fromEntries(
    ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "scope"].map(
      (key) => [key, (formData.get(key) as string | null) ?? undefined],
    ),
  ) as Params;
  const request = parseAuthorizeRequest(params);
  if (formData.get("decision") !== "allow") {
    redirect(withQuery(request.redirectUri, { error: "access_denied", state: request.state }));
  }
  const context = await getCurrentWorkspaceContext();
  if (!context || !canManageWorkspace(context.role)) {
    redirect(withQuery(request.redirectUri, { error: "access_denied", state: request.state }));
  }
  const code = await issueCode(request, context.workspaceId);
  redirect(withQuery(request.redirectUri, { code, state: request.state }));
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-5 py-12">
      <div className="w-full max-w-sm">
        <p className="text-center font-display text-5xl font-semibold tracking-wide text-accent">
          Midas <span className="text-foreground">DM</span>
        </p>
        <div className="panel mt-8 rounded-xl p-6 sm:p-8">{children}</div>
      </div>
    </main>
  );
}

export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  let request;
  let clientName = "Claude";
  try {
    request = parseAuthorizeRequest(params);
    clientName = readClient(request.clientId).name || "Claude";
  } catch (error) {
    return (
      <Shell>
        <h1 className="text-lg font-medium">No se puede conectar</h1>
        <p className="mt-2 text-sm text-muted">
          {error instanceof OAuthError ? error.message : "Solicitud no válida."}
        </p>
      </Shell>
    );
  }

  const session = await auth();
  if (!session?.user) {
    const query = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => Boolean(e[1])));
    redirect(`/login?callbackUrl=${encodeURIComponent(`/oauth/authorize?${query}`)}`);
  }

  const context = await getCurrentWorkspaceContext();
  const canWrite = request.scopes.includes("campaigns:write");

  return (
    <Shell>
      <h1 className="text-lg font-medium">Conectar {clientName}</h1>
      <p className="mt-2 text-sm leading-6 text-muted">
        {clientName} podrá {canWrite ? "ver, crear, editar, pausar y reactivar" : "ver"} las campañas de{" "}
        <span className="text-foreground">{context?.workspace.name ?? "tu espacio"}</span>, sus estadísticas y tus
        posts recientes. No podrá borrar campañas ni leer tus mensajes.
      </p>
      <form action={decide} className="mt-6 flex gap-3">
        {["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "scope"].map(
          (key) =>
            params[key] ? <input key={key} type="hidden" name={key} value={params[key]} /> : null,
        )}
        <button
          name="decision"
          value="deny"
          className="flex-1 rounded-lg border border-border px-4 py-2.5 text-sm hover:bg-surface-hover"
        >
          Cancelar
        </button>
        <button
          name="decision"
          value="allow"
          className="flex-1 rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-background hover:bg-accent-hover"
        >
          Permitir
        </button>
      </form>
      <p className="mt-4 text-xs text-muted">Puedes desconectarlo cuando quieras en «API y MCP».</p>
    </Shell>
  );
}
