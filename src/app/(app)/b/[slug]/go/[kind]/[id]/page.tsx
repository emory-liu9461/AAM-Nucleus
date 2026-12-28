import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm } from "@/components/ActionForm";
import { requireBusinessPage } from "@/lib/session";
import { moneyExact } from "@/lib/format";
import { lastChannel } from "@/lib/today";
import { quoteSendChecks } from "@/lib/quote-check";
import { jobQuoteChecks } from "@/lib/quote-check";
import { planSummary } from "@/lib/schedule-confirm";
import { scheduleConfirmText } from "@/lib/workflow";
import { quickApproveJob, quickPublishPost, quickSendQuote } from "@/app/go-actions";

/*
 * The short page an alert links to: what it is in a few lines, and the one button that moves it on.
 * Made for a phone. Everything else is one tap away on the full page.
 */

const fullName = (c: { firstName: string | null; lastName: string | null; phone: string | null; email: string | null }) =>
  `${c.firstName ?? ""} ${c.lastName ?? ""}`.trim() || c.phone || c.email || "Customer";

function Channel({ pick, phone, email }: { pick: "sms" | "email" | null; phone: boolean; email: boolean }) {
  return (
    <fieldset className="flex flex-wrap gap-3 text-sm" data-go-channel>
      <legend className="mb-1 text-xs text-muted">Send by{pick ? ` (they last heard from you by ${pick === "sms" ? "text" : "email"})` : ""}</legend>
      {phone && <label className="flex items-center gap-1"><input type="checkbox" name="sms" defaultChecked={pick !== "email"} /> Text</label>}
      {email && <label className="flex items-center gap-1"><input type="checkbox" name="email" defaultChecked={pick !== "sms"} /> Email</label>}
      {!phone && !email && <span className="text-bad">No phone or email on file.</span>}
    </fieldset>
  );
}

