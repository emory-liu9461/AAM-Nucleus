"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { bookPickedSlot, offerByToken } from "@/lib/walk-offer";
import { notify } from "@/lib/alerts";
import { postTeamNote } from "@/lib/team-chat";

const nameOf = (c: { firstName: string | null; lastName: string | null }) => [c.firstName, c.lastName].filter(Boolean).join(" ") || "The customer";

/** The customer picks one of the offered walkthrough times (no login: the link is the key). */
export async function pickWalkTime(token: string, _: FormState, form: FormData): Promise<FormState> {
  const row = await offerByToken(token);
  if (!row) return { error: "This link isn't valid any more. Please call or text us." };
  const slot = Number(form.get("slot"));
  if (!Number.isInteger(slot)) return { error: "Pick one of the times." };
  const r = await bookPickedSlot(row.b, row.lead, row.offer, slot, nameOf(row.c));
  revalidatePath(`/v/${token}`);
  return r.error ? { error: r.error } : { ok: `Booked for ${r.ok}. See you then!` };
}

/** None of the times work: tell the office (with their note) so they can offer others. */
export async function noTimeWorks(token: string, _: FormState, form: FormData): Promise<FormState> {
  const row = await offerByToken(token);
  if (!row) return { error: "This link isn't valid any more. Please call or text us." };
  if (row.offer.picked) return { error: "A time is already booked." };
  const note = String(form.get("note") ?? "").trim().slice(0, 500) || undefined;
  await db.update(schema.leads).set({ walkOffer: { ...row.offer, noneWork: { at: new Date().toISOString(), note } } }).where(eq(schema.leads.id, row.lead.id));
  const who = nameOf(row.c);
  await postTeamNote(row.b.id, { jobId: null, leadId: row.lead.id }, `📅 ${who} can't make any of the walkthrough times offered.${note ? ` They said: ${note}` : ""} Offer other times.`);
  await notify(row.b, "booking", { title: `${who} needs other walkthrough times`, detail: note, path: `/b/${row.b.slug}/leads/${row.lead.id}` });
  revalidatePath(`/v/${token}`);
  return { ok: "Thanks, we'll get back to you with other times." };
}
