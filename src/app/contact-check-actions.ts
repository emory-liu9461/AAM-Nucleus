"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { markConfirmedByStaff, requestContactCheck } from "@/lib/contact-check";
import { isCrew, requireBusiness } from "@/lib/session";
import { onWork } from "@/lib/field";

async function ownLead(slug: string, leadId: string, field = false) {
  const ctx = await requireBusiness(slug, undefined, { field });
  const [lead] = await db.select({ id: schema.leads.id }).from(schema.leads).where(and(eq(schema.leads.id, leadId), eq(schema.leads.businessId, ctx.business.id)));
  if (!lead) throw new Error("Request not found");
  // Crew can confirm only a request they're booked on.
  if (isCrew(ctx.user) && !(await onWork(ctx.user, [ctx.business], { leadId }))) throw new Error("Not your visit");
  return ctx;
}

/** Someone on the team confirmed the customer themselves (spoke with them, met them at the door). */
export async function confirmContact(slug: string, leadId: string, field = false) {
  const { user } = await ownLead(slug, leadId, field);
  await markConfirmedByStaff(leadId, user.name);
  revalidatePath(`/b/${slug}/leads/${leadId}`);
  revalidatePath("/field", "layout");
}

/** Ask the customer again (e.g. after fixing a typo in their number). */
export async function resendContactCheck(slug: string, leadId: string) {
  const { business: b } = await ownLead(slug, leadId);
  await db.update(schema.leads).set({ contactCheck: null }).where(eq(schema.leads.id, leadId));
  await requestContactCheck(b, leadId);
  revalidatePath(`/b/${slug}/leads/${leadId}`);
}
