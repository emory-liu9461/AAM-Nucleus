"use client";

import { useState } from "react";
import { Icon } from "./Icon";

type Img = { src: string; srcSet: string; sizes: string; width?: number; height?: number; alt: string };

/**
 * A before photo and its after photo stacked, with a handle visitors drag (or arrow-key) to
 * wipe between them. The range input does the work, so it works by touch, mouse and keyboard
 * and screen readers announce it.
 */
export function BeforeAfter({ before, after, label, rounded = "rounded-xl" }: { before: Img; after: Img; label: string; rounded?: string }) {
  const [pos, setPos] = useState(50);
  return (
    <div className={`group relative aspect-[4/3] select-none overflow-hidden bg-surface ${rounded}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img {...after} loading="lazy" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img {...before} loading="lazy" draggable={false} className="absolute inset-0 h-full w-full object-cover" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }} />
      <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-ink/80 px-2.5 py-0.5 text-xs font-semibold text-on-night">Before</span>
      <span className="pointer-events-none absolute right-3 top-3 rounded-full bg-brand px-2.5 py-0.5 text-xs font-semibold text-on-night">After</span>
      <div aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-raised shadow-[0_0_8px_color-mix(in_oklab,var(--ink)_35%,transparent)]" style={{ left: `${pos}%` }}>
        <span className="absolute top-1/2 left-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-raised text-ink shadow-lg ring-2 ring-transparent transition group-focus-within:ring-brand">
          <Icon name="chevrons-h" className="h-5 w-5" />
        </span>
      </div>
      <input
        type="range" min={0} max={100} step={1} value={pos} onChange={(e) => setPos(Number(e.target.value))}
        aria-label={`${label}: drag to compare before and after`} aria-valuetext={`${pos}% before`}
        className="absolute inset-0 h-full w-full cursor-ew-resize appearance-none bg-transparent opacity-0"
      />
    </div>
  );
}
