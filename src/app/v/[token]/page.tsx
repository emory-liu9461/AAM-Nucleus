import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { businessTz } from "@/lib/calendar";
import { offerByToken, openSlots, slotLabel } from "@/lib/walk-offer";
import { greetingName, isPlaceholderTitle } from "@/lib/names";
import { noTimeWorks, pickWalkTime } from "../actions";

/*
 * The customer's walkthrough time picker (/v/<token>), no login. They pick one of the times the office
 * offered; it's booked with the team chosen. Or they say none work, with a note.
 */

export const metadata: Metadata = { title: "Pick a time", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function WalkPickPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const row = await offerByToken(token);
  if (!row) notFound();
  const { b, c, offer, lead } = row;
  const tz = businessTz(b);
  const open = openSlots(offer);
  const picked = offer.picked ? offer.slots[offer.picked.slot] : null;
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
          <h1 className="text-lg font-semibold">Hi {greetingName(c)}, when can we come see the job?</h1>
          <p className="text-sm text-muted">Before we quote{lead.title && !isPlaceholderTitle(lead.title) ? ` your ${lead.title.toLowerCase()}` : ""}, we walk through it with you: what you want done, measurements, and anything we should know. It usually takes under an hour.</p>
        </section>
        {picked ? (
          <section className="card space-y-1 border-good/40 bg-good/5" data-walk-picked>
            <div className="font-semibold">✅ Booked: {slotLabel(picked, tz)}</div>
            <p className="text-sm text-muted">We&apos;ll see you then. Need to change it? {call ? <>Call or text {call}.</> : "Reply to our message."}</p>
          </section>
        ) : open.length ? (
          <>
            <section className="card">
              <ActionForm action={pickWalkTime.bind(null, token)} submit="Book this time" pendingText="Booking…" className="space-y-2">
                {open.map((s, k) => (
                  <label key={s.i} className="flex cursor-pointer items-center gap-3 rounded-lg border border-line p-3 has-[:checked]:border-accent has-[:checked]:bg-accent/5" data-walk-slot={s.i}>
                    <input type="radio" name="slot" value={s.i} defaultChecked={k === 0} required />
                    <span className="font-medium">{slotLabel(s, tz)}</span>
                  </label>
                ))}
              </ActionForm>
            </section>
            <details className="card text-sm" open={Boolean(offer.noneWork)}>
              <summary className="cursor-pointer font-medium text-accent">None of these work</summary>
              {offer.noneWork ? (
                <p className="mt-2 text-muted" data-walk-none>Thanks, we got your message and will send other times.</p>
              ) : (
                <ActionForm action={noTimeWorks.bind(null, token)} submit="Ask for other times" className="mt-2 space-y-2">
                  <textarea className="input" name="note" rows={2} maxLength={500} placeholder="e.g. Weekday evenings after 5, or Saturday morning" />
                </ActionForm>
              )}
            </details>
          </>
        ) : (
          <section className="card text-sm">These times have passed. {call ? <>Call or text {call} and we&apos;ll find another.</> : "Reply to our message and we'll send new times."}</section>
        )}
      </main>
    </div>
  );
}
