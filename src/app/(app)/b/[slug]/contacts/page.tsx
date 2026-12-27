import Link from "next/link";
import { desc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { getBusiness } from "@/lib/business";
import { fmtDate, label, money } from "@/lib/format";
import { ActionForm } from "@/components/ActionForm";
import { addPartner } from "@/app/partner-actions";
import { PARTNER_KINDS, partnerLabel, partnerStats } from "@/lib/referrals";

const { contacts, jobs } = schema;

export default async function ContactsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ q?: string }> }) {
  const [{ slug }, { q = "" }] = await Promise.all([params, searchParams]);
  const b = await getBusiness(slug);
  const like = `%${q}%`;
  const rows = await db
    .select({
      c: contacts,
      jobsCount: sql<number>`(select count(*) from ${jobs} where ${jobs.contactId} = ${contacts.id})`,
      lifetime: sql<number>`(select coalesce(sum(contract_value),0) from ${jobs} where ${jobs.contactId} = ${contacts.id} and status <> 'cancelled')`,
    })
    .from(contacts)
    .where(
      q
        ? sql`${contacts.businessId} = ${b.id} and (${contacts.firstName} || ' ' || ${contacts.lastName} ilike ${like} or ${contacts.phone} ilike ${like} or ${contacts.email} ilike ${like} or ${contacts.address} ilike ${like})`
        : eq(contacts.businessId, b.id),
    )
    .orderBy(desc(contacts.createdAt))
    .limit(300);
  const partners = await partnerStats(b.id);

  return (
    <div className="space-y-4">
      <form className="flex gap-2">
        <input className="input max-w-sm" name="q" defaultValue={q} placeholder="Search name, phone, email, address" />
        <button className="btn-ghost">Search</button>
      </form>
      <details className="card" id="partners" data-partners open={partners.length > 0 && !q}>
        <summary className="cursor-pointer">
          <span className="card-title">🤝 Referral partners</span>
          <span className="ml-2 text-xs text-muted">{partners.length ? `${partners.length} partner${partners.length === 1 ? "" : "s"} · ${partners.reduce((n, p) => n + p.won, 0)} jobs won from them` : "Realtors, property managers, designers and other trades who send you work"}</span>
        </summary>
        <p className="mt-2 text-sm text-muted">Businesses that meet your customers first. Each partner gets their own referral link (open them to copy it); requests through it are credited to them, so you can see who sends the most work and thank them.</p>
        {partners.length > 0 && (
          <table className="tbl mt-2 text-sm">
            <thead><tr><th>Partner</th><th>Kind</th><th className="text-right">Requests</th><th className="text-right">Jobs won</th><th className="text-right">Value</th><th>Last referral</th></tr></thead>
            <tbody>
              {partners.map((p) => (
                <tr key={p.id} data-partner-row>
                  <td className="font-medium"><Link className="hover:underline" href={`/b/${b.slug}/contacts/${p.id}`}>{p.firstName} {p.lastName}</Link>{p.notes?.startsWith("Company: ") && <span className="block text-xs text-muted">{p.notes.slice(9).split("\n")[0]}</span>}</td>
                  <td className="text-muted">{partnerLabel(p.kind)}</td>
                  <td className="text-right">{p.sent}</td>
                  <td className="text-right">{p.won}</td>
                  <td className="text-right">{money(p.value)}</td>
                  <td className="text-muted">{p.last ? fmtDate(new Date(p.last)) : "none yet"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <ActionForm action={addPartner.bind(null, b.slug)} submit="Add partner" className="mt-3 grid gap-2 sm:grid-cols-5">
          <input className="input" name="name" placeholder="Name" required />
          <input className="input" name="company" placeholder="Company (optional)" />
          <select className="input" name="kind" defaultValue="realtor">{PARTNER_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <input className="input" name="email" type="email" placeholder="Email" />
          <input className="input" name="phone" placeholder="Phone" />
        </ActionForm>
        <p className="mt-2 text-xs text-muted">Ideas: realtors (pre-sale painting and move-out cleaning), property managers (turnovers), stagers, flooring and renovation companies, the paint store counter. A thank-you (gift card, a reward per job) keeps referrals coming.</p>
      </details>

      <section className="card overflow-x-auto p-0">
        <table className="tbl">
          <thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Address</th><th>Source</th><th className="text-right">Jobs</th><th className="text-right">Lifetime value</th><th>Added</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={8} className="py-8 text-center text-muted">No contacts found.</td></tr>}
            {rows.map(({ c, jobsCount, lifetime }) => (
              <tr key={c.id}>
                <td className="font-medium"><Link className="hover:underline" href={`/b/${b.slug}/contacts/${c.id}`}>{c.firstName} {c.lastName}</Link></td>
                <td>{c.phone}</td>
                <td className="text-muted">{c.email}</td>
                <td className="text-muted">{[c.address, c.city].filter(Boolean).join(", ")}</td>
                <td className="text-muted">{label(c.source)}</td>
                <td className="text-right">{Number(jobsCount)}</td>
                <td className="text-right">{money(Number(lifetime))}</td>
                <td className="text-muted">{fmtDate(c.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
