import Link from "next/link";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireOffice } from "@/lib/session";
import { addDays, businessTz, localDay } from "@/lib/calendar";
import { KEEP_PER_JOB, eraseCandidates, mb, nextEraseDate, photoPolicy, photoStorage, splitBeforeAfter } from "@/lib/photo-archive";
import { ActionForm } from "@/components/ActionForm";
import { savePhotoCleanup } from "@/app/photo-actions";

export const metadata = { title: "Photos & storage" };

const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const PER_PAGE = 12;

/**
 * The photo gallery: one card per job (latest photos first), its before photos and its after photos.
 * The owner also gets storage, the zip export and the yearly clean-up here.
 */
export default async function PhotosPage({ searchParams }: { searchParams: Promise<{ b?: string; q?: string; page?: string }> }) {
  const s = await requireOffice();
  const sp = await searchParams;
  const owner = s.user.role === "owner";
  const tz = s.businesses[0] ? businessTz(s.businesses[0]) : "America/Toronto";
  const today = localDay(new Date(), tz);
  const gallery = await Gallery({ businesses: s.businesses, sp, tz });
  if (!owner) return <div className="max-w-5xl space-y-5"><Header />{gallery}</div>;
  const [p, st] = await Promise.all([photoPolicy(), photoStorage()]);
  const next = nextEraseDate(p, today);
  const c = await eraseCandidates(next, p);
  const from = p.exportedThrough ? addDays(p.exportedThrough, 1) : "";
  const daysLeft = Math.round((new Date(`${next}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 864e5);
  const [mm, dd] = p.day.split("-");

  return (
    <div className="max-w-5xl space-y-5">
      <Header />

      {p.erase && (
        <section className={`card border-2 text-sm ${daysLeft <= 30 ? "border-amber-400 bg-amber-50 dark:bg-amber-900/30" : "border-line"}`} data-erase-reminder>
          <div className="font-semibold">🗑️ Photos are erased every year: next clean-up {fmt(next)} ({daysLeft === 0 ? "today" : `in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`})</div>
          <p className="mt-1">
            It erases job photos taken before <b>{fmt(c.cutoffDay)}</b> that you&apos;ve exported: <b data-erase-count>{c.erase.length + c.eraseChat.length}</b> photo{c.erase.length + c.eraseChat.length === 1 ? "" : "s"} ({mb(c.bytes)}) right now.
            {c.notExported > 0 && <> <span className="font-semibold text-bad" data-not-exported>{c.notExported} older photo{c.notExported === 1 ? " hasn't" : "s haven't"} been exported yet</span>, so {c.notExported === 1 ? "it's" : "they're"} kept until you export {c.notExported === 1 ? "it" : "them"}.</>}
          </p>
          <p className="mt-1 text-xs text-muted">Always kept: each job&apos;s {KEEP_PER_JOB} before-and-after photos (its 5 &ldquo;before&rdquo; photos, or else the 5 earliest, and the 5 latest), receipts (tax records) and photos used in social posts. You&apos;ll get an email 30 and 7 days before.</p>
        </section>
      )}

      <details className="card space-y-3" id="storage">
        <summary className="cursor-pointer font-semibold">💾 Storage, export &amp; yearly clean-up</summary>
      <section className="mt-3 space-y-1 text-sm">
        <div className="card-title mb-0">Storage</div>
        <p data-storage>Job photos: <b>{st.jobPhotos.toLocaleString()}</b> ({mb(st.jobBytes)}) · Team chat photos: <b>{st.chatPhotos.toLocaleString()}</b> ({mb(st.chatBytes)}) · Whole database: <b>{mb(st.database)}</b></p>
        <p className="text-xs text-muted">Neon charges about $0.35 per GB a month on paid plans; the free plan stops at 1 GB.</p>
      </section>

      <section className="space-y-3 border-t border-line pt-3 text-sm" id="export">
        <div>
          <div className="card-title mb-0">📦 Export photos</div>
          <p className="text-xs text-muted">
            A zip with one folder per business and job; each file starts with the date and time it was taken. Save it to OneDrive.
            {p.exportedThrough ? <> Exported so far: everything up to <b data-exported-through>{fmt(p.exportedThrough)}</b>.</> : <> Nothing exported yet.</>}
          </p>
        </div>
        <form action="/api/photos/export" method="get" className="flex flex-wrap items-end gap-2" data-export-form>
          <label className="field">From<input className="input" type="date" name="from" defaultValue={from} max={today} /></label>
          <label className="field">To<input className="input" type="date" name="to" defaultValue={today} max={today} required /></label>
          <button className="btn">⬇ Download zip</button>
        </form>
        <p className="text-xs text-muted">Leave From empty to export everything. A big export can take a few minutes; if it stops, export a shorter range at a time.</p>
      </section>

      <section className="space-y-2 border-t border-line pt-3 text-sm" id="cleanup">
        <div className="card-title mb-0">Yearly clean-up</div>
        <ActionForm action={savePhotoCleanup} submit="Save" className="flex flex-wrap items-end gap-3">
          <label className="flex items-center gap-2 pb-2"><input type="checkbox" name="erase" defaultChecked={p.erase} className="h-4 w-4" /> Erase old photos once a year</label>
          <DayPicker month={mm} day={dd} />
        </ActionForm>
        {p.lastErased && <p className="text-xs text-muted">Last clean-up: {fmt(p.lastErased)}.</p>}
      </section>
      </details>

      {gallery}
    </div>
  );
}

/** Month and day (no year): one hidden "MM-DD" built by the two selects' names. */
function DayPicker({ month, day }: { month: string; day: string }) {
  return (
    <label className="field">On
      <select className="input" name="day" defaultValue={`${month}-${day}`}>
        {MONTHS.flatMap((m, i) => [1, 15].map((d) => {
          const v = `${String(i + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
          return <option key={v} value={v}>{m} {d}</option>;
        }))}
      </select>
    </label>
  );
}

