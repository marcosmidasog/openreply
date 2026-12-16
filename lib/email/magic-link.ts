/**
 * Midas DM sign-in email.
 *
 * Every email gets the time it was sent in its subject and body. Gmail groups
 * messages with the same subject into one conversation and hides content that
 * repeats an earlier message, so identical sign-in emails showed up empty.
 */

const GOLD = "#c9a84c";
const BLACK = "#0a0a0a";
const TEXT = "#ece7df";
const MUTED = "#948d83";
const SURFACE = "#131211";
const BORDER = "#2a2724";

export function formatSentAt(date: Date): string {
  return new Intl.DateTimeFormat("es-ES", {
    timeZone: "Europe/Madrid",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function magicLinkEmail({ url, sentAt = new Date() }: { url: string; sentAt?: Date }) {
  const when = formatSentAt(sentAt);
  const href = escapeHtml(url);
  const subject = `Tu enlace para entrar en Midas DM · ${when}`;

  const html = `<!DOCTYPE html>
<html lang="es">
<body style="margin:0;padding:0;background:${BLACK};">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BLACK};padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:${SURFACE};border:1px solid ${BORDER};border-radius:12px;">
        <tr><td align="center" style="padding:32px 24px 8px;font-family:Georgia,'Times New Roman',serif;font-size:32px;color:${GOLD};">
          Midas <span style="color:${TEXT};">DM</span>
        </td></tr>
        <tr><td align="center" style="padding:8px 24px 24px;font-family:Helvetica,Arial,sans-serif;font-size:16px;line-height:24px;color:${TEXT};">
          Pulsa el botón para entrar en tu panel.
        </td></tr>
        <tr><td align="center" style="padding:0 24px 24px;">
          <a href="${href}" target="_blank" style="display:inline-block;background:${GOLD};color:${BLACK};font-family:Helvetica,Arial,sans-serif;font-size:16px;font-weight:bold;text-decoration:none;padding:12px 28px;border-radius:8px;">Entrar en Midas DM</a>
        </td></tr>
        <tr><td align="center" style="padding:0 24px 32px;font-family:Helvetica,Arial,sans-serif;font-size:13px;line-height:20px;color:${MUTED};">
          Solicitado el ${escapeHtml(when)}. El enlace caduca en 24 horas y solo sirve una vez.<br>
          Si no lo has pedido tú, ignora este correo.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const text = `Midas DM\n\nEntra en tu panel con este enlace:\n${url}\n\nSolicitado el ${when}. Caduca en 24 horas y solo sirve una vez.\nSi no lo has pedido tú, ignora este correo.\n`;

  return { subject, html, text };
}
