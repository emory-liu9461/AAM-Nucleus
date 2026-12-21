"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireBusiness } from "@/lib/session";
import { mergeLeads, splitLead } from "@/lib/lead-hints";

type State = { error?: string; ok?: string } | null;

/** Merge another request of the same customer into this one (this one is kept). */
export async function mergeIntoThis(slug: string, keepId: string, dropId: string, _: State) {
  const { business: b } = await requireBusiness(slug);
  const r = await mergeLeads(b, keepId, dropId);
  if (r.error) return r;
  revalidatePath(`/b/${slug}`, "layout");
  return r;
}

/** "Not a duplicate": stop suggesting these two requests are the same job. */
export async function notDuplicate(slug: string, leadId: string, otherId: string) {
  const { business: b } = await requireBusiness(slug);
  const [l] = await db.select({ hints: schema.leads.hints }).from(schema.leads).where(and(eq(schema.leads.id, leadId), eq(schema.leads.businessId, b.id)));
  if (!l) return;
  await db.update(schema.leads).set({ hints: { ...l.hints, notDuplicates: [...new Set([...(l.hints?.notDuplicates ?? []), otherId])] } }).where(eq(schema.leads.id, leadId));
  revalidatePath(`/b/${slug}`, "layout");
}

/** Split this request into one per job (names come from the form, first one renames this request). */
export async function splitIntoJobs(slug: string, leadId: string, _: State, form: FormData) {
  const { business: b, user } = await requireBusiness(slug);
  const names = form.getAll("job").map(String);
  const r = await splitLead(b, leadId, names, user.id);
  if (r.error) return { error: r.error };
  revalidatePath(`/b/${slug}`, "layout");
  return { ok: `${r.ok} The new ${r.made!.length === 1 ? "one is" : "ones are"} ${r.made!.map((m) => m.number).filter(Boolean).join(", ")} under Leads.` };
}

/** "It's one job": hide the split suggestion. */
export async function oneJob(slug: string, leadId: string) {
  const { business: b } = await requireBusiness(slug);
  const [l] = await db.select({ hints: schema.leads.hints }).from(schema.leads).where(and(eq(schema.leads.id, leadId), eq(schema.leads.businessId, b.id)));
  if (!l) return;
  await db.update(schema.leads).set({ hints: { ...l.hints, jobsDismissed: true } }).where(eq(schema.leads.id, leadId));
  revalidatePath(`/b/${slug}`, "layout");
}

/** A separate request for the same customer (a new job they mentioned). Opens it. */
export async function addRequestForCustomer(slug: string, leadId: string, _: State, form: FormData) {
  const { business: b, user } = await requireBusiness(slug);
  const title = String(form.get("title") ?? "").trim().slice(0, 200);
  if (!title) return { error: "What's the job?" };
  const [l] = await db.select().from(schema.leads).where(and(eq(schema.leads.id, leadId), eq(schema.leads.businessId, b.id)));
  if (!l) return { error: "Request not found." };
  const [n] = await db.insert(schema.leads).values({
    businessId: b.id, contactId: l.contactId, title, source: l.source, createdById: user.id,
    notes: `Separate job mentioned on ${l.number ?? l.title}.`, hints: { splitFrom: l.number ?? l.title, jobsDismissed: true },
  }).returning({ id: schema.leads.id });
  revalidatePath(`/b/${slug}`, "layout");
  redirect(`/b/${slug}/leads/${n.id}`);
}
