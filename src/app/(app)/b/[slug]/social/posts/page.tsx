import Link from "next/link";
import { inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { newPost } from "@/app/social-actions";
import { Badge } from "@/components/Badge";
import { requireBusinessPage } from "@/lib/session";
import { businessTz } from "@/lib/calendar";
import { metaSettings } from "@/lib/meta";
import { connectedNetworks, networkLabel, postIdeas, postsFor, thumbUrl } from "@/lib/social-posts";
import { bufferChannels, bufferSettings } from "@/lib/buffer";
import { plannerAvailable } from "@/lib/post-agent";
import { planPostsNow } from "@/app/buffer-actions";
import { ActionForm } from "@/components/ActionForm";
import { fmtDate } from "@/lib/format";
import { logoFor } from "@/lib/site-defaults";

/* Social posts: ideas from finished jobs, drafts, the schedule and what's been posted. */
export default async function PostsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ msg?: string }> }) {
  const [{ slug }, { msg }] = await Promise.all([params, searchParams]);
  const { business: b, user } = await requireBusinessPage(slug, "manage_social");
  const [ideas, posts] = await Promise.all([postIdeas(b.id), postsFor(b.id)]);
  const jobIds = [...new Set(posts.map((p) => p.jobId).filter(Boolean))] as string[];
  const portals = jobIds.length ? await db.select({ id: schema.jobs.id, portal: schema.jobs.portalToken }).from(schema.jobs).where(inArray(schema.jobs.id, jobIds)) : [];
  const portalOf = new Map(portals.map((p) => [p.id, p.portal]));
  const nets = connectedNetworks(b);
  const ms = metaSettings(b);
  const tz = businessTz(b);
  const when = (d: Date) => d.toLocaleString("en-CA", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

  const groups: [string, typeof posts][] = [
    ["Needs approval", posts.filter((p) => p.status === "draft")],
    ["Approved, ready to go", posts.filter((p) => p.status === "approved" || p.status === "failed")],
    ["Scheduled", posts.filter((p) => p.status === "scheduled" || p.status === "publishing").sort((a, z) => (a.scheduledAt?.getTime() ?? 0) - (z.scheduledAt?.getTime() ?? 0))],
    ["Posted", posts.filter((p) => p.status === "published")],
  ];

  return (
    <div className="space-y-5">
      {msg && <p className="card border-good/40 bg-good/10 text-sm">{msg}</p>}
      <section className="card flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm">
          <div className="font-semibold">Where posts go</div>
          <div className="mt-1 flex flex-wrap gap-2">
            <span className={`pill ${nets.facebook ? "bg-good/15 text-good" : "bg-bg text-muted"}`}>Facebook{nets.facebook ? `: ${ms.pageName}` : ": not connected"}</span>
            <span className={`pill ${nets.instagram ? "bg-good/15 text-good" : "bg-bg text-muted"}`}>Instagram{nets.instagram ? `: @${ms.igUsername ?? "linked"}` : ": not connected"}</span>
            <span className="pill bg-bg text-muted">Google Business: copy and paste</span>
            <span className={`pill ${nets.buffer ? "bg-good/15 text-good" : "bg-bg text-muted"}`}>Buffer{nets.buffer ? `: ${bufferChannels(b).map((c) => c.name).join(", ")}` : ": not connected"}</span>
          </div>
          {!nets.facebook && <p className="mt-2 text-xs text-muted">{user.role === "owner" ? <>Connect Facebook and Instagram in <Link className="text-accent hover:underline" href={`/b/${b.slug}/social/connections#meta`}>Social → Connections</Link>. Until then, every post can be copied and shared by hand.</> : "An owner can connect Facebook and Instagram in Settings. Until then, every post can be copied and shared by hand."}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {logoFor(b) && <a href={`/api/logo-set/${b.slug}`} className="btn-ghost" download>Download logo set</a>}
          <form action={newPost.bind(null, b.slug, null)}><button className="btn">+ New post</button></form>
        </div>
      </section>

      {nets.buffer && plannerAvailable() && (
        <section className="card flex flex-wrap items-start justify-between gap-3" data-planner>
          <div className="min-w-0 flex-1 text-sm">
            <h2 className="font-semibold">Weekly post planner</h2>
            <p className="text-muted">Claude drafts posts from finished jobs (approve them below) and saves short-video ideas to Buffer&apos;s Ideas board.{bufferSettings(b).weekly ? " Runs every week." : " Turn on weekly runs in Social → Connections."}</p>
            {bufferSettings(b).lastSummary && <p className="mt-2 whitespace-pre-line rounded-lg bg-bg p-2 text-xs">{bufferSettings(b).lastSummary}</p>}
          </div>
          <ActionForm action={planPostsNow.bind(null, b.slug)} submit="Plan posts now" pendingText="Claude is planning…" buttonClassName="btn-ghost">{null}</ActionForm>
        </section>
      )}

      {ideas.length > 0 && (
        <section className="card space-y-3">
          <div>
            <h2 className="font-semibold">Ideas: finished jobs with photos</h2>
            <p className="text-sm text-muted">One click picks the before and after photos and writes a caption for you to check.</p>
          </div>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {ideas.map((j) => (
              <li key={j.id} className="flex items-center justify-between gap-2 rounded-lg border border-line p-3 text-sm">
                <span><span className="font-medium">{j.name}</span><span className="block text-xs text-muted">{Number(j.photos)} photo{Number(j.photos) === 1 ? "" : "s"}{j.endDate ? ` · finished ${fmtDate(j.endDate)}` : ""}</span></span>
                <form action={newPost.bind(null, b.slug, j.id)}><button className="btn py-1 text-xs">Create post</button></form>
              </li>
            ))}
          </ul>
        </section>
      )}

      {groups.map(([title, list]) => list.length > 0 && (
        <section key={title} className="card space-y-3">
          <h2 className="font-semibold">{title} <span className="text-sm font-normal text-muted">({list.length})</span></h2>
          <ul className="divide-y divide-line">
            {list.slice(0, title === "Posted" ? 30 : 100).map((p) => (
              <li key={p.id}>
                <Link href={`/b/${b.slug}/social/posts/${p.id}`} className="flex items-center gap-3 py-2.5 hover:bg-bg">
                  {p.photos[0] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={thumbUrl(p.photos[0], p.jobId ? portalOf.get(p.jobId) : null, p.token)} alt="" className="h-14 w-14 shrink-0 rounded-lg object-cover" />
                  ) : <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-bg text-xs text-muted">Text</span>}
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-sm">{p.caption || <em className="text-muted">No caption yet</em>}</span>
                    <span className="mt-0.5 block text-xs text-muted">
                      {p.networks.map(networkLabel).join(", ") || "No networks chosen"}
                      {p.status === "scheduled" && p.scheduledAt ? ` · ${when(p.scheduledAt)}` : ""}
                      {p.status === "published" && p.publishedAt ? ` · ${when(p.publishedAt)}` : ""}
                      {p.status === "failed" ? " · something didn't go out" : ""}
                    </span>
                  </span>
                  <Badge value={p.status} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {posts.length === 0 && ideas.length === 0 && <p className="card text-sm text-muted">No posts yet. Finish a job with photos, or start a new post from your website photos.</p>}
    </div>
  );
}
