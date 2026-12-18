"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

export type ViewerPhoto = { id: string; src: string; alt: string; caption: string | null; meta?: string; kind: "before" | "after" | "photo" };

const BADGE: Record<string, string> = { before: "Before", after: "After" };

/** Full-size photo viewer: ‹ › buttons, arrow keys, swipe, Escape or tap outside to close. */
export function Lightbox({ items, index, onIndex, onClose }: { items: ViewerPhoto[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const step = useCallback((d: number) => onIndex((index + d + items.length) % items.length), [index, items.length, onIndex]);
  const touch = useRef<number | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") step(1);
      if (e.key === "ArrowLeft") step(-1);
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [step, onClose]);
  const p = items[index];
  if (!p) return null;
  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-night/90 p-4 text-on-night" role="dialog" aria-modal="true" aria-label={p.alt} onClick={onClose}
      onTouchStart={(e) => (touch.current = e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touch.current === null) return;
        const dx = e.changedTouches[0].clientX - touch.current;
        touch.current = null;
        if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
      }}>
      <div className="flex items-center justify-between text-sm">
        <span className="opacity-80">{index + 1} / {items.length}</span>
        <button type="button" className="rounded-full px-3 py-1.5 text-2xl leading-none hover:bg-raised/10" aria-label="Close" onClick={onClose}>×</button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center" onClick={(e) => e.stopPropagation()}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={p.src} alt={p.alt} className="max-h-full max-w-full rounded-lg object-contain" />
        {items.length > 1 && (
          <>
            <button type="button" onClick={() => step(-1)} aria-label="Previous photo" className="absolute left-0 top-1/2 -translate-y-1/2 rounded-full bg-night/50 px-3 py-2 text-2xl hover:bg-night/70"><Icon name="chevron-left" className="h-6 w-6" /></button>
            <button type="button" onClick={() => step(1)} aria-label="Next photo" className="absolute right-0 top-1/2 -translate-y-1/2 rounded-full bg-night/50 px-3 py-2 text-2xl hover:bg-night/70"><Icon name="chevron-right" className="h-6 w-6" /></button>
          </>
        )}
      </div>
      {(p.caption || p.meta || BADGE[p.kind]) && (
        <p className="mx-auto mt-3 max-w-2xl text-center text-sm" onClick={(e) => e.stopPropagation()}>
          {BADGE[p.kind] && <b className="mr-2">{BADGE[p.kind]}</b>}
          {p.caption}{p.caption && p.meta ? ", " : ""}<span className="opacity-75">{p.meta}</span>
        </p>
      )}
    </div>
  );
}

/**
 * Wraps a server-rendered photo grid: any element inside with data-photo="<index>" opens the
 * full-size viewer at that photo (so every theme's own layout gets it without changing its look).
 */
export function PhotoViewer({ items, children, className }: { items: ViewerPhoto[]; children: React.ReactNode; className?: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const pick = (target: EventTarget | null) => {
    const el = (target as HTMLElement | null)?.closest<HTMLElement>("[data-photo]");
    return el ? Number(el.dataset.photo) : null;
  };
  return (
    <div
      className={className}
      onClick={(e) => {
        const i = pick(e.target);
        if (i !== null) setOpen(i);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        const i = pick(e.target);
        if (i !== null) {
          e.preventDefault();
          setOpen(i);
        }
      }}
    >
      {children}
      {open !== null && <Lightbox items={items} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
}

/**
 * A sideways row of photos with ‹ › buttons that also moves on its own every few seconds.
 * It stops rotating once the visitor touches it, hovers, or prefers reduced motion, and wraps
 * back to the start at the end. Tapping a photo opens the full-size viewer.
 */
export function PhotoStrip({ items, itemClassName, imgClassName, captionClassName, intervalMs = 5000 }: { items: ViewerPhoto[]; itemClassName: string; imgClassName: string; captionClassName?: string; intervalMs?: number }) {
  const row = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const [stopped, setStopped] = useState(false); // the visitor took over
  const [edge, setEdge] = useState({ start: true, end: items.length < 2 });

  const update = useCallback(() => {
    const el = row.current;
    if (el) setEdge({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 8 });
  }, []);
  const move = useCallback((dir: number, wrap = false) => {
    const el = row.current;
    if (!el) return;
    const card = el.querySelector("li");
    const w = card ? card.getBoundingClientRect().width + 16 : el.clientWidth * 0.8;
    if (wrap && dir > 0 && el.scrollLeft + el.clientWidth >= el.scrollWidth - 8) el.scrollTo({ left: 0, behavior: "smooth" });
    else el.scrollBy({ left: dir * w, behavior: "smooth" });
  }, []);

  useEffect(() => {
    update();
    const el = row.current;
    el?.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      el?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [update]);

  useEffect(() => {
    if (stopped || paused || open !== null || items.length < 2) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") move(1, true);
    }, intervalMs);
    return () => clearInterval(t);
  }, [stopped, paused, open, items.length, move, intervalMs]);

  const btn = "absolute top-1/2 z-10 hidden -translate-y-1/2 rounded-full bg-raised/95 p-3 text-xl leading-none text-ink shadow-lg ring-1 ring-night/5 transition hover:scale-105 disabled:opacity-0 sm:block";
  return (
    <div className="relative" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocusCapture={() => setPaused(true)} onBlurCapture={() => setPaused(false)}>
      <ul ref={row} className="wrap flex snap-x snap-mandatory gap-4 overflow-x-auto pb-4 [scrollbar-width:none]" onTouchStart={() => setStopped(true)} onWheel={(e) => Math.abs(e.deltaX) > 4 && setStopped(true)} aria-label="Project photos">
        {items.map((p, i) => (
          <li key={p.id} className={itemClassName}>
            <button type="button" className="block w-full cursor-zoom-in text-left" onClick={() => { setStopped(true); setOpen(i); }} aria-label={`View larger: ${p.alt}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.src} srcSet={`${p.src}?w=480 480w, ${p.src}?w=960 960w, ${p.src} 1600w`} sizes="(min-width: 1024px) 32vw, (min-width: 640px) 48vw, 85vw" alt={p.alt} loading="lazy" className={imgClassName} />
              {p.caption && <p className={captionClassName}>{p.caption}</p>}
            </button>
          </li>
        ))}
      </ul>
      {items.length > 1 && (
        <>
          <button type="button" className={`${btn} left-3`} aria-label="Previous photos" disabled={edge.start} onClick={() => { setStopped(true); move(-1); }}><Icon name="chevron-left" className="h-6 w-6" /></button>
          <button type="button" className={`${btn} right-3`} aria-label="Next photos" disabled={edge.end} onClick={() => { setStopped(true); move(1); }}><Icon name="chevron-right" className="h-6 w-6" /></button>
        </>
      )}
      {open !== null && <Lightbox items={items} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
}
