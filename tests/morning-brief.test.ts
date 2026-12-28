import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, mock, test } from "node:test";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { atLocal } from "@/lib/calendar";
import { morningBrief, sendMorningBriefs } from "@/lib/flow-daily";
import { withTax } from "@/lib/invoice-new";
import { closeDb, makeBusiness, makeContact, makeJob } from "./helpers";

const TZ = "America/Toronto";
const TODAY = "2026-06-15"; // a Monday
const at = (day: string, hm: string) => atLocal(day, hm, TZ);

// A stand-in for Postmark that keeps what it's sent.
type Mail = { From: string; To: string; Subject: string; TextBody: string };
const mail: Mail[] = [];
const postmark = createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    mail.push(JSON.parse(body));
    res.setHeader("Content-Type", "application/json").end(JSON.stringify({ MessageID: "test", ErrorCode: 0 }));
  });
});

before(async () => {
  await new Promise<void>((done) => postmark.listen(0, "127.0.0.1", done));
  process.env.POSTMARK_API_BASE = `http://127.0.0.1:${(postmark.address() as AddressInfo).port}`;
  process.env.POSTMARK_SERVER_TOKEN = "test";
  process.env.APP_URL = "https://nucleus.test";
});
beforeEach(() => {
  mail.length = 0;
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: at(TODAY, "07:00") });
});
after(async () => {
  mock.timers.reset();
  postmark.closeAllConnections();
  postmark.close();
  await closeDb();
});

const event = async (businessId: string, title: string, startsAt: Date, endsAt: Date, values: Partial<typeof schema.scheduleEvents.$inferInsert> = {}) =>
  (await db.insert(schema.scheduleEvents).values({ businessId, title, type: "job_work", startsAt, endsAt, ...values }).returning())[0];
const lastSent = async (id: string) => (await db.select().from(schema.businesses).where(eq(schema.businesses.id, id)))[0].flowSettings?.brief?.lastSent;

test("a quiet day says so", async () => {
  const brief = await morningBrief(await makeBusiness());
  assert.deepEqual(brief.counts, { bookings: 0, waiting: 0, overdue: 0, weather: 0 });
  assert.equal(brief.text, "Good morning! Arcus Painting Co for Monday, Jun 15.\n\nON THE SCHEDULE\nNothing booked today.\n\nWAITING FOR YOU\nAll clear.");
  assert.equal(brief.sms, "Arcus Painting Co today: 0 bookings, 0 waiting for you.");
});

test("lists today's work in order with its crew, in the business's time zone", async () => {
  const b = await makeBusiness();
  const [sam] = await db.insert(schema.staffMembers).values({ businessId: b.id, name: "Sam Lee" }).returning();
  await event(b.id, "Afternoon fence", at(TODAY, "13:00"), at(TODAY, "15:00"));
  // Day 3 of 4, started on Saturday.
  const multi = await event(b.id, "Kitchen repaint", at("2026-06-13", "08:00"), at("2026-06-13", "16:00"), { days: 4 });
  await db.insert(schema.eventStaff).values({ eventId: multi.id, staffId: sam.id });
  // 10 p.m. on the 14th here is already the 15th in UTC; 10 p.m. tonight is the 16th in UTC.
  await event(b.id, "Last night", at("2026-06-14", "22:00"), at("2026-06-14", "23:00"));
  await event(b.id, "Tonight", at(TODAY, "22:00"), at(TODAY, "23:00"));
  await event(b.id, "Tomorrow", at("2026-06-16", "09:00"), at("2026-06-16", "10:00"));

  const { text, counts } = await morningBrief(b);
  assert.equal(counts.bookings, 3);
  assert.deepEqual(text.split("\n").filter((l) => /AM|PM/.test(l)).map((l) => l.replace(/\s/g, " ")), [
    "• 8:00 AM–4:00 PM Kitchen repaint (Sam)",
    "• 1:00 PM–3:00 PM Afternoon fence (no crew yet)",
    "• 10:00 PM–11:00 PM Tonight (no crew yet)",
  ]);
});

test("adds overdue money, plans to check and weather warnings", async () => {
  const b = await makeBusiness();
  const c = await makeContact(b.id);
  const bill = (number: string, status: "sent" | "paid" | "void", dueAt: string) =>
    db.insert(schema.invoices).values({ businessId: b.id, contactId: c.id, number, ...withTax(100_000, b), status, issuedAt: "2026-05-01", dueAt });
  await bill("APC-2000", "sent", "2026-06-14");
  await bill("APC-2001", "sent", TODAY); // due today isn't overdue yet
  await bill("APC-2002", "paid", "2026-06-01");
  await bill("APC-2003", "void", "2026-06-01");
  await makeJob(b.id, c.id, { name: "Deck stain", weatherAlert: "80% chance of rain", weatherAlertSeenAt: new Date() });

  const { text, sms, counts } = await morningBrief(b);
  assert.deepEqual(counts, { bookings: 0, waiting: 2, overdue: 1, weather: 1 });
  assert.match(text, /• Money: Overdue: APC-2000 \(Sarah Miller\) \(\$1,130\.00 · due 2026-06-14\)/);
  assert.match(text, /• Schedule: Plan ready to check: Deck stain/);
  assert.match(text, /MONEY\n• 1 overdue invoice: \$1,130\.00/);
  assert.match(text, /WEATHER\n• Deck stain: 80% chance of rain/);
  assert.equal(sms, "Arcus Painting Co today: 0 bookings, 2 waiting for you, $1,130.00 overdue, 1 weather warning.");
});

test("is emailed once a day, from 6 a.m., unless it's turned off", async () => {
  const settings = { emailSettings: { fromAddress: "office@arcus.test" }, alertSettings: { emails: ["owner@arcus.test"] } };
  const b = await makeBusiness(settings);
  const off = await makeBusiness({ ...settings, flowSettings: { brief: { off: true } } });

  mock.timers.setTime(at(TODAY, "05:59").getTime());
  assert.equal((await sendMorningBriefs())[b.slug], undefined);
  assert.equal(mail.length, 0);

  mock.timers.setTime(at(TODAY, "06:00").getTime());
  const out = await sendMorningBriefs();
  assert.equal(out[b.slug], "sent 1");
  assert.equal(out[off.slug], undefined);
  assert.equal(mail.length, 1);
  assert.equal(mail[0].To, "owner@arcus.test");
  assert.equal(mail[0].Subject, "Today at Arcus Painting Co: 0 booked, 0 waiting");
  assert.ok(mail[0].TextBody.includes(`https://nucleus.test/b/${b.slug}#today`));
  assert.equal(await lastSent(b.id), TODAY);

  mock.timers.setTime(at(TODAY, "12:00").getTime());
  assert.equal((await sendMorningBriefs())[b.slug], undefined);
  assert.equal(mail.length, 1);

  mock.timers.setTime(at("2026-06-16", "06:00").getTime());
  assert.equal((await sendMorningBriefs())[b.slug], "sent 1");
  assert.equal(mail.length, 2);
});
