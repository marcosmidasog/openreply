import { EMAIL_PROVIDER_ID, signIn } from "@/lib/auth";
import { getI18n } from "@/lib/i18n/server";
import { getCampaignTemplate } from "@/lib/templates/campaign-templates";

export async function generateMetadata() {
  const { t } = await getI18n();
  return {
    title: t("Login - Midas DM"),
    description: t("Sign in to manage Instagram comment-to-DM campaigns."),
  };
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    checkEmail?: string;
    callbackUrl?: string;
    template?: string;
  }>;
}) {
  const { t } = await getI18n();
  const params = await searchParams;
  const checkEmail = params.checkEmail === "1";
  const selectedTemplate = getCampaignTemplate(params.template);
  const templateCallbackUrl = selectedTemplate
    ? `/campaigns/new?template=${selectedTemplate.slug}`
    : null;
  const callbackUrl = params.callbackUrl ?? templateCallbackUrl ?? "/dashboard";

  async function sendMagicLink(formData: FormData) {
    "use server";
    await signIn(EMAIL_PROVIDER_ID, {
      email: String(formData.get("email") ?? ""),
      redirectTo: callbackUrl,
    });
  }

  return (
    <main className="flex min-h-dvh items-center justify-center px-5 py-12">
      <div className="w-full max-w-sm">
        <p className="text-center font-display text-5xl font-semibold tracking-wide text-accent">
          Midas <span className="text-foreground">DM</span>
        </p>
        <div className="panel mt-8 rounded-xl p-6 sm:p-8">
          <h1 className="text-lg font-medium">
            {checkEmail ? t("Check your email") : "Inicia sesión"}
          </h1>
          <p className="mt-2 text-sm leading-6 text-muted">
            {checkEmail
              ? t("We sent you a secure sign-in link. Open it on this device to continue.")
              : selectedTemplate
                ? t("Sign in to use the {name} template.", { name: selectedTemplate.title })
                : t("Sign in by email, then connect your Instagram professional account.")}
          </p>

          {!checkEmail && (
            <form action={sendMagicLink} className="mt-6 space-y-4">
              <div className="space-y-2">
                <label htmlFor="email" className="block text-sm font-medium">
                  {t("Work email")}
                </label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="tu@email.com"
                  className="w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm placeholder:text-muted focus:border-accent"
                />
              </div>
              <button
                type="submit"
                className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-background transition-colors hover:bg-accent-hover"
              >
                {t("Email me a magic link")}
              </button>
            </form>
          )}
        </div>
        <p className="mt-6 text-center text-xs text-muted">marcosmidas.com</p>
      </div>
    </main>
  );
}
