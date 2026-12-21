import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { checkByToken } from "@/lib/contact-check";
import { greetingName } from "@/lib/names";
import { answerConfirm } from "../actions";

/*
 * Email version of the anti-prank check (/confirm/<token>, no login). Buttons rather than a
 * plain link, so an email scanner opening the link can't confirm it by accident.
 */

export const metadata: Metadata = { title: "Confirm your request", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function ConfirmPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const row = await checkByToken(token);
  if (!row) notFound();
  const { b, c, lead } = row;
  const check = lead.contactCheck!;
  const place = [lead.intake?.address || c.address, lead.intake?.city || c.city].filter(Boolean).join(", ");
  const call = b.phone ? <a className="font-medium text-accent" href={`tel:${b.phone.replace(/[^\d+]/g, "")}`}>{b.phone}</a> : null;
  return (
    <div className="min-h-screen bg-surface">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-3 px-4 py-3">
          <span className="font-semibold">{b.name}</span>
          {call}
        </div>
      </header>
      <main className="mx-auto max-w-xl space-y-4 px-4 py-6">
        <section className="card space-y-2">
          <h1 className="text-lg font-semibold">Hi {greetingName(c)}, was this you?</h1>
          <p className="text-sm text-muted">We got a request for a quote{place ? <> at <strong className="text-fg">{place}</strong></> : null}. Please let us know it came from you before we book anything.</p>
        </section>
        {check.status === "confirmed" ? (
          <section className="card border-good/40 bg-good/5" data-confirm-done="yes"><div className="font-semibold">✅ Thanks, you&apos;re confirmed.</div><p className="text-sm text-muted">We&apos;ll be in touch soon.</p></section>
        ) : check.status === "denied" ? (
          <section className="card" data-confirm-done="no"><div className="font-semibold">Thanks for letting us know.</div><p className="text-sm text-muted">We&apos;ve cancelled the request and won&apos;t contact you about it again.</p></section>
        ) : (
          <section className="card flex flex-wrap gap-3">
            <form action={answerConfirm.bind(null, token, true)}><button className="btn" data-confirm-yes>Yes, that&apos;s me</button></form>
            <form action={answerConfirm.bind(null, token, false)}><button className="btn-ghost" data-confirm-no>This wasn&apos;t me</button></form>
          </section>
        )}
      </main>
    </div>
  );
}
