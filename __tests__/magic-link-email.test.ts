import { describe, expect, it } from "vitest";
import { magicLinkEmail } from "@/lib/email/magic-link";

describe("magic link email", () => {
  const url = "https://dm.marcosmidas.com/api/auth/callback/resend?token=abc&email=a%40b.com";

  it("puts the send time in the subject so Gmail does not collapse repeats", () => {
    const first = magicLinkEmail({ url, sentAt: new Date("2026-12-16T12:58:00Z") });
    const second = magicLinkEmail({ url, sentAt: new Date("2026-12-16T13:04:00Z") });
    expect(first.subject).not.toBe(second.subject);
    expect(first.subject).toContain("Midas DM");
    expect(first.subject).toContain("13:58");
  });

  it("includes the link in both the html and text bodies", () => {
    const email = magicLinkEmail({ url });
    expect(email.html).toContain(url.replace(/&/g, "&amp;"));
    expect(email.text).toContain(url);
  });
});
