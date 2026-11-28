"use server";

import { randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { SocialNetwork, SocialPhoto } from "@/db/schema";
import { requireBusiness } from "@/lib/session";
import { appBase } from "@/lib/twilio";
import { businessTz } from "@/lib/calendar";
import { zonedToUtc } from "@/lib/availability";
import { connectedNetworks, draftCaption, jobMaterial, publishPost } from "@/lib/social-posts";

const { socialPosts } = schema;
const back = (slug: string, id: string, q: Record<string, string>) => `/b/${slug}/posts/${id}?${new URLSearchParams(q)}`;

/** Start a post: blank, or from a finished job (its photos and an AI-written caption). */
export async function newPost(slug: string, jobId: string | null) {
  const { business: b, user } = await requireBusiness(slug, "manage_social");
  let photos: SocialPhoto[] = [];
  let caption = "";
  let job: string | null = null;
  if (jobId) {
    const m = await jobMaterial(b.id, jobId);
    if (m) {
      job = m.job.id;
      // Up to 4: the first (before) and the latest (after) shots, and a couple in between.
      const ids = m.photos.length <= 4 ? m.photos : [m.photos[0], m.photos[Math.floor(m.photos.length / 3)], m.photos[Math.floor((2 * m.photos.length) / 3)], m.photos[m.photos.length - 1]];
      photos = ids.map((id) => ({ source: "job" as const, id }));
      caption = await draftCaption(b, { jobName: m.job.name, notes: m.notes, city: null, photoCount: photos.length });
    }
  }
  const nets = connectedNetworks(b);
  const networks: SocialNetwork[] = [...(nets.facebook ? ["facebook" as const] : []), ...(nets.instagram && photos.length ? ["instagram" as const] : []), "google"];
  const [p] = await db
    .insert(socialPosts)
    .values({ businessId: b.id, jobId: job, caption, photos, networks, token: randomBytes(16).toString("hex"), createdById: user.id })
    .returning({ id: socialPosts.id });
  redirect(`/b/${slug}/posts/${p.id}`);
}

/**
 * Everything the post editor does, from one form so edits are always saved first.
 * do = save | rewrite | approve | draft | publish | schedule | posted | delete
 */
export async function postAction(slug: string, id: string, form: FormData) {
  const { business: b, user } = await requireBusiness(slug, "manage_social");
  const [post] = await db.select().from(socialPosts).where(and(eq(socialPosts.id, id), eq(socialPosts.businessId, b.id)));
  if (!post) redirect(`/b/${slug}/posts`);
  const act = String(form.get("do") ?? "save");
  const locked = post.status === "published" || post.status === "publishing" || (post.status === "scheduled" && act !== "draft");

  if (act === "delete") {
    if (post.status === "published" || Object.values(post.results).some((r) => r?.id)) redirect(back(slug, id, { err: "This post is already on Facebook/Instagram. Delete it there; it stays here as a record." }));
    await db.delete(socialPosts).where(eq(socialPosts.id, post.id));
    revalidatePath(`/b/${slug}/posts`);
    redirect(`/b/${slug}/posts?msg=${encodeURIComponent("Post deleted.")}`);
  }

  // Save the edits (not once it's out or queued).
  let { caption, photos, networks, scheduledAt } = post;
  if (!locked) {
    caption = String(form.get("caption") ?? "").replace(/\r\n/g, "\n").trim().slice(0, 2200);
    photos = form.getAll("photo").map(String).filter((v) => /^(job|site):[0-9a-f-]{36}$/.test(v)).slice(0, 10)
      .map((v) => ({ source: v.slice(0, v.indexOf(":")) as SocialPhoto["source"], id: v.slice(v.indexOf(":") + 1) }));
    networks = form.getAll("network").map(String).filter((n): n is SocialNetwork => n === "facebook" || n === "instagram" || n === "google");
    const when = String(form.get("when") ?? "");
    scheduledAt = null;
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(when)) {
      const [d, t] = when.split("T");
      const [y, m, dd] = d.split("-").map(Number);
      const [hh, mm] = t.split(":").map(Number);
      scheduledAt = zonedToUtc(y, m, dd, hh, mm, businessTz(b));
    }
    // (Compare photos by "source:id": the database stores JSON keys in its own order.)
    const keys = (list: SocialPhoto[]) => list.map((x) => `${x.source}:${x.id}`).join(",");
    const changed = caption !== post.caption || keys(photos) !== keys(post.photos) || networks.join(",") !== post.networks.join(",");
    await db.update(socialPosts).set({
      caption, photos, networks, scheduledAt, updatedAt: new Date(),
      // Changing an approved post sends it back for approval.
      ...(changed && post.status === "approved" ? { status: "draft" as const, approvedAt: null, approvedById: null } : {}),
    }).where(eq(socialPosts.id, post.id));
    if (changed && post.status === "approved") post.status = "draft";
  }

  const problems = () => {
    if (!caption && !photos.length) return "Add a caption or at least one photo.";
    if (!networks.length) return "Choose where to post.";
    if (networks.includes("instagram") && !photos.length) return "Instagram posts need at least one photo.";
    if (networks.includes("instagram") && caption.length > 2200) return "Instagram captions can be up to 2,200 characters.";
    if ((caption.match(/#\w+/g) ?? []).length > 30) return "Instagram allows up to 30 hashtags.";
    const nets = connectedNetworks(b);
    if (networks.includes("facebook") && !nets.facebook) return "Facebook isn't connected (Settings → Facebook & Instagram). Untick it, or copy the post and share it yourself.";
    if (networks.includes("instagram") && !nets.instagram) return "No Instagram account is linked to the Facebook Page. Untick it, or copy the post and share it yourself.";
    return null;
  };

  revalidatePath(`/b/${slug}/posts`);
  switch (act) {
    case "rewrite": {
      if (locked) redirect(back(slug, id, { err: "This post has already gone out." }));
      const m = post.jobId ? await jobMaterial(b.id, post.jobId) : null;
      const text = await draftCaption(b, { jobName: m?.job.name, notes: m?.notes, photoCount: photos.length, current: caption, instruction: String(form.get("instruction") ?? "").slice(0, 300) || "Write a fresh version." });
      await db.update(socialPosts).set({ caption: text, updatedAt: new Date(), ...(post.status === "approved" ? { status: "draft" as const, approvedAt: null, approvedById: null } : {}) }).where(eq(socialPosts.id, post.id));
      redirect(back(slug, id, { msg: "New caption written. Check it before approving." }));
    }
    case "approve": {
      const p = problems();
      if (p) redirect(back(slug, id, { err: p }));
      await db.update(socialPosts).set({ status: "approved", approvedById: user.id, approvedAt: new Date() }).where(eq(socialPosts.id, post.id));
      redirect(back(slug, id, { msg: "Approved. Publish it now or schedule it." }));
    }
    case "draft": {
      if (post.status === "scheduled" && Object.values(post.results).some((r) => r?.id)) redirect(back(slug, id, { err: "Facebook already has this scheduled. Cancel it in Meta Business Suite, then make a new post." }));
      await db.update(socialPosts).set({ status: "draft", approvedAt: null, approvedById: null }).where(eq(socialPosts.id, post.id));
      redirect(back(slug, id, { msg: "Back to draft." }));
    }
    case "posted": {
      // Shared by hand (e.g. Google Business Profile).
      await db.update(socialPosts).set({ status: "published", publishedAt: new Date() }).where(eq(socialPosts.id, post.id));
      redirect(back(slug, id, { msg: "Marked as posted." }));
    }
    case "publish":
    case "schedule": {
      if (post.status !== "approved" && post.status !== "failed") redirect(back(slug, id, { err: "Approve the post first." }));
      const p = problems();
      if (p) redirect(back(slug, id, { err: p }));
      if (act === "schedule") {
        if (!scheduledAt || scheduledAt.getTime() < Date.now() + 10 * 60_000) redirect(back(slug, id, { err: "Pick a time at least 10 minutes from now." }));
        if (scheduledAt.getTime() > Date.now() + 29 * 864e5) redirect(back(slug, id, { err: "Schedule up to 4 weeks ahead." }));
      }
      const fresh = { ...post, caption, photos, networks, scheduledAt: act === "schedule" ? scheduledAt : null };
      if (act === "publish") await db.update(socialPosts).set({ scheduledAt: null }).where(eq(socialPosts.id, post.id));
      const auto = networks.filter((n) => n !== "google");
      if (!auto.length) {
        await db.update(socialPosts).set({ status: act === "schedule" ? "scheduled" : "approved" }).where(eq(socialPosts.id, post.id));
        redirect(back(slug, id, { msg: "Copy the caption and photos below to post on Google, then press Mark as posted." }));
      }
      const r = await publishPost(fresh, b, appBase(await headers()), { now: act === "publish" });
      const errs = Object.entries(r.results).filter(([, v]) => v?.error).map(([k, v]) => `${k}: ${v!.error}`);
      redirect(back(slug, id, errs.length ? { err: `Some of it didn't go out. ${errs.join(" ")}` } : { msg: r.status === "scheduled" ? "Scheduled." : "Published." }));
    }
    default:
      redirect(back(slug, id, { msg: "Saved." }));
  }
}
