"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Photo } from "@/lib/site";

type Props = {
  photos: (Photo & { src: string; alt: string; meta: string })[];
  services: { slug: string; name: string }[];
};

const BADGE: Record<string, string> = { before: "Before", after: "After" };

/** The "Our work" gallery: filter by service, and tap a photo to see it full size (arrow keys / swipe-free buttons). */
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

  const step = useCallback((d: number) => setOpen((i) => (i === null ? null : (i + d + list.length) % list.length)), [list.length]);
  useEffect(() => {
    if (open === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
      if (e.key === "ArrowRight") step(1);
      if (e.key === "ArrowLeft") step(-1);
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, step]);

  const shown = open === null ? null : list[open];
  return (
    <div className="space-y-6">
      {tabs.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by service">
          {[{ slug: "all", name: "All work" }, ...tabs].map((t) => (
            <button key={t.slug} type="button" onClick={() => setFilter(t.slug)} aria-pressed={filter === t.slug}
              className={`rounded-full border px-4 py-1.5 text-sm font-medium transition ${filter === t.slug ? "border-brand bg-brand text-white" : "border-line bg-white text-muted hover:border-brand hover:text-brand"}`}>
              {t.name} <span className="opacity-70">{t.slug === "all" ? photos.length : counts.get(t.slug)}</span>
            </button>
          ))}
        </div>
      )}

      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((p, i) => (
          <li key={p.id} className="overflow-hidden rounded-xl border border-line bg-white">
            <button type="button" onClick={() => setOpen(i)} className="group block w-full text-left" aria-label={`View larger: ${p.alt}`}>
              <div className="relative overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.src} alt={p.alt} width={p.width ?? undefined} height={p.height ?? undefined} loading="lazy" className="aspect-[4/3] w-full object-cover transition duration-300 group-hover:scale-[1.03]" />
                {BADGE[p.kind] && <span className="absolute left-3 top-3 rounded-full bg-ink/80 px-2.5 py-0.5 text-xs font-semibold text-white">{BADGE[p.kind]}</span>}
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

      {shown && (
        <div className="fixed inset-0 z-[60] flex flex-col bg-black/90 p-4 text-white" role="dialog" aria-modal="true" aria-label={shown.alt} onClick={() => setOpen(null)}>
          <div className="flex items-center justify-between text-sm">
            <span className="opacity-80">{(open ?? 0) + 1} / {list.length}</span>
            <button type="button" className="rounded-full px-3 py-1.5 text-2xl leading-none hover:bg-white/10" aria-label="Close" onClick={() => setOpen(null)}>×</button>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center" onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={shown.src} alt={shown.alt} className="max-h-full max-w-full rounded-lg object-contain" />
            {list.length > 1 && (
              <>
                <button type="button" onClick={() => step(-1)} aria-label="Previous photo" className="absolute left-0 top-1/2 -translate-y-1/2 rounded-full bg-black/50 px-3 py-2 text-2xl hover:bg-black/70">‹</button>
                <button type="button" onClick={() => step(1)} aria-label="Next photo" className="absolute right-0 top-1/2 -translate-y-1/2 rounded-full bg-black/50 px-3 py-2 text-2xl hover:bg-black/70">›</button>
              </>
            )}
          </div>
          {(shown.caption || shown.meta || BADGE[shown.kind]) && (
            <p className="mx-auto mt-3 max-w-2xl text-center text-sm" onClick={(e) => e.stopPropagation()}>
              {BADGE[shown.kind] && <b className="mr-2 uppercase">{BADGE[shown.kind]}</b>}
              {shown.caption}{shown.caption && shown.meta ? " · " : ""}<span className="opacity-75">{shown.meta}</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