export default async function GoPage({ params }: { params: Promise<{ slug: string; kind: string; id: string }> }) {
  const { slug, kind, id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { business: b } = await requireBusinessPage(slug);
  const base = `/b/${b.slug}`;

  if (kind === "quote") {
    const [row] = await db.select({ q: schema.quotes, c: schema.contacts }).from(schema.quotes).innerJoin(schema.contacts, eq(schema.contacts.id, schema.quotes.contactId)).where(and(eq(schema.quotes.id, id), eq(schema.quotes.businessId, b.id)));
    if (!row) notFound();
    const { q, c } = row;
    const checks = q.status === "draft" ? (await quoteSendChecks(b, q)).filter((x) => !x.ok) : [];
    const blocking = checks.filter((x) => x.blocks);
    const done = q.status === "sent" || q.status === "accepted" || q.status === "declined";
    return (
      <div className="mx-auto max-w-md space-y-3" data-go="quote">
        <div className="card space-y-2">
          <div className="text-xs text-muted">{q.number} · {q.status === "draft" ? "Drafted, waiting for approval" : q.status}</div>
          <h1 className="text-lg font-semibold">{q.title}</h1>
          <div className="text-sm">{fullName(c)} · <b>{moneyExact(q.total)}</b></div>
          {q.scope && <p className="line-clamp-6 whitespace-pre-line text-sm text-muted">{q.scope}</p>}
        </div>
        {done ? <p className="card text-sm">This quote was already {q.status}.</p> : (
          <ActionForm action={quickSendQuote.bind(null, b.slug, q.id)} submit={q.status === "draft" ? "✅ Approve and send" : "📨 Send to the customer"} pendingText="Sending…" className="card space-y-3" buttonClassName="btn w-full py-3 text-base">
            {checks.length > 0 && (
              <div className="rounded-lg border border-warn/40 bg-warn/10 p-2 text-sm" data-go-checks>
                <div className="font-medium">Check before sending:</div>
                <ul className="list-disc pl-5">{checks.map((x) => <li key={x.key}>{x.label}: {x.detail}</li>)}</ul>
                {!blocking.length && <label className="mt-1 flex items-center gap-2"><input type="checkbox" name="ackChecks" /> I&apos;ve checked these</label>}
              </div>
            )}
            <Channel pick={await lastChannel(c.id)} phone={Boolean(c.phone && !c.smsOptOut)} email={Boolean(c.email)} />
          </ActionForm>
        )}
        <Link href={`${base}/quotes/${q.id}`} className="block text-center text-sm text-accent hover:underline">Open the full quote →</Link>
      </div>
    );
  }

  if (kind === "job") {
    const [row] = await db.select({ j: schema.jobs, c: schema.contacts }).from(schema.jobs).innerJoin(schema.contacts, eq(schema.contacts.id, schema.jobs.contactId)).where(and(eq(schema.jobs.id, id), eq(schema.jobs.businessId, b.id)));
    if (!row) notFound();
    const { j, c } = row;
    const list = await db.select().from(schema.jobChecklistItems).where(eq(schema.jobChecklistItems.jobId, j.id));
    const plan = planSummary(list);
    const crew = j.crewIds.length ? await db.select({ name: schema.staffMembers.name }).from(schema.staffMembers).where(inArray(schema.staffMembers.id, j.crewIds)) : [];
    const off = j.checklistApprovedAt ? [] : (await jobQuoteChecks(b, j, list)).filter((x) => !x.ok);
    const text = plan ? await scheduleConfirmText(b, j.id, plan) : "";
    const sent = Boolean(j.scheduleSentAt);
    const pick = await lastChannel(c.id);
    return (
      <div className="mx-auto max-w-md space-y-3" data-go="job">
        <div className="card space-y-1 text-sm">
          <h1 className="text-lg font-semibold">{j.name}</h1>
          <div>{fullName(c)}{j.address ? ` · ${j.address}` : ""}</div>
          <div><b>When:</b> {plan ? `${plan.dates}${plan.hours ? `, ${plan.hours}` : ""}` : "No dates yet"}</div>
          <div><b>Crew:</b> {crew.length ? crew.map((x) => x.name).join(", ") : "None booked yet"}</div>
          <div><b>Tasks:</b> {list.length}{j.checklistApprovedAt ? " · approved" : " · waiting for approval"}</div>
        </div>
        {!plan ? <p className="card text-sm">The plan has no dates yet. <Link className="text-accent hover:underline" href={`${base}/jobs/${j.id}#plan`}>Set them on the job →</Link></p> : (
          <ActionForm action={quickApproveJob.bind(null, b.slug, j.id)} submit={j.checklistApprovedAt ? (sent ? "📨 Send the schedule again" : "📨 Send the schedule") : "✅ Approve and send to the customer"} pendingText="Sending…" className="card space-y-3" buttonClassName="btn w-full py-3 text-base">
            {off.length > 0 && (
              <div className="rounded-lg border border-warn/40 bg-warn/10 p-2 text-sm" data-go-checks>
                <div className="font-medium">The plan differs from the quote:</div>
                <ul className="list-disc pl-5">{off.map((x) => <li key={x.key}>{x.label}: {x.detail}</li>)}</ul>
                <label className="mt-1 flex items-center gap-2"><input type="checkbox" name="ackQuote" /> I&apos;ve checked these</label>
              </div>
            )}
            <label className="field">What the customer is told<textarea className="input font-normal" name="message" rows={5} defaultValue={text} /></label>
            <fieldset className="flex gap-3 text-sm">
              <label className="flex items-center gap-1"><input type="radio" name="channel" value="sms" defaultChecked={pick !== "email" && Boolean(c.phone)} /> Text</label>
              <label className="flex items-center gap-1"><input type="radio" name="channel" value="email" defaultChecked={pick === "email" || !c.phone} /> Email</label>
            </fieldset>
          </ActionForm>
        )}
        <Link href={`${base}/jobs/${j.id}`} className="block text-center text-sm text-accent hover:underline">Open the full job →</Link>
      </div>
    );
  }

  if (kind === "post") {
    const [p] = await db.select().from(schema.socialPosts).where(and(eq(schema.socialPosts.id, id), eq(schema.socialPosts.businessId, b.id)));
    if (!p) notFound();
    return (
      <div className="mx-auto max-w-md space-y-3" data-go="post">
        <div className="card space-y-2 text-sm">
          <div className="text-xs text-muted">{p.status} · {p.photos.length} photo{p.photos.length === 1 ? "" : "s"} · {p.networks.join(", ") || "no network picked"}</div>
          <p className="whitespace-pre-line">{p.caption}</p>
        </div>
        {p.status === "draft" || p.status === "approved" || p.status === "failed"
          ? <ActionForm action={quickPublishPost.bind(null, b.slug, p.id)} submit="✅ Approve and publish" pendingText="Publishing…" className="card" buttonClassName="btn w-full py-3 text-base"><span /></ActionForm>
          : <p className="card text-sm">Already {p.status}.</p>}
        <Link href={`${base}/social/posts/${p.id}`} className="block text-center text-sm text-accent hover:underline">Edit the post →</Link>
      </div>
    );
  }
  notFound();
}