function Header() {
  return (
    <div>
      <h1 className="text-2xl font-semibold">Photos</h1>
      <p className="text-sm text-muted">Every job&apos;s photos, newest first: before the work started and after. Receipts are on each job&apos;s costing.</p>
    </div>
  );
}

type Biz = (typeof schema.businesses.$inferSelect);

/** One card per job with photos: its before photos and after photos (sign-offs and progress). */
async function Gallery({ businesses, sp, tz }: { businesses: Biz[]; sp: { b?: string; q?: string; page?: string }; tz: string }) {
  const { jobPhotos, jobs, contacts } = schema;
  const pick = businesses.filter((b) => !sp.b || b.slug === sp.b);
  const page = Math.max(1, Number(sp.page) || 1);
  const q = (sp.q ?? "").trim().slice(0, 80);
  const where = and(
    inArray(jobs.businessId, pick.length ? pick.map((b) => b.id) : ["00000000-0000-0000-0000-000000000000"]),
    ne(jobPhotos.kind, "receipt"),
    q ? sql`(${jobs.name} ilike ${"%" + q + "%"} or ${jobs.number} ilike ${"%" + q + "%"} or ${contacts.lastName} ilike ${"%" + q + "%"} or ${jobs.address} ilike ${"%" + q + "%"})` : sql`true`,
  );
  const rows = await db
    .select({ id: jobs.id, name: jobs.name, number: jobs.number, address: jobs.address, status: jobs.status, businessId: jobs.businessId, first: contacts.firstName, last: contacts.lastName, n: sql<number>`count(*)::int`, latest: sql<Date>`max(${jobPhotos.createdAt})` })
    .from(jobPhotos)
    .innerJoin(jobs, eq(jobs.id, jobPhotos.jobId))
    .innerJoin(contacts, eq(contacts.id, jobs.contactId))
    .where(where)
    .groupBy(jobs.id, contacts.id)
    .orderBy(desc(sql`max(${jobPhotos.createdAt})`))
    .limit(PER_PAGE + 1)
    .offset((page - 1) * PER_PAGE);
  const shown = rows.slice(0, PER_PAGE);
  const photos = shown.length
    ? await db.select({ id: jobPhotos.id, jobId: jobPhotos.jobId, kind: jobPhotos.kind, createdAt: jobPhotos.createdAt }).from(jobPhotos).where(and(inArray(jobPhotos.jobId, shown.map((r) => r.id)), ne(jobPhotos.kind, "receipt"))).orderBy(jobPhotos.createdAt)
    : [];
  const biz = new Map(businesses.map((b) => [b.id, b]));
  const link = (o: Record<string, string | undefined>) => {
    const u = new URLSearchParams(Object.entries({ b: sp.b, q: sp.q, ...o }).filter(([, v]) => v) as [string, string][]);
    return `/photos${u.size ? `?${u}` : ""}`;
  };
  const day = (d: Date) => d.toLocaleDateString("en-US", { timeZone: tz, month: "short", day: "numeric", year: "numeric" });
  return (
    <section className="space-y-3" data-gallery>
      <form className="flex flex-wrap items-end gap-2" action="/photos">
        {businesses.length > 1 && (
          <label className="field">Business
            <select className="input" name="b" defaultValue={sp.b ?? ""}>
              <option value="">All businesses</option>
              {businesses.map((b) => <option key={b.id} value={b.slug}>{b.name}</option>)}
            </select>
          </label>
        )}
        <label className="field min-w-0 flex-1">Find a job<input className="input" name="q" defaultValue={q} placeholder="Job, number, customer or address" /></label>
        <button className="btn-ghost">Search</button>
      </form>
      {shown.length === 0 && <p className="card text-sm text-muted">No job photos{q ? ` matching “${q}”` : ""} yet.</p>}
      {shown.map((j) => {
        const { before, after } = splitBeforeAfter(photos.filter((p) => p.jobId === j.id));
        const b = biz.get(j.businessId);
        return (
          <article key={j.id} className="card space-y-3" data-gallery-job={j.id}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="min-w-0">
                <Link href={b ? `/b/${b.slug}/jobs/${j.id}` : "#"} className="font-semibold hover:text-accent">
                  {j.number && <span className="mr-1.5 rounded bg-bg px-1.5 font-mono text-xs font-semibold">{j.number}</span>}{j.name}
                </Link>
                <div className="text-xs text-muted">{[j.first, j.last].filter(Boolean).join(" ")}{j.address ? ` · ${j.address}` : ""}{b && businesses.length > 1 ? ` · ${b.name}` : ""}</div>
              </div>
              <span className="text-xs text-muted">{j.n} photo{j.n === 1 ? "" : "s"} · latest {day(new Date(j.latest))}</span>
            </div>
            <Row title="Before" kind="before" ids={before.map((p) => p.id)} empty="No before photos" />
            <Row title="After" kind="after" ids={after.map((p) => p.id)} empty="No after photos yet" latestFirst />
          </article>
        );
      })}
      <div className="flex justify-between text-sm">
        {page > 1 ? <Link className="text-accent hover:underline" href={link({ page: String(page - 1) })}>← Newer jobs</Link> : <span />}
        {rows.length > PER_PAGE && <Link className="text-accent hover:underline" href={link({ page: String(page + 1) })}>Older jobs →</Link>}
      </div>
    </section>
  );
}

/** A row of thumbnails: the first 5 shown, the rest behind "N more". */
function Row({ title, kind, ids, empty, latestFirst }: { title: string; kind: string; ids: string[]; empty: string; latestFirst?: boolean }) {
  const list = latestFirst ? [...ids].reverse() : ids;
  const img = (p: string) => (
    <a key={p} href={`/api/job-photos/${p}`} target="_blank" rel="noreferrer" className="block">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/api/job-photos/${p}`} alt={`${title} photo`} className="h-28 w-28 rounded-lg object-cover sm:h-32 sm:w-32" loading="lazy" />
    </a>
  );
  return (
    <div data-gallery-row={kind} data-count={ids.length}>
      <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{title} · {ids.length}</div>
      {ids.length === 0 ? <p className="text-xs text-muted">{empty}</p> : (
        <div className="flex flex-wrap gap-2">
          {list.slice(0, 5).map(img)}
          {list.length > 5 && (
            <details className="w-full">
              <summary className="cursor-pointer text-xs text-accent">{list.length - 5} more</summary>
              <div className="mt-2 flex flex-wrap gap-2">{list.slice(5).map(img)}</div>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
