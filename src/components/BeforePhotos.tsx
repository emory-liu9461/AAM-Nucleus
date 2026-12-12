"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { uploadJobPhotos } from "./upload-photos";

export const BEFORE_GOAL = 5;

/**
 * Before the work starts: the crew take 5 photos of the work area as it is. They become the job's
 * "before" photos in the gallery, and are kept when old photos are cleaned up.
 */
export function BeforePhotos({ slug, jobId, ids }: { slug: string; jobId: string; ids: string[] }) {
  const router = useRouter();
  const [state, setState] = useState<{ busy: boolean; msg?: string; error?: string }>({ busy: false });
  const left = Math.max(0, BEFORE_GOAL - ids.length);
  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []).slice(0, 10);
    e.target.value = "";
    if (!files.length) return;
    try {
      await uploadJobPhotos(slug, jobId, files, "before", (msg) => setState({ busy: true, msg }));
      setState({ busy: false });
      router.refresh();
    } catch (err) {
      setState({ busy: false, error: err instanceof Error ? err.message : "Upload failed" });
    }
  }
  return (
    <section className={`card space-y-2 text-sm ${left ? "border-2 border-accent/60 bg-accent/5" : ""}`} id="before-photos" data-before-photos={ids.length}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold">📸 {left ? `Before you start: take ${BEFORE_GOAL} photos of the work area` : "Before photos"}</div>
        <span className={`text-xs font-semibold ${left ? "text-accent" : "text-good"}`}>{Math.min(ids.length, BEFORE_GOAL)} of {BEFORE_GOAL}{left ? "" : " ✓"}</span>
      </div>
      {left > 0 && <p className="text-xs text-muted">Wide shots of each wall, floor or area you&apos;ll work on, before anything is moved or touched. They&apos;re the &ldquo;before&rdquo; in the job&apos;s before-and-after photos.</p>}
      {ids.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {ids.map((p) => (
            <a key={p} href={`/api/job-photos/${p}`} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/job-photos/${p}`} alt="Before photo" className="h-16 w-16 rounded-md object-cover" loading="lazy" />
            </a>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <label className={`${left ? "btn" : "btn-ghost"} inline-flex cursor-pointer items-center gap-1.5`}>
          {state.busy ? state.msg : left ? `📷 Take ${left === BEFORE_GOAL ? "" : left + " more "}before photo${left === 1 ? "" : "s"}` : "📷 Add another before photo"}
          <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" capture="environment" className="sr-only" onChange={pick} disabled={state.busy} aria-label="Take a before photo" data-take-photo />
        </label>
        <label className="btn-ghost inline-flex cursor-pointer items-center gap-1.5">
          🖼️ Choose from gallery
          <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple className="sr-only" onChange={pick} disabled={state.busy} aria-label="Choose before photos" data-choose-photos />
        </label>
      </div>
      {state.error && <p className="text-xs text-bad" role="alert">{state.error}</p>}
    </section>
  );
}
