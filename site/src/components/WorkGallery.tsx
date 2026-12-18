"use client";

import { useMemo, useState } from "react";
import { Lightbox } from "./Lightbox";
import type { Photo } from "@/lib/site";
import { photoImg } from "@/lib/site";

type Props = {
  photos: (Photo & { src: string; alt: string; meta: string })[];
  services: { slug: string; name: string }[];
};

const BADGE: Record<string, string> = { before: "Before", after: "After" };

/** The "Our work" gallery: filter by service, and tap a photo to see it full size. */
export function WorkGallery({ photos, services }: Props) {
  const [filter, setFilter] = useState<string>("all");
  const [open, setOpen] = useState<number | null>(null);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of photos) if (p.service) m.set(p.service, (m.get(p.service) ?? 0) + 1);
    return m;
  }, [photos]);
  const tabs = services.filter((s) => counts.get(s.slug));
  const list = filter === "all" ? photos : photos.filter((p) => p.service === filter);

  return (
    <div className="space-y-6">
      {tabs.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by service">
          {[{ slug: "all", name: "All work" }, ...tabs].map((t) => (
            <button key={t.slug} type="button" onClick={() => setFilter(t.slug)} aria-pressed={filter === t.slug}
              className={`rounded-full border px-4 py-1.5 text-sm font-medium transition ${filter === t.slug ? "border-brand bg-brand text-on-night" : "border-line bg-raised text-muted hover:border-brand hover:text-brand"}`}>
              {t.name} <span className="opacity-70">{t.slug === "all" ? photos.length : counts.get(t.slug)}</span>
            </button>
          ))}
        </div>
      )}

      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((p, i) => (
          <li key={p.id} className="overflow-hidden rounded-xl border border-line bg-raised">
            <button type="button" onClick={() => setOpen(i)} className="group block w-full text-left" aria-label={`View larger: ${p.alt}`}>
              <div className="relative overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img {...photoImg(p, "(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw")} alt={p.alt} loading="lazy" className="aspect-[4/3] w-full object-cover transition duration-300 group-hover:scale-[1.03]" />
                {BADGE[p.kind] && <span className="absolute left-3 top-3 rounded-full bg-ink/80 px-2.5 py-0.5 text-xs font-semibold text-on-night">{BADGE[p.kind]}</span>}
              </div>
              {(p.caption || p.meta) && (
                <div className="p-3 text-sm">
                  {p.caption && <div className="font-medium">{p.caption}</div>}
                  {p.meta && <div className="text-muted">{p.meta}</div>}
                </div>
              )}
            </button>
          </li>
        ))}
      </ul>

      {open !== null && <Lightbox items={list} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
}
