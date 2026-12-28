"use server";

import { and, desc, ilike, inArray, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { getSession, isCrew } from "@/lib/session";

export type Hit = { kind: string; title: string; sub?: string; href: string };

/** ⌘K: customers, requests, jobs, quotes and invoices by name, phone, email, address or number. */
export async function searchEverything(q: string): Promise<Hit[]> {
  const s = await getSession();
  if (!s || isCrew(s.user)) return [];
  const term = q.trim().slice(0, 80);
  if (term.length < 2) return [];
  const ids = s.businesses.map((b) => b.id);
  if (!ids.length) return [];
  const slug = new Map(s.businesses.map((b) => [b.id, b.slug]));
  const multi = s.businesses.length > 1;
  const bname = new Map(s.businesses.map((b) => [b.id, b.name]));
  const like = `%${term.replace(/[%_]/g, "")}%`;
  const digits = term.replace(/\D/g, "");
  const { contacts, leads, jobs, quotes, invoices } = schema;
  const fullName = sql`concat(${contacts.firstName}, ' ', ${contacts.lastName})`;
  const [cs, ls, js, qs, is] = await Promise.all([
    db.select().from(contacts).where(and(inArray(contacts.businessId, ids), or(ilike(fullName, like), ilike(contacts.email, like), ilike(contacts.address, like), digits.length >= 4 ? sql`regexp_replace(coalesce(${contacts.phone}, ''), '\\D', '', 'g') like ${`%${digits}%`}` : sql`false`))).limit(6),
    db.select({ id: leads.id, b: leads.businessId, title: leads.title, stage: leads.stage }).from(leads).where(and(inArray(leads.businessId, ids), ilike(leads.title, like))).orderBy(desc(leads.createdAt)).limit(4),
    db.select({ id: jobs.id, b: jobs.businessId, name: jobs.name, number: jobs.number, status: jobs.status, address: jobs.address }).from(jobs).where(and(inArray(jobs.businessId, ids), or(ilike(jobs.name, like), ilike(jobs.number, like), ilike(jobs.address, like)))).orderBy(desc(jobs.createdAt)).limit(6),
    db.select({ id: quotes.id, b: quotes.businessId, title: quotes.title, number: quotes.number, status: quotes.status }).from(quotes).where(and(inArray(quotes.businessId, ids), or(ilike(quotes.title, like), ilike(quotes.number, like)))).orderBy(desc(quotes.createdAt)).limit(4),
    db.select({ id: invoices.id, b: invoices.businessId, number: invoices.number, status: invoices.status }).from(invoices).where(and(inArray(invoices.businessId, ids), ilike(invoices.number, like))).limit(4),
  ]);
  const tag = (b: string) => (multi ? ` · ${bname.get(b)}` : "");
  return [
    ...cs.map((c) => ({ kind: "Customer", title: `${c.firstName} ${c.lastName}`.trim() || c.phone || c.email || "Customer", sub: [c.phone, c.email, c.city].filter(Boolean).join(" · ") + tag(c.businessId), href: `/b/${slug.get(c.businessId)}/contacts/${c.id}` })),
    ...js.map((j) => ({ kind: "Job", title: j.name, sub: [j.number, j.status.replace("_", " "), j.address].filter(Boolean).join(" · ") + tag(j.b), href: `/b/${slug.get(j.b)}/jobs/${j.id}` })),
    ...ls.map((l) => ({ kind: "Lead", title: l.title, sub: l.stage.replace("_", " ") + tag(l.b), href: `/b/${slug.get(l.b)}/leads/${l.id}` })),
    ...qs.map((x) => ({ kind: "Quote", title: x.title, sub: `${x.number} · ${x.status}${tag(x.b)}`, href: `/b/${slug.get(x.b)}/quotes/${x.id}` })),
    ...is.map((x) => ({ kind: "Invoice", title: x.number, sub: x.status + tag(x.b), href: `/b/${slug.get(x.b)}/invoices?view=all` })),
  ];
}
