import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { and, desc, eq, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import type { SocialPhoto } from "@/db/schema";
import { postAction } from "@/app/social-actions";
import { Badge } from "@/components/Badge";
import { CopyButton } from "@/components/CopyButton";
import { ConfirmButton } from "@/components/ConfirmButton";
import { requireBusinessPage } from "@/lib/session";
import { businessTz } from "@/lib/calendar";
import { metaSettings } from "@/lib/meta";
import { NETWORKS, connectedNetworks, postPhotoUrl, thumbUrl } from "@/lib/social-posts";
import { bufferChannels } from "@/lib/buffer";
import { appBase } from "@/lib/twilio";
import { logoUrl } from "@/lib/site-defaults";

const { socialPosts, jobs, jobPhotos, projectPhotos, users } = schema;

export default async function PostEditor({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<{ msg?: string; err?: string }> }) {
  const [{ slug, id }, { msg, err }] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { business: b } = await requireBusinessPage(slug, "manage_social");
  const [row] = await db.select({ p: socialPosts, approver: users.name }).from(socialPosts).leftJoin(users, eq(users.id, socialPosts.approvedById)).where(and(eq(socialPosts.id, id), eq(socialPosts.businessId, b.id)));
  if (!row) notFound();
  const { p } = row;
  const [job] = p.jobId ? await db.select({ name: jobs.name, portal: jobs.portalToken }).from(jobs).where(eq(jobs.id, p.jobId)) : [];

  // Photos to choose from: this job's (or recent jobs'), plus the website gallery.
  const jobPics = await db
    .select({ id: jobPhotos.id, portal: jobs.portalToken, job: jobs.name })
    .from(jobPhotos).innerJoin(jobs, eq(jobs.id, jobPhotos.jobId))
    .where(and(p.jobId ? eq(jobPhotos.jobId, p.jobId) : eq(jobPhotos.businessId, b.id), ne(jobPhotos.kind, "receipt")))
    .orderBy(p.jobId ? jobPhotos.createdAt : desc(jobPhotos.createdAt)).limit(40);
  const sitePics = await db.select({ id: projectPhotos.id, caption: projectPhotos.caption }).from(projectPhotos).where(eq(projectPhotos.businessId, b.id)).orderBy(projectPhotos.sortOrder, desc(projectPhotos.createdAt)).limit(30);
  const portalOf = new Map(jobPics.map((j) => [j.id, j.portal]));
  const key = (x: SocialPhoto) => `${x.source}:${x.id}`;
  const chosen = new Set(p.photos.map(key));
  const options: { ref: SocialPhoto; thumb: string; label: string }[] = [
    ...p.photos.map((x) => ({ ref: x, thumb: thumbUrl(x, portalOf.get(x.id) ?? job?.portal, p.token), label: x.source === "job" ? "Job photo" : x.source === "card" ? "Drawn card" : "Website photo" })),
    ...jobPics.filter((j) => !chosen.has(`job:${j.id}`)).map((j) => ({ ref: { source: "job" as const, id: j.id }, thumb: `/p/${j.portal}/photo/${j.id}`, label: j.job })),
    ...sitePics.filter((s) => !chosen.has(`site:${s.id}`)).map((s) => ({ ref: { source: "site" as const, id: s.id }, thumb: `/api/public/photos/${s.id}`, label: s.caption || "Website photo" })),
  ];

  const nets = connectedNetworks(b);
  const googleLinked = (await db.select({ id: schema.socialAccounts.id }).from(schema.socialAccounts).where(and(eq(schema.socialAccounts.businessId, b.id), eq(schema.socialAccounts.channel, "google")))).length > 0;
  const ms = metaSettings(b);
  const tz = businessTz(b);
  const local = (d: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(d).replace(" ", "T");
  const nice = (d: Date) => d.toLocaleString("en-CA", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const editable = p.status === "draft" || p.status === "approved" || p.status === "failed";
  const base = appBase(await headers());
  const act = postAction.bind(null, b.slug, p.id);
  const tags = (p.caption.match(/#\w+/g) ?? []).length;

  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={`/b/${b.slug}/social/posts`} className="text-sm text-muted hover:text-ink">← Social posts</Link>
          <h1 className="flex items-center gap-2 text-xl font-semibold">{job ? `Post: ${job.name}` : "Social post"} <Badge value={p.status} /></h1>
          <p className="text-sm text-muted">
            {p.approvedAt && p.status !== "draft" ? `Approved by ${row.approver ?? "a manager"}` : "Not approved yet"}
            {p.status === "scheduled" && p.scheduledAt ? ` · goes out ${nice(p.scheduledAt)}` : ""}
            {p.publishedAt ? ` · posted ${nice(p.publishedAt)}` : ""}
          </p>
        </div>
      </div>
      {msg && <p className="card border-good/40 bg-good/10 text-sm">{msg}</p>}
      {err && <p className="card border-bad/40 bg-bad/10 text-sm">{err}</p>}

      {Object.keys(p.results).length > 0 && (
        <section className="card space-y-1 text-sm">
          <h2 className="font-semibold">Results</h2>
          {Object.entries(p.results).map(([n, r]) => r && (
            <div key={n}>
              <strong>{NETWORKS.find((x) => x.key === n)?.label ?? n}:</strong>{" "}
              {r.error ? <span className="text-bad">{r.error}</span> : r.note ? <span>{r.note}. <a className="text-accent hover:underline" href={r.url} target="_blank" rel="noreferrer">open Buffer ↗</a></span> : r.scheduled ? <span>scheduled with Facebook for {p.scheduledAt ? nice(p.scheduledAt) : "later"}</span> : r.url ? <a className="text-accent hover:underline" href={r.url} target="_blank" rel="noreferrer">view the post ↗</a> : "posted"}
            </div>
          ))}
        </section>
      )}

      <form action={act} className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        <div className="space-y-5">
          <section className="card space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-semibold">Photos</h2>
              <span className="text-xs text-muted">Tick up to 10. The first ticked photo is the cover. Instagram needs at least one.</span>
            </div>
            {options.length === 0 ? <p className="text-sm text-muted">No photos yet. Crews add them to jobs (Customer workflow → progress updates), or add some under Social → Project photos.</p> : (
              <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {options.map((o) => (
                  <li key={key(o.ref)}>
                    <label className={`group relative block cursor-pointer overflow-hidden rounded-lg border-2 border-transparent has-[:checked]:border-accent ${editable ? "" : "pointer-events-none"}`}>
                      <input type="checkbox" name="photo" value={key(o.ref)} defaultChecked={chosen.has(key(o.ref))} disabled={!editable} className="absolute left-2 top-2 h-4 w-4" />
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={o.thumb} alt="" loading="lazy" className="aspect-square w-full object-cover" />
                      <span className="block truncate bg-panel px-1.5 py-0.5 text-[10px] text-muted">{o.label}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card space-y-3">
            <label className="field">
              <span className="flex flex-wrap items-baseline justify-between gap-2"><span>Caption</span><span className="font-normal text-muted">{p.caption.length} / 2,200 · {tags} hashtag{tags === 1 ? "" : "s"}</span></span>
              <textarea name="caption" className="input min-h-48" defaultValue={p.caption} disabled={!editable} maxLength={2200} placeholder="What should people know about this job?" />
            </label>
            {editable && (
              <div className="flex flex-wrap items-end gap-2">
                <label className="field min-w-56 flex-1">Ask the AI for a new version (optional)<input className="input" name="instruction" placeholder="e.g. shorter, mention our spring booking" /></label>
                <button className="btn-ghost" name="do" value="rewrite">Rewrite caption</button>
              </div>
            )}
          </section>
        </div>

        <div className="space-y-5">
          <section className="card space-y-3">
            <h2 className="font-semibold">Where</h2>
            {NETWORKS.map((n) => {
              const ok = n.key === "google" || nets[n.key];
              return (
                <label key={n.key} className={`flex items-start gap-2 text-sm ${ok ? "" : "opacity-60"}`}>
                  <input type="checkbox" name="network" value={n.key} defaultChecked={p.networks.includes(n.key)} disabled={!editable || !ok} className="mt-1" />
                  <span>
                    <span className="font-medium">{n.label}</span>
                    <span className="block text-xs text-muted">
                      {n.key === "facebook" ? (nets.facebook ? `Posts to ${ms.pageName}` : "Not connected (Social → Connections)")
                        : n.key === "instagram" ? (nets.instagram ? `Posts to @${ms.igUsername ?? "your account"}` : "Link an Instagram professional account to the Facebook Page")
                        : n.key === "buffer" ? (nets.buffer ? `Queues it on ${bufferChannels(b).map((c) => c.name).join(", ")} (at the time below, or Buffer's next slot)` : "Not connected (Social → Connections)")
                        : googleLinked ? "Posts to your Google Business Profile (Add update), with a Learn more button to your website" : "Copy and paste below, or connect Google on Social → Stats to post automatically"}
                    </span>
                  </span>
                </label>
              );
            })}
            <label className="field">When (optional, {tz.replace(/_/g, " ")})
              <input className="input" type="datetime-local" name="when" defaultValue={p.scheduledAt ? local(p.scheduledAt) : ""} disabled={!editable} />
              <span className="font-normal">Leave empty to publish when you press Publish now. Facebook posts at the exact time; Instagram goes out at the next scheduled check.</span>
            </label>
          </section>

          <section className="card space-y-2">
            {editable && <button className="btn-ghost w-full" name="do" value="save">Save</button>}
            {p.status === "draft" && <button className="btn w-full" name="do" value="approve">Approve</button>}
            {(p.status === "approved" || p.status === "failed") && (
              <>
                <ConfirmButton className="btn w-full" name="do" value="publish" message="Publish this post now? It goes public on the networks you ticked.">{p.status === "failed" ? "Try again" : "Publish now"}</ConfirmButton>
                <button className="btn-ghost w-full" name="do" value="schedule">Schedule for the time above</button>
                <button className="w-full text-xs text-muted hover:text-ink" name="do" value="draft">Back to draft</button>
              </>
            )}
            {p.status === "scheduled" && <button className="btn-ghost w-full" name="do" value="draft">Cancel schedule (back to draft)</button>}
            {p.status !== "published" && <button className="w-full text-xs text-muted hover:text-ink" name="do" value="posted">I posted it myself: mark as posted</button>}
            {(p.status === "draft" || p.status === "approved") && <ConfirmButton className="w-full text-xs text-muted hover:text-bad" name="do" value="delete" message="Delete this post?">Delete post</ConfirmButton>}
            <p className="text-xs text-muted">Editing an approved post sends it back for approval.</p>
          </section>

          <section className="card space-y-3 text-sm">
            <h2 className="font-semibold">Share it yourself</h2>
            <p className="text-xs text-muted">For Google Business Profile, or anywhere else: copy the caption, download the photos, then post at business.google.com (Add update).</p>
            <div className="flex flex-wrap gap-2">
              <CopyButton value={p.caption} label="Copy caption" className="btn-ghost py-1 text-xs" />
              <a className="btn-ghost py-1 text-xs" href="https://business.google.com/" target="_blank" rel="noreferrer">Open Google Business ↗</a>
            </div>
            {p.photos.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {p.photos.map((_, i) => <a key={i} className="text-xs text-accent hover:underline" href={`${postPhotoUrl(base, p, i)}?download=1`}>Photo {i + 1} ↓</a>)}
              </div>
            )}
          </section>

          <section className="card space-y-2">
            <h2 className="text-sm font-semibold">Preview</h2>
            <div className="overflow-hidden rounded-lg border border-line bg-white text-sm text-black">
              <div className="flex items-center gap-2 p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {logoUrl(b) ? <img src={logoUrl(b)!} alt="" className="h-7 w-7 rounded-full border object-contain" /> : <span className="h-7 w-7 rounded-full bg-gray-200" />}
                <span className="font-semibold">{ms.pageName ?? b.name}</span>
              </div>
              {p.photos[0] && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={thumbUrl(p.photos[0], portalOf.get(p.photos[0].id) ?? job?.portal, p.token)} alt="" className="aspect-square w-full object-cover" />
              )}
              {p.photos.length > 1 && <div className="px-2 pt-1 text-xs text-gray-500">1 of {p.photos.length} photos</div>}
              <p className="whitespace-pre-line p-2">{p.caption || "Your caption…"}</p>
            </div>
          </section>
        </div>
      </form>
    </div>
  );
}
