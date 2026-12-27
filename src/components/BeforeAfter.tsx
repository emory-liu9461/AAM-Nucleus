"use client";

import { useState } from "react";

/** Drag (or use the slider) to compare a before and an after picture. */
export function BeforeAfter({ before, after, beforeLabel = "Before", afterLabel = "After", caption }: { before: string; after: string; beforeLabel?: string; afterLabel?: string; caption?: string }) {
  const [pos, setPos] = useState(50);
  return (
    <figure className="space-y-1" data-before-after>
      <div className="relative aspect-[4/3] w-full select-none overflow-hidden rounded-lg bg-bg">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={after} alt={afterLabel} className="absolute inset-0 h-full w-full object-cover" loading="lazy" draggable={false} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={before} alt={beforeLabel} className="absolute inset-0 h-full w-full object-cover" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }} loading="lazy" draggable={false} />
        <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow" style={{ left: `${pos}%` }}>
          <span className="absolute top-1/2 left-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-xs font-bold text-ink shadow">↔</span>
        </div>
        <span className="pointer-events-none absolute top-2 left-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white">{beforeLabel}</span>
        <span className="pointer-events-none absolute top-2 right-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white">{afterLabel}</span>
        <input type="range" min={0} max={100} value={pos} onChange={(e) => setPos(Number(e.target.value))} aria-label={`Compare ${beforeLabel} and ${afterLabel}`} className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0" />
      </div>
      {caption && <figcaption className="text-xs text-muted">{caption}</figcaption>}
    </figure>
  );
}
