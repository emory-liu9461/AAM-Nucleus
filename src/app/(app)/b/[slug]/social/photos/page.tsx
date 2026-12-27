import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { deletePhoto, movePhoto, updatePhoto } from "@/app/actions";
import { PhotoUploader } from "@/components/PhotoUploader";
import { requireBusinessPage } from "@/lib/session";
import { publicSite } from "@/lib/site-defaults";

export default async function PhotosPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { business: b } = await requireBusinessPage(slug, "manage_business");
  const { content } = publicSite(b);
  const photos = await db
    .select({ id: schema.projectPhotos.id, caption: schema.projectPhotos.caption, kind: schema.projectPhotos.kind, serviceSlug: schema.projectPhotos.serviceSlug, areaSlug: schema.projectPhotos.areaSlug, bytes: schema.projectPhotos.bytes, pairId: schema.projectPhotos.pairId })
    .from(schema.projectPhotos)
    .where(eq(schema.projectPhotos.businessId, b.id))
    .orderBy(desc(schema.projectPhotos.sortOrder));
  const services = content.services.map((s) => ({ slug: s.slug, name: s.name }));
  const areas = content.serviceAreas;
  // A short label for each photo, used in the "Pairs with" list.
  const label = (id: string) => {
    const i = photos.findIndex((x) => x.id === id);
    const p = photos[i];
    return `#${i + 1} ${p.kind === "before" ? "Before" : "After"}${p.caption ? `: ${p.caption.slice(0, 40)}` : ""}`;
  };

  return (
    <div className="max-w-5xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold">Project photos</h1>
        <p className="text-sm text-muted">
          Photos of your work, shown on your website: a &ldquo;Recent projects&rdquo; section on the home page, the &ldquo;Our work&rdquo; page in the website menu, and on the matching service page.
          Real before-and-after photos win far more quotes than text. Mark a photo Before or After, save, then pick its partner: the pair shows on your website as a slider visitors can drag.
        </p>
      </div>
      <PhotoUploader slug={b.slug} services={services} areas={areas} />
      {photos.length === 0 ? (
        <p className="card text-sm text-muted">No photos yet.</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {photos.map((p, i) => (
            <div key={p.id} className="card space-y-2 p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/public/photos/${p.id}`} alt={p.caption ?? "Project photo"} className="aspect-[4/3] w-full rounded-lg object-cover" loading="lazy" />
              <form action={updatePhoto.bind(null, b.slug, p.id)} className="space-y-2 text-sm">
                <input className="input" name="caption" defaultValue={p.caption ?? ""} placeholder="Caption, e.g. Living room and hallway repaint, Oshawa" maxLength={200} title="Shown under the photo and read by Google" />
                <div className="grid grid-cols-2 gap-2 text-xs text-muted">
                  <label className="col-span-2">Type
                    <select className="input mt-0.5 px-2" name="kind" defaultValue={p.kind}><option value="photo">Finished work</option><option value="before">Before (pair with an after)</option><option value="after">After (pair with a before)</option></select>
                  </label>
                  <label>Service page
                    <select className="input mt-0.5 px-2" name="service" defaultValue={p.serviceSlug ?? ""} title="Shows on this service's page"><option value="">None</option>{services.map((s) => <option key={s.slug} value={s.slug}>{s.name}</option>)}</select>
                  </label>
                  <label>City page
                    <select className="input mt-0.5 px-2" name="area" defaultValue={p.areaSlug ?? ""} title="Shows on this city's page"><option value="">None</option>{areas.map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</select>
                  </label>
                </div>
                {p.kind !== "photo" && (
                  <label className="block text-xs text-muted">
                    {p.kind === "before" ? "After photo of the same spot" : "Before photo of the same spot"} (shown as a slider on your website)
                    <select className="input mt-1 px-1" name="pair" defaultValue={p.pairId ?? ""}>
                      <option value="">Not paired</option>
                      {photos.filter((o) => o.kind === (p.kind === "before" ? "after" : "before")).map((o) => <option key={o.id} value={o.id}>{label(o.id)}</option>)}
                    </select>
                  </label>
                )}
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted">#{i + 1}</span>
                  <button className="btn-ghost py-1 text-xs">Save</button>
                  <span className="ml-auto text-xs text-muted">{Math.round(p.bytes / 1024)} KB</span>
                </div>
              </form>
              <div className="flex items-center gap-2 text-xs">
                <form action={movePhoto.bind(null, b.slug, p.id, "up")}><button className="btn-ghost px-2 py-0.5" disabled={i === 0} aria-label="Move earlier">←</button></form>
                <form action={movePhoto.bind(null, b.slug, p.id, "down")}><button className="btn-ghost px-2 py-0.5" disabled={i === photos.length - 1} aria-label="Move later">→</button></form>
                <form action={deletePhoto.bind(null, b.slug, p.id)} className="ml-auto"><button className="text-muted hover:text-bad">Delete</button></form>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
