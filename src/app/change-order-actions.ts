"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { requireSession } from "@/lib/session";
import { resolveWork } from "@/lib/field";
import { appBase } from "@/lib/twilio";
import { moneyExact } from "@/lib/format";
import { notify } from "@/lib/alerts";
import { takeName } from "@/lib/names";
import {
  acceptChangeOrder, canSendChangeOrders, changeOrderNote, declineChangeOrder, markChangeOrderSent, nextChangeOrderNumber, priceWithTax, sendChangeOrder,
} from "@/lib/change-orders";

const { changeOrders } = schema;

const refresh = (slug: string) => {
  revalidatePath("/field", "layout");
  revalidatePath(`/b/${slug}`, "layout");
};

/** "350", "$1,200.50", "-75" (a credit) → cents. */
function cents(v: FormDataEntryValue | null) {
  const n = Number(String(v ?? "").replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

/** The change order and its job, if this person can work on that job. */
async function coAccess(id: string) {
  const s = await requireSession();
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const [co] = await db.select().from(changeOrders).where(eq(changeOrders.id, id));
  if (!co) return null;
  const w = await resolveWork(s, co.jobId);
  if (!w?.job || w.business.id !== co.businessId) return null;
  return { s, co, w, job: w.job };
}

/**
 * Add a change order to a job. From crew (or anyone who can't send them) it's a request to the office,
 * with an optional price estimate; the office prices it and sends it to the customer.
 */
export async function createChangeOrder(workId: string, _: FormState, form: FormData): Promise<FormState> {
  const s = await requireSession();
  const w = await resolveWork(s, workId);
  if (!w?.job) return { error: "Change orders are added to a job (once the quote is accepted)." };
  const title = String(form.get("title") ?? "").trim().slice(0, 200);
  const description = String(form.get("description") ?? "").trim().slice(0, 2000) || null;
  const subtotal = cents(form.get("price"));
  if (!title) return { error: "Say what the change is, e.g. \"Paint the hallway closet\"." };
  const may = canSendChangeOrders(s.user);
  const blank = String(form.get("price") ?? "").trim() === "";
  if (may && (!Number.isFinite(subtotal) || subtotal === 0)) return { error: "Enter the price before tax (use a minus sign for a credit)." };
  if (!may && !blank && !Number.isFinite(subtotal)) return { error: "Enter the estimate as a number, or leave it blank for the office to price." };
  if (Math.abs(subtotal) > 100_000_000) return { error: "That price looks too large." };
  const number = await nextChangeOrderNumber(w.job);
  const [co] = await db
    .insert(changeOrders)
    .values({ businessId: w.business.id, jobId: w.job.id, number, title, description, ...priceWithTax(blank ? 0 : subtotal, w.business), createdById: s.user.id })
    .returning();
  if (may) {
    await changeOrderNote(w.job, `${s.user.name} added change order ${number}: "${title}", ${moneyExact(co.amount)}.`);
  } else {
    const est = blank ? "no price yet" : `estimate ${moneyExact(co.subtotal)} before tax`;
    await changeOrderNote(w.job, `${s.user.name} requested change order ${number}: "${title}" (${est}). The office will price it and send the updated price to the customer.`);
    await notify(w.business, "needsReply", { title: `Change order request: ${number}`, detail: `${s.user.name} on ${w.job.name}: "${title}" (${est}). Price it and send it to the customer.`, path: w.job.leadId ? `/b/${w.business.slug}/leads/${w.job.leadId}#change-orders` : `/b/${w.business.slug}/jobs` }).catch(() => {});
  }
  refresh(w.business.slug);
  return { ok: may ? `${number} added. Send it to the customer when you're ready.` : `Request ${number} sent to the office. They'll price it and send it to the customer.` };
}

/** Change the wording or price before it goes to the customer. */
export async function updateChangeOrder(id: string, _: FormState, form: FormData): Promise<FormState> {
  const r = await coAccess(id);
  if (!r) return { error: "Not found." };
  if (r.co.status !== "proposed") return { error: "It was already sent to the customer. Cancel it and add a new one instead." };
  if (!canSendChangeOrders(r.s.user) && r.co.createdById !== r.s.user.id) return { error: "Only the person who added it or the office can change it." };
  const title = String(form.get("title") ?? "").trim().slice(0, 200) || r.co.title;
  const subtotal = cents(form.get("price"));
  if (!Number.isFinite(subtotal) || (subtotal === 0 && canSendChangeOrders(r.s.user))) return { error: "Enter the price before tax." };
  await db.update(changeOrders).set({ title, description: String(form.get("description") ?? "").trim().slice(0, 2000) || null, ...priceWithTax(subtotal, r.w.business) }).where(eq(changeOrders.id, id));
  refresh(r.w.business.slug);
  return { ok: "Saved." };
}

/** Send it to the customer by text and/or email. */
export async function sendChangeOrderToCustomer(id: string, _: FormState, form: FormData): Promise<FormState> {
  const r = await coAccess(id);
  if (!r) return { error: "Not found." };
  if (!canSendChangeOrders(r.s.user)) return { error: "Only the office sends change orders to customers." };
  if (r.co.status !== "proposed" && r.co.status !== "sent") return { error: `It was already ${r.co.status}.` };
  if (r.co.subtotal === 0) return { error: "Set the price first (Edit)." };
  const link = `${appBase(await headers())}/co/${r.co.token}`;
  const named = await takeName(r.w.contact.id, form);
  const { used, problems } = await sendChangeOrder(r.w.business, r.co, r.job, named ? { ...r.w.contact, firstName: named } : r.w.contact, r.s.user, link, { sms: form.get("sms") === "on", email: form.get("email") === "on" });
  if (!used.length) return { error: problems[0] ?? "Couldn't send: no phone or email, or texting and email aren't set up. Have the customer sign on your phone instead." };
  await markChangeOrderSent(r.co, r.s.user.id);
  refresh(r.w.business.slug);
  return { ok: `Sent by ${used.join(" and ")}. It's added to the job once they approve it.` };
}

/** On site: open the approval page on this phone so the customer can read and sign it. */
export async function signChangeOrderHere(id: string) {
  const r = await coAccess(id);
  if (!r || !canSendChangeOrders(r.s.user) || r.co.subtotal === 0 || (r.co.status !== "proposed" && r.co.status !== "sent")) return;
  await markChangeOrderSent(r.co, r.s.user.id);
  redirect(`/co/${r.co.token}?here=1`);
}

/** Withdraw one that hasn't been approved (or was declined). */
export async function voidChangeOrder(id: string) {
  const r = await coAccess(id);
  if (!r || r.co.status === "accepted") return;
  if (!canSendChangeOrders(r.s.user) && r.co.createdById !== r.s.user.id) return;
  await db.update(changeOrders).set({ status: "void" }).where(eq(changeOrders.id, id));
  await changeOrderNote(r.job, `${r.s.user.name} cancelled change order ${r.co.number} ("${r.co.title}").`);
  refresh(r.w.business.slug);
}

/* ---------- the customer's page (/co/<token>) ---------- */

async function byToken(token: string) {
  if (!/^[a-f0-9]{32}$/.test(token)) return null;
  const [row] = await db.select({ co: changeOrders, b: schema.businesses }).from(changeOrders).innerJoin(schema.businesses, eq(schema.businesses.id, changeOrders.businessId)).where(and(eq(changeOrders.token, token), eq(changeOrders.status, "sent")));
  return row ?? null;
}

export async function customerAcceptChangeOrder(token: string, form: FormData) {
  const row = await byToken(token);
  const name = String(form.get("name") ?? "").trim().slice(0, 120);
  if (row && name.length >= 2) await acceptChangeOrder(row.b, row.co, name);
  redirect(`/co/${token}${name.length < 2 ? "?name=1" : ""}`);
}

export async function customerDeclineChangeOrder(token: string, form: FormData) {
  const row = await byToken(token);
  if (row) await declineChangeOrder(row.b, row.co, String(form.get("reason") ?? "").trim().slice(0, 500));
  redirect(`/co/${token}`);
}
