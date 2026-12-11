import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession, isCrew } from "@/lib/session";
import { markThreadRead, threadAccess, threadMessages, visibleThreads, type Thread } from "@/lib/team-chat";
import { fmtDateTime } from "@/lib/format";
import { TeamThread } from "@/components/TeamThread";
import { TeamChatForm } from "@/components/TeamChatForm";
import { ThreadSeen } from "@/components/ThreadSeen";

export const metadata = { title: "Team chat" };

/**
 * Internal chat between the field crew and the office: a General thread per business and a thread
 * per job, which opens when someone is assigned to its site visit or work.
 */
export default async function TeamChat({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const s = await requireSession();
  const { t } = await searchParams;
  const threads = await visibleThreads(s, t);
  const sorted = [...threads].sort((a, z) => Number(z.unread) - Number(a.unread) || (z.last?.at.getTime() ?? 0) - (a.last?.at.getTime() ?? 0));
  let open: Thread | undefined;
  if (t) {
    if (!(await threadAccess(s, t))) notFound();
    open = threads.find((x) => x.key === t);
  }
  const where = open && (await threadAccess(s, open.key));
  const messages = where ? await threadMessages(where.business.id, { jobId: where.jobId, leadId: where.leadId }) : [];
  if (open) await markThreadRead(s.user.id, open.key);

  const workId = open?.leadId ?? open?.jobId;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Team chat</h1>
        <p className="text-sm text-muted">Talk with the crew and the office. A job&apos;s chat opens when someone is assigned to its site visit or work. Customers never see this.</p>
      </div>
      <div className="grid gap-4 md:grid-cols-[18rem_1fr]">
        <ul className={`card h-fit space-y-0.5 p-1.5 ${open ? "hidden md:block" : ""}`}>
          {sorted.map((x) => (
            <li key={x.key}>
              <Link href={`/chat?t=${x.key}`} className={`block rounded-md px-2.5 py-2 text-sm ${open?.key === x.key ? "bg-accent/10 ring-1 ring-accent/40" : "hover:bg-bg"}`}>
                <div className="flex items-center gap-1.5">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: x.business.color }} title={x.business.name} />
                  {x.number && <span className="rounded bg-bg px-1 font-mono text-[11px] font-semibold">{x.number}</span>}
                  <span className={`truncate ${x.unread ? "font-semibold" : ""}`}>{x.jobId || x.leadId ? x.title : `${x.business.name} · General`}</span>
                  {x.unread && <span className="ml-auto h-2 w-2 shrink-0 rounded-full bg-accent" title="New messages" />}
                </div>
                <div className="truncate pl-3.5 text-xs text-muted">
                  {x.last ? `${x.last.photo && !x.last.body ? "📷 Photo" : x.last.body} · ${fmtDateTime(x.last.at)}` : "No messages yet"}
                </div>
              </Link>
            </li>
          ))}
        </ul>
        {open ? (
          <section className="card flex flex-col p-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-3">
              <div>
                <Link href="/chat" className="text-xs text-muted hover:text-ink md:hidden">← All chats</Link>
                <div className="font-semibold">
                  {open.number && <span className="mr-1.5 rounded bg-bg px-1.5 font-mono text-xs">{open.number}</span>}
                  {workId ? open.title : "General"}
                </div>
                <div className="text-xs text-muted">{open.business.name}{workId ? " · this job's crew and the office" : " · everyone at this business"}</div>
              </div>
              {workId && (
                <div className="flex gap-3 text-xs">
                  <Link className="text-accent hover:underline" href={`/field/${workId}`}>Field view →</Link>
                  {!isCrew(s.user) && open.leadId && <Link className="text-accent hover:underline" href={`/b/${open.business.slug}/leads/${open.leadId}`}>Request →</Link>}
                </div>
              )}
            </div>
            <TeamThread messages={messages} me={s.user.id} />
            <TeamChatForm thread={open.key} />
            <ThreadSeen stale={open.unread} />
          </section>
        ) : (
          <p className="card hidden text-sm text-muted md:block">Pick a conversation.</p>
        )}
      </div>
    </div>
  );
}
