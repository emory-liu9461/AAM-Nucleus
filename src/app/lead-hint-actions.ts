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

/** Junk that slipped in (an account email, a robot): remove the request and its messages, optionally block the sender. */
export async function removeNotCustomer(slug: string, leadId: string, form: FormData) {
  const { business: b } = await requireBusiness(slug);
  const [l] = await db.select().from(schema.leads).where(and(eq(schema.leads.id, leadId), eq(schema.leads.businessId, b.id)));
  if (!l) return;
  const [q] = await db.select({ id: schema.quotes.id }).from(schema.quotes).where(eq(schema.quotes.leadId, l.id)).limit(1);
  const [j] = await db.select({ id: schema.jobs.id }).from(schema.jobs).where(eq(schema.jobs.leadId, l.id)).limit(1);
  if (q || j) return; // real work hangs off it: not junk
  const [c] = await db.select().from(schema.contacts).where(eq(schema.contacts.id, l.contactId));
  const block = form.get("block") === "domain" && c?.email ? `@${c.email.split("@")[1]}` : form.get("block") === "address" ? c?.email?.toLowerCase() : null;
  await db.transaction(async (tx) => {
    await tx.delete(schema.inboxMessages).where(eq(schema.inboxMessages.leadId, l.id));
    await tx.delete(schema.scheduleEvents).where(eq(schema.scheduleEvents.leadId, l.id));
    await tx.update(schema.chatConversations).set({ leadId: null }).where(eq(schema.chatConversations.leadId, l.id));
    await tx.delete(schema.leads).where(eq(schema.leads.id, l.id));
    if (block) {
      const [cur] = await tx.select({ e: schema.businesses.emailSettings }).from(schema.businesses).where(eq(schema.businesses.id, b.id));
      await tx.update(schema.businesses).set({ emailSettings: { ...cur?.e, blockedSenders: [...new Set([...(cur?.e?.blockedSenders ?? []), block])] } }).where(eq(schema.businesses.id, b.id));
    }
  });
  // The contact too, if nothing else of theirs is left (their email thread goes with it).
  if (c) {
    const [other] = await db.select({ id: schema.leads.id }).from(schema.leads).where(eq(schema.leads.contactId, c.id)).limit(1);
    if (!other) {
      try {
        await db.transaction(async (tx) => {
          const convs = await tx.select({ id: schema.chatConversations.id }).from(schema.chatConversations).where(eq(schema.chatConversations.contactId, c.id));
          for (const cv of convs) await tx.delete(schema.inboxMessages).where(eq(schema.inboxMessages.conversationId, cv.id));
          await tx.delete(schema.inboxMessages).where(eq(schema.inboxMessages.contactId, c.id));
          await tx.delete(schema.chatConversations).where(eq(schema.chatConversations.contactId, c.id));
          await tx.delete(schema.contacts).where(eq(schema.contacts.id, c.id));
        });
      } catch {
        /* still referenced somewhere (an invoice, say): keep the contact */
      }
    }
  }
  revalidatePath(`/b/${slug}`, "layout");
  redirect(`/b/${slug}/leads`);
}
