import Link from "next/link";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { unansweredLeads, waitText, WAIT_MINUTES } from "@/lib/speed";
import { NavLink } from "@/components/NavLink";
import { can, requireBusiness, type Permission } from "@/lib/session";
import { after } from "next/server";
import { advanceStartedJobs } from "@/lib/jobs";
import { sendStartedMessages } from "@/lib/workflow";

const TABS: [string, string, Permission | Permission[] | null][] = [
  ["", "Dashboard", "view_financials"],
  ["/leads", "Leads", null],
  ["/inbox", "Inbox", null],
  ["/contacts", "Contacts", null],
  ["/jobs", "Jobs", null],
  ["/invoices", "Invoices", "manage_invoices"],
  ["/schedule", "Schedule", null],
  ["/staff", "Staff", null],
  ["/workflow", "Customer workflow", null],
  ["/social", "Social", ["manage_business", "manage_social"]], // stats, website, posts, marketing, connections, AI assistant
  ["/settings", "Settings", "manage_business"],
];

export default async function BusinessLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { business: b, user } = await requireBusiness(slug);
  const base = `/b/${b.slug}`;
  await advanceStartedJobs(b.id); // jobs whose scheduled work has started -> In progress
  // ...and their customers get the link to follow the job (after the page is sent, so it never slows it down).
  after(() => sendStartedMessages(b.id).catch((e) => console.error("started messages:", e)));
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)` })
    .from(schema.leads)
    // New leads, plus lost/won leads that were brought back and haven't been moved on yet.
    .where(and(eq(schema.leads.businessId, b.id), sql`(${schema.leads.stage} = 'new' or (${schema.leads.reopenedAt} is not null and ${schema.leads.stage} not in ('won','lost')))`));
  const newLeads = Number(n);
  // Open jobs: scheduled or in progress (the Jobs list's "Active" tab).
  const [{ open }] = await db
    .select({ open: sql<number>`count(*)` })
    .from(schema.jobs)
    .where(and(eq(schema.jobs.businessId, b.id), sql`${schema.jobs.status} in ('scheduled','in_progress')`));
  const openJobs = Number(open);
  // Conversations whose latest message is from the customer (waiting for a reply).
  const waiting = await db.execute(sql`
    select count(*)::int as n from (
      select distinct on (m.conversation_id) m.author
      from inbox_messages m where m.business_id = ${b.id} and m.created_at > now() - interval '14 days'
      order by m.conversation_id, m.created_at desc
    ) x where x.author = 'customer'`);
  const inboxWaiting = Number((waiting as unknown as { n: number }[])[0]?.n ?? 0);
  const waitingLeads = await unansweredLeads(b.id);
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2 text-sm text-muted">
        <span className="h-3 w-3 rounded-full" style={{ background: b.color }} />
        <span className="font-semibold text-ink">{b.name}</span>
        <span>· {b.trade}</span>
        {b.archived && <span className="pill bg-gray-500/15">Archived</span>}
      </div>
      {b.testSettings?.on && (
        <div className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm" data-test-banner>
          <strong>Test mode is on.</strong> Emails and texts meant for customers go to you instead.{" "}
          {can(user, "manage_business") && <Link className="text-accent hover:underline" href={`${base}/settings#testing`}>Turn it off</Link>}
        </div>
      )}
      <nav className="-mx-1 flex gap-1 overflow-x-auto border-b border-line pb-2">
        {TABS.filter(([, , perm]) => !perm || [perm].flat().some((p) => can(user, p))).map(([path, name]) => (
          // Social opens on Stats & optimize (or on Posts for someone who only manages posts).
          <NavLink key={name} href={base + (path === "/social" ? (can(user, "manage_business") ? "/social/stats" : "/social/posts") : path)} match={path === "/social" ? base + "/social" : undefined} exact={path === ""} className="shrink-0">
            {name}
            {name === "Inbox" && inboxWaiting > 0 && (
              <span className="rounded-full bg-accent px-1.5 text-[11px] font-semibold leading-5 text-white" title={`${inboxWaiting} waiting for a reply`}>{inboxWaiting}</span>
            )}
            {name === "Jobs" && openJobs > 0 && (
              <span className="rounded-full bg-accent px-1.5 text-[11px] font-semibold leading-5 text-white" title={`${openJobs} open (scheduled or in progress)`} data-open-jobs={openJobs}>{openJobs}</span>
            )}
            {name === "Leads" && newLeads > 0 && (
              <span className="rounded-full bg-accent px-1.5 text-[11px] font-semibold leading-5 text-white" title={`${newLeads} new or reopened`}>{newLeads}</span>
            )}
          </NavLink>
        ))}
      </nav>
      {waitingLeads.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-bad/50 bg-bad/5 px-3 py-2 text-sm" data-unanswered={waitingLeads.length}>
          <span className="font-semibold text-bad">⏱ {waitingLeads.length === 1 ? "A new lead is" : `${waitingLeads.length} new leads are`} waiting for a reply</span>
          {waitingLeads.slice(0, 3).map((l) => (
            <Link key={l.id} href={`${base}/leads/${l.id}`} className="underline">{l.name} · {waitText(l.minutes)}</Link>
          ))}
          <span className="text-xs text-muted">The first business to answer usually gets the job. This clears once you text, email or call them (over {WAIT_MINUTES} min shows here).</span>
        </div>
      )}
      {children}
    </div>
  );
}
