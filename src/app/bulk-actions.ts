"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { requireBusiness } from "@/lib/session";
import { messageContact, setLeadStage } from "@/app/actions";
import { setProspectStatus } from "@/app/prospect-actions";
import { lastChannel } from "@/lib/today";

const ids = (form: FormData) => [...new Set(form.getAll("ids").map(String).filter((v) => /^[0-9a-f-]{36}$/.test(v)))].slice(0, 50);

/** Leads ticked on the Leads list: move them to a stage, or send each the same follow-up. */
export async function bulkLeads(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug);
  const picked = ids(form);
  if (!picked.length) return { error: "Tick at least one lead first." };
  const op = String(form.get("op") ?? "");
  const rows = await db.select({ id: schema.leads.id, contactId: schema.leads.contactId, first: schema.contacts.firstName, phone: schema.contacts.phone, email: schema.contacts.email, optOut: schema.contacts.smsOptOut })
    .from(schema.leads).innerJoin(schema.contacts, eq(schema.contacts.id, schema.leads.contactId))
    .where(and(eq(schema.leads.businessId, b.id), inArray(schema.leads.id, picked)));
  if (op.startsWith("stage:")) {
    const stage = op.slice(6);
    if (!schema.leadStage.enumValues.includes(stage as never)) return { error: "Pick what to do." };
    for (const r of rows) { const f = new FormData(); f.set("stage", stage); await setLeadStage(slug, r.id, f); }
    return { ok: `${rows.length} lead${rows.length === 1 ? "" : "s"} moved to ${stage.replace("_", " ")}.` };
  }
  if (op === "follow_up") {
    const text = String(form.get("message") ?? "").trim();
    if (!text) return { error: "Write the follow-up message first." };
    let sent = 0;
    const problems: string[] = [];
    for (const r of rows) {
      const last = await lastChannel(r.contactId);
      const channel = last ?? (r.phone && !r.optOut ? "sms" : r.email ? "email" : null);
      if (!channel) { problems.push(`${r.first || "a lead"}: no phone or email`); continue; }
      const f = new FormData();
      f.set("body", text.replace(/\{first\}/g, r.first?.trim() || "there").replace(/\{business\}/g, b.name));
      const res = await messageContact(slug, r.contactId, r.id, channel, null, f);
      if (res && "error" in res && res.error) problems.push(`${r.first || "a lead"}: ${res.error}`);
      else sent++;
    }
    revalidatePath(`/b/${slug}/leads`);
    return problems.length ? { error: `Sent ${sent}. Not sent: ${problems.slice(0, 5).join("; ")}` } : { ok: `Follow-up sent to ${sent} lead${sent === 1 ? "" : "s"}, each the way they last heard from you.` };
  }
  return { error: "Pick what to do." };
}

/** Prospects ticked on the list: set them all to the same status. */
export async function bulkProspects(slug: string, _: FormState, form: FormData): Promise<FormState> {
  await requireBusiness(slug, "manage_business");
  const picked = ids(form);
  const status = String(form.get("status") ?? "");
  if (!picked.length) return { error: "Tick at least one prospect first." };
  for (const id of picked) { const f = new FormData(); f.set("status", status); f.set("note", "Updated in bulk"); const r = await setProspectStatus(slug, id, null, f); if (r && "error" in r && r.error) return r; }
  return { ok: `${picked.length} updated.` };
}
