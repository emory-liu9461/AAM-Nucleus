import { after } from "next/server";
import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, Lead, QuoteItems } from "@/db/schema";
import { canQuote, scopeItems, scopeText } from "./job-scope";
import { quoteTotals } from "./quote-math";
import { nextQuoteNumber, quoteSettings } from "./quotes";
import { travelFor } from "./quote-travel";
import { projectPlace } from "./place";
import { availableReward, reserveReward, rewardDiscount } from "./referrals";
import { notify } from "./alerts";
import { postTeamNote } from "./team-chat";
import { moneyExact } from "./format";

/*
 * Quotes from the job description. Once a request has enough detail (the team marked the description ready
 * after a walkthrough, or it's a standard job the customer's own answers cover), Nucleus drafts the quote by
 * itself. It stays a draft: an owner or manager checks it, approves it and sends it, as with any quote.
 */

const { quotes, leads } = schema;
const OPEN = ["new", "contacted", "site_visit"] as const;

/** Build a draft quote for a lead from its job description: labour and materials per item, travel, margin, tax. */
export async function buildQuote(b: Business, lead: Lead, opts: { userId?: string | null; auto?: boolean } = {}) {
  const js = lead.scope!;
  const s = quoteSettings(b);
  const fromScope = scopeItems(js, s.hourlyCost);
  const items: QuoteItems = { labour: fromScope.labour.length ? fromScope.labour : [{ description: "Labour", workers: 2, hours: 8, rate: s.hourlyCost }], materials: fromScope.materials, other: [] };
  // The customer gave the job address (website form or on file): the travel starts out measured from it.
  const place = await projectPlace({ leadId: lead.id, contactId: lead.contactId }).catch(() => null);
  if (place) items.travel = await travelFor(b, items, place).catch(() => undefined);
  // A referral discount they've earned comes off this quote.
  const reward = await availableReward(lead.contactId);
  const discount = reward ? rewardDiscount(reward) : { discountType: "percent" as const, discountValue: "0" };
  const t = quoteTotals(items, { marginType: "percent", marginValue: s.marginPercent, ...discount, taxRate: b.taxRate, includeTax: true });
  const valid = new Date(Date.now() + s.validDays * 864e5).toISOString().slice(0, 10);
  const [q] = await db
    .insert(quotes)
    .values({
      businessId: b.id, leadId: lead.id, contactId: lead.contactId, number: await nextQuoteNumber(b), title: lead.title,
      scope: scopeText(js) || lead.notes, items, paymentPlan: s.paymentPlan, marginType: "percent", marginValue: String(s.marginPercent), ...discount,
      cost: t.cost, listPrice: t.listPrice, price: t.price, discount: t.discount, taxLabel: b.taxRate ? `${b.taxLabel || "Tax"} ${Number(b.taxRate)}%` : null, taxAmount: t.tax, total: t.total,
      validUntil: valid, createdById: opts.userId ?? null, autoDraftedAt: opts.auto ? new Date() : null,
    })
    .returning({ id: quotes.id, number: quotes.number, total: quotes.total });
  if (reward) await reserveReward(reward.id, q.id);
  return q;
}

export const autoDraftOn = (b: Pick<Business, "quoteSettings">) => b.quoteSettings?.autoDraft !== false;

/** Draft the quote for this request if it now has enough detail and has none yet. Never throws. */
export async function autoQuote(b: Business, leadId: string): Promise<{ id: string } | { skipped: string }> {
  try {
    if (!autoDraftOn(b)) return { skipped: "off" };
    const [lead] = await db.select().from(leads).where(and(eq(leads.id, leadId), eq(leads.businessId, b.id)));
    if (!lead) return { skipped: "no lead" };
    if (!(OPEN as readonly string[]).includes(lead.stage)) return { skipped: "not open" };
    if (!canQuote(lead.scope)) return { skipped: "not enough detail" };
    // Enough to price: at least one measured item gives hours or materials (tasks alone have no hours yet).
    const priced = scopeItems(lead.scope!, quoteSettings(b).hourlyCost);
    if (!priced.labour.some((l) => l.hours > 0) && !priced.materials.some((m) => m.qty * m.unitCost > 0)) return { skipped: "nothing to price yet" };
    // Only the first quote: once any quote exists for the request, the team builds the next ones.
    const [had] = await db.select({ id: quotes.id }).from(quotes).where(eq(quotes.leadId, lead.id)).limit(1);
    if (had) return { skipped: "has a quote" };
    const q = await buildQuote(b, lead, { auto: true });
    // Two triggers at once (a form and a chat in the same minute): one draft stays, the one with the lowest id.
    const [first] = await db.select({ id: sql<string>`min(${quotes.id}::text)` }).from(quotes).where(eq(quotes.leadId, lead.id));
    if (first?.id && first.id !== q.id) {
      await db.delete(quotes).where(eq(quotes.id, q.id));
      return { skipped: "has a quote" };
    }
    const from = lead.scope?.standard && lead.scope.byId === "customer" ? "the customer's answers" : `${lead.scope?.byName ?? "the team"}'s job description`;
    const path = `/b/${b.slug}/go/quote/${q.id}`;
    await postTeamNote(b.id, { jobId: null, leadId: lead.id }, `🧾 Quote ${q.number} (${moneyExact(q.total)}) was drafted from ${from}. A manager checks it, approves it and sends it.`).catch(() => {});
    await notify(b, "quote", { title: `Quote ready to approve: ${lead.title}`, detail: `${q.number}, ${moneyExact(q.total)}, drafted from ${from}. Check the prices and scope, then approve and send.`, path });
    return { id: q.id };
  } catch (e) {
    console.error("autoQuote", leadId, e);
    return { skipped: e instanceof Error ? e.message : String(e) };
  }
}

/** Run it after the response (a website form shouldn't wait for map lookups), or right away outside a request. */
export function autoQuoteLater(b: Business, leadId: string | null | undefined) {
  if (!leadId || !autoDraftOn(b)) return;
  try {
    after(() => autoQuote(b, leadId));
  } catch {
    void autoQuote(b, leadId);
  }
}

/** Daily catch-up: open requests from the last 60 days that are ready to quote and have no quote yet. */
export async function autoQuoteSweep(b: Business) {
  if (!autoDraftOn(b)) return { drafted: 0 };
  const since = new Date(Date.now() - 60 * 864e5);
  const rows = await db
    .select({ id: leads.id })
    .from(leads)
    .leftJoin(quotes, eq(quotes.leadId, leads.id))
    .where(and(eq(leads.businessId, b.id), inArray(leads.stage, [...OPEN]), gte(leads.createdAt, since), isNull(quotes.id), sql`${leads.scope} is not null`))
    .orderBy(desc(leads.createdAt))
    .limit(40);
  let drafted = 0;
  for (const r of rows) if ("id" in (await autoQuote(b, r.id))) drafted++;
  return { drafted };
}
