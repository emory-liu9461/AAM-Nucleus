import assert from "node:assert/strict";
import { after, test } from "node:test";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { invoiceQuoteStage } from "@/lib/quote-deposit";
import { PAYMENT_PRESETS, cleanItems, cleanPaymentPlan, paymentSchedule, quoteTotals, suggestDays } from "@/lib/quote-math";
import { quoteChoices } from "@/lib/quote-options";
import { acceptQuote, nextQuoteNumber } from "@/lib/quotes";
import { ITEMS, closeDb, getJob, getQuote, jobInvoices, makeBusiness, makeContact, makeJob, makeQuote } from "./helpers";

after(closeDb);

test("price is cost plus margin, less the discount, plus tax", () => {
  const t = quoteTotals(ITEMS, { marginType: "percent", marginValue: 30, discountType: "percent", discountValue: 10, taxRate: "13" });
  assert.equal(t.labour, 50_000);
  assert.equal(t.materials, 20_000);
  assert.equal(t.cost, 70_000);
  assert.equal(t.listPrice, 100_000); // 700 ÷ (1 − 30%): a margin on the price, not a markup on the cost
  assert.equal(t.discount, 10_000);
  assert.equal(t.price, 90_000);
  assert.equal(t.profit, 20_000);
  assert.equal(t.tax, 11_700);
  assert.equal(t.total, 101_700);
});

test("a set-dollar profit, no tax, and a discount bigger than the price", () => {
  const p = { marginType: "amount" as const, marginValue: 150, taxRate: "13", includeTax: false };
  assert.equal(quoteTotals(ITEMS, p).total, 85_000);
  assert.equal(quoteTotals(ITEMS, { ...p, discountType: "amount", discountValue: 5_000 }).total, 0);
});

test("travel counts there and back, for everyone in the truck", () => {
  const travel = { trips: 2, workers: 2, minutes: 30, km: 20, perKm: 0.5, rate: 40, fuelUse: 10, fuelPrice: 1.5 };
  const t = quoteTotals({ ...ITEMS, travel }, { marginType: "amount", marginValue: 0, taxRate: 0 });
  assert.equal(t.travelHours, 4);
  assert.equal(t.travelKm, 80);
  assert.equal(t.travelTime, 16_000);
  assert.equal(t.wear, 4_000);
  assert.equal(t.fuel, 1_200);
  assert.equal(t.cost, 91_200);
});

test("payments always add up to the total", () => {
  for (const [name, plan] of PAYMENT_PRESETS)
    for (const total of [1, 99_999, 100_001, 1_234_567]) assert.equal(paymentSchedule(total, plan).reduce((s, x) => s + x.amount, 0), total, `${name} of ${total}`);
});

test("what the builder sends is cleaned up before it's saved", () => {
  const items = cleanItems({ labour: [{ description: " Walls ", workers: 0, hours: "5", rate: -3, kind: "nonsense" }, { description: "", hours: 0 }], materials: "x" });
  assert.deepEqual(items, { labour: [{ description: "Walls", workers: 1, hours: 5, rate: 0, kind: "work" }], materials: [], other: [], travel: null });
  assert.ok("error" in cleanPaymentPlan({ stages: [{ label: "A", percent: 60 }, { label: "B", percent: 40 }, { label: "C", percent: 0 }] }));
  const plan = cleanPaymentPlan({ stages: [{ label: "Deposit", percent: 25 }, { label: "Balance", percent: 10 }] });
  assert.ok("stages" in plan);
  assert.equal(plan.stages[1].percent, 75);
});

test("suggested days come from the on-site hours and the biggest crew", () => {
  assert.equal(suggestDays(ITEMS), 1); // 10 worker-hours, 2 people
  assert.equal(suggestDays({ labour: [{ description: "Walls", workers: 2, hours: 20, rate: 50 }, { description: "Load up", workers: 1, hours: 40, rate: 50, kind: "prep" }] }), 3);
  assert.equal(suggestDays({ labour: [] }), null);
});

test("an upgrade is priced at the quote's own margin and tax", async () => {
  const b = await makeBusiness();
  const q = await makeQuote(b, (await makeContact(b.id)).id, { options: [{ name: "Better", summary: "Premium paint", cost: 70 }] });
  assert.deepEqual(quoteChoices(q, b).map((x) => [x.name, x.price, x.total]), [["Standard", 100_000, 113_000], ["Better", 110_000, 124_300]]);
});

test("accepting a quote wins the lead, makes the job and invoices the deposit", async () => {
  const b = await makeBusiness();
  const c = await makeContact(b.id);
  const [lead] = await db.insert(schema.leads).values({ businessId: b.id, contactId: c.id, title: "Kitchen repaint" }).returning();
  const other = await makeQuote(b, c.id, { leadId: lead.id });
  const q = await makeQuote(b, c.id, { leadId: lead.id });
  assert.equal(q.number, "Q-APC-1002");
  assert.equal(await nextQuoteNumber(b), "Q-APC-1003");

  const jobId = await acceptQuote(b, q);
  assert.ok(jobId);
  const job = await getJob(jobId);
  assert.equal(job.contractValue, 100_000);
  assert.equal(job.estimatedCost, 70_000);
  assert.equal(job.name, "Kitchen repaint – Miller");
  assert.equal((await db.select().from(schema.leads).where(eq(schema.leads.id, lead.id)))[0].stage, "won");
  const accepted = await getQuote(q.id);
  assert.equal(accepted.status, "accepted");
  assert.equal(accepted.jobId, jobId);
  assert.equal((await getQuote(other.id)).status, "declined"); // the other open quote on the request

  const [deposit, ...more] = await jobInvoices(jobId);
  assert.equal(more.length, 0);
  assert.equal(deposit.subtotal, 30_000);
  assert.equal(deposit.amount, 33_900);
  assert.equal(accepted.paymentPlan?.stages[0].invoiceId, deposit.id);

  // Accepting again, or billing the deposit again, changes nothing.
  assert.equal(await acceptQuote(b, accepted), jobId);
  assert.deepEqual(await invoiceQuoteStage(b, accepted, 0, null), { error: "That payment is already invoiced." });
  assert.equal((await jobInvoices(jobId)).length, 1);
});

test("a deposit isn't invoiced when that's turned off, or before the quote is accepted", async () => {
  const b = await makeBusiness({ quoteSettings: { autoDeposit: false } });
  const c = await makeContact(b.id);
  const q = await makeQuote(b, c.id);
  assert.deepEqual(await invoiceQuoteStage(b, q, 0, null), { error: "Only an accepted quote's payments can be invoiced." });
  const jobId = await acceptQuote(b, q);
  assert.equal((await jobInvoices(jobId!)).length, 0);
});

test("a new price on a booked job changes that job, not a second one", async () => {
  const b = await makeBusiness();
  const c = await makeContact(b.id);
  const job = await makeJob(b.id, c.id, { contractValue: 80_000, estimatedCost: 50_000 });
  const q = await makeQuote(b, c.id, { jobId: job.id, revisesJob: true });
  assert.equal(await acceptQuote(b, q), job.id);
  const after = await getJob(job.id);
  assert.equal(after.contractValue, 100_000);
  assert.equal(after.estimatedCost, 70_000);
  assert.equal((await db.select().from(schema.jobs).where(eq(schema.jobs.businessId, b.id))).length, 1);
});
