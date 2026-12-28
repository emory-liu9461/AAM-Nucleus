import assert from "node:assert/strict";
import { after, test } from "node:test";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { billRemainder, invoicePrefix, nextInvoiceNumber, withTax } from "@/lib/invoice-new";
import { jobBills, jobPayment, syncJobPaid } from "@/lib/job-paid";
import { closeDb, getJob, jobInvoices, makeBusiness, makeContact, makeJob } from "./helpers";

after(closeDb);

const day = "2026-06-01";

test("tax is added on top, rounded to the cent", () => {
  assert.deepEqual(withTax(100_000, { taxRate: "13", taxLabel: "HST" }), { subtotal: 100_000, taxAmount: 13_000, taxLabel: "HST 13%", amount: 113_000 });
  assert.equal(withTax(3_333, { taxRate: "13", taxLabel: "HST" }).taxAmount, 433); // 433.29
  assert.deepEqual(withTax(5_000, { taxRate: null, taxLabel: null }), { subtotal: 5_000, taxAmount: 0, taxLabel: null, amount: 5_000 });
  assert.equal(withTax(-10_000, { taxRate: "13", taxLabel: null }).amount, -11_300); // a credit
});

test("invoice numbers use the business's initials and never go back", async () => {
  assert.equal(invoicePrefix({ slug: "arcus-painting-co" }), "APC");
  const b = await makeBusiness();
  const c = await makeContact(b.id);
  assert.equal(await nextInvoiceNumber(b), "APC-2000");
  const add = (number: string) => db.insert(schema.invoices).values({ businessId: b.id, contactId: c.id, number, amount: 100, issuedAt: day, dueAt: day });
  await add("APC-2000");
  await add("APC-2007");
  await add("OLD-9999"); // another numbering scheme doesn't count
  assert.equal(await nextInvoiceNumber(b), "APC-2008");
  assert.equal(await nextInvoiceNumber(await makeBusiness()), "APC-2000"); // each business has its own run
});

test("the final bill is what's left of the contract, with its change orders", async () => {
  const b = await makeBusiness();
  const c = await makeContact(b.id);
  const job = await makeJob(b.id, c.id, { contractValue: 120_000 });
  await db.insert(schema.invoices).values({ businessId: b.id, contactId: c.id, jobId: job.id, number: "APC-2000", ...withTax(30_000, b), status: "sent", issuedAt: day, dueAt: day });
  // A void bill doesn't count as billed.
  await db.insert(schema.invoices).values({ businessId: b.id, contactId: c.id, jobId: job.id, number: "APC-2001", ...withTax(50_000, b), status: "void", issuedAt: day, dueAt: day });
  const [co] = await db.insert(schema.changeOrders).values({ businessId: b.id, jobId: job.id, number: "CO1", title: "Extra coat", subtotal: 20_000, amount: 22_600, status: "accepted" }).returning();

  const inv = await billRemainder(b, job, null);
  assert.ok(inv);
  assert.equal(inv.number, "APC-2002");
  assert.equal(inv.subtotal, 90_000);
  assert.equal(inv.amount, 101_700);
  assert.match(inv.description ?? "", /balance of the contract.*change order CO1/);
  assert.equal((Date.parse(inv.dueAt) - Date.parse(inv.issuedAt)) / 864e5, 15);
  const [billed] = await db.select().from(schema.changeOrders).where(eq(schema.changeOrders.id, co.id));
  assert.equal(billed.invoiceId, inv.id);

  assert.equal(await billRemainder(b, job, null), null); // nothing left to bill
  assert.equal((await jobInvoices(job.id)).length, 3);
});

test("a finished job closes once its payments are confirmed, and reopens if one is removed", async () => {
  const b = await makeBusiness();
  const c = await makeContact(b.id);
  const job = await makeJob(b.id, c.id, { contractValue: 100_000, status: "completed" });
  const inv = (await billRemainder(b, job, null))!;
  const pay = async (amount: number, confirmedAt: Date | null) =>
    (await db.insert(schema.payments).values({ businessId: b.id, invoiceId: inv.id, amount, method: "cash", confirmedAt }).returning())[0];

  await pay(100_000, new Date());
  const cash = await pay(13_000, null); // cash handed in, not confirmed by an owner yet
  await syncJobPaid(job.id);
  assert.equal((await getJob(job.id)).status, "completed");
  assert.deepEqual(await jobPayment(job), { invoices: 1, billed: 113_000, paid: 100_000, waiting: 13_000, owing: 13_000, unbilled: 0, fully: false });
  assert.equal((await jobBills(job.id))[0].left, 0); // the customer already sees it as paid

  await db.update(schema.payments).set({ confirmedAt: new Date() }).where(eq(schema.payments.id, cash.id));
  await syncJobPaid(job.id);
  const closed = await getJob(job.id);
  assert.equal(closed.status, "closed");
  assert.ok(closed.paidAt && closed.closedAt);

  await db.delete(schema.payments).where(eq(schema.payments.id, cash.id));
  await syncJobPaid(job.id);
  const reopened = await getJob(job.id);
  assert.equal(reopened.status, "completed");
  assert.equal(reopened.paidAt, null);
});
