"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { requireBusiness } from "@/lib/session";
import { db, schema } from "@/db";
import { notify } from "@/lib/alerts";
import { postTeamNote } from "@/lib/team-chat";
import { isDone } from "@/lib/job-paid";
import { clientIp, createWebsiteLead, normalize } from "@/lib/intake";

/* The customer's project page (/p/<token>): asks that come straight from the customer. */

const { jobs, businesses, contacts } = schema;

async function byToken(token: string) {
  if (!/^[a-f0-9]{32}$/.test(token)) return null;
  const [row] = await db
    .select({ job: jobs, b: businesses, c: contacts })
    .from(jobs)
    .innerJoin(businesses, eq(businesses.id, jobs.businessId))
    .innerJoin(contacts, eq(contacts.id, jobs.contactId))
    .where(eq(jobs.portalToken, token));
  return row && row.job.status !== "cancelled" ? row : null;
}

const text = (form: FormData, k: string, max = 500) => String(form.get(k) ?? "").trim().slice(0, max);
/** One ask a minute is plenty: stops a double tap (or a bot) from sending the office the same alert twice. */
const tooSoon = (at: Date | null) => Boolean(at && Date.now() - at.getTime() < 60e3);

/** A booked visit doesn't suit any more: the customer says what would, and the office gets it to arrange. */
export async function customerAskVisitChange(token: string, form: FormData) {
  const row = await byToken(token);
  const ask = text(form, "ask", 1000);
  if (row && ask && !isDone(row.job.status) && !tooSoon(row.job.visitChangeAt)) {
    await db.update(jobs).set({ visitChange: ask, visitChangeAt: new Date() }).where(eq(jobs.id, row.job.id));
    await postTeamNote(row.b.id, { jobId: row.job.id, leadId: row.job.leadId }, `📅 The customer asked to move a visit: "${ask}"`);
    await notify(row.b, "needsReply", { title: `Visit time change asked: ${row.job.name}`, detail: ask, path: `/b/${row.b.slug}/jobs/${row.job.id}` });
    revalidatePath(`/b/${row.b.slug}`, "layout");
  }
  redirect(`/p/${token}?asked=1#visits`);
}

/** Gate code, pets, parking, anything the crew should know: shown to the crew on the job. */
export async function customerSaveNotes(token: string, form: FormData) {
  const row = await byToken(token);
  if (row && !isDone(row.job.status)) {
    const lines = ([["access", "Getting in"], ["pets", "Pets"], ["parking", "Parking"], ["other", "Also"]] as const)
      .map(([k, l]) => [l, text(form, k)] as const)
      .filter(([, v]) => v)
      .map(([l, v]) => `${l}: ${v}`);
    const notes = lines.join("\n") || null;
    if (notes !== row.job.customerNotes) {
      await db.update(jobs).set({ customerNotes: notes, customerNotesAt: new Date() }).where(eq(jobs.id, row.job.id));
      if (notes && !tooSoon(row.job.customerNotesAt)) await postTeamNote(row.b.id, { jobId: row.job.id, leadId: row.job.leadId }, `📝 The customer left notes for the crew:\n${notes}`);
      revalidatePath(`/b/${row.b.slug}`, "layout");
    }
  }
  redirect(`/p/${token}?saved=1#notes`);
}

/** After a finished job: a new request for the same customer in one step (no form to fill in again). */
export async function customerBookAgain(token: string, form: FormData) {
  const row = await byToken(token);
  const what = text(form, "what", 2000);
  if (!row || !what) redirect(`/p/${token}#again`);
  const { b, c, job } = row;
  const r = await createWebsiteLead(
    b,
    normalize({ first_name: c.firstName ?? "", last_name: c.lastName ?? "", email: c.email ?? "", phone: c.phone ?? "", message: what, address: job.address ?? c.address ?? "", city: c.city ?? "", utm_source: "repeat", utm_medium: "project-page" }),
    { ip: clientIp(await headers()), channel: "hosted" },
  );
  redirect(r.ok ? `/p/${token}?booked=1#again` : `/p/${token}?error=${encodeURIComponent(r.error)}#again`);
}

/** The office has sorted out the customer's new time: the ask comes off the job page. */
export async function clearVisitChange(slug: string, jobId: string) {
  const { business: b } = await requireBusiness(slug);
  await db.update(jobs).set({ visitChange: null, visitChangeAt: null }).where(and(eq(jobs.id, jobId), eq(jobs.businessId, b.id)));
  revalidatePath(`/b/${slug}/jobs/${jobId}`);
}
