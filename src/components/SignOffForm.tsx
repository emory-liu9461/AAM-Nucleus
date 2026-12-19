"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { signOffItem } from "@/app/checklist-actions";
import { uploadJobPhotos } from "./upload-photos";
import { PhotoPicker } from "./PhotoPicker";
import { clearSteps, stepsLeft } from "./StepChecks";

/**
 * Check off one checklist item in three steps: a picture of the finished work (the phone's camera or
 * a picked photo), a note, and the completion time; then confirm. Photos upload first, then the item is ticked with them.
 */
export function SignOffForm({ slug, jobId, itemId, label, at, done }: { slug: string; jobId: string; itemId: string; label: string; at: string; done: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<{ busy: boolean; msg?: string; ok?: string; error?: string }>({ busy: false });
  const [photos, setPhotos] = useState<File[]>([]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const files = photos.slice(0, 10);
    // The item's steps (shown above it) all ticked first.
    const steps = stepsLeft(itemId);
    if (!done && steps.left.length) {
      steps.left[0].focus();
      return setState({ busy: false, error: `Tick the ${steps.left.length} step${steps.left.length === 1 ? "" : "s"} left on the list first.` });
    }
    try {
      const ids = await uploadJobPhotos(slug, jobId, files, "signoff", (msg) => setState({ busy: true, msg }));
      setState({ busy: true, msg: "Signing off…" });
      const r = await signOffItem(jobId, itemId, { finishedAt: String(data.get("finishedAt") ?? ""), photoIds: ids, note: String(data.get("note") ?? ""), stepsTicked: steps.ticked });
      if (r?.error) return setState({ busy: false, error: r.error });
      form.reset();
      clearSteps(itemId);
      setPhotos([]);
      setState({ busy: false, ok: r?.ok });
      router.refresh();
    } catch (err) {
      setState({ busy: false, error: err instanceof Error ? err.message : "Something went wrong" });
    }
  }

  return (
    <form onSubmit={onSubmit} className="mt-2 min-w-0 space-y-2.5 rounded-lg border border-line bg-bg/40 p-2.5" aria-label={`Sign off ${label}`} data-signoff-steps>
      <div className="field min-w-0" data-signoff-step="photo">
        <span className="font-semibold"><span className="mr-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-accent text-[11px] text-white">1</span>📷 Pictures of the finished work</span>
        <PhotoPicker files={photos} onChange={setPhotos} disabled={state.busy} />
      </div>
      <label className="field min-w-0" data-signoff-step="note">
        <span className="font-semibold"><span className="mr-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-accent text-[11px] text-white">2</span>📝 Leave a note</span>
        <input className="input w-full min-w-0" name="note" maxLength={500} placeholder="e.g. Customer approved the colour on the east wall" />
      </label>
      <label className="field min-w-0" data-signoff-step="time">
        <span className="font-semibold"><span className="mr-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-accent text-[11px] text-white">3</span>🕘 Completion time</span>
        <input className="input w-full min-w-0" type="datetime-local" name="finishedAt" defaultValue={at} step={60} required />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn" disabled={state.busy}>{state.busy ? state.msg : done ? "Update sign-off" : "✓ Confirm check off"}</button>
        {state.error && <span className="text-sm text-bad" role="alert">{state.error}</span>}
        {state.ok && <span className="text-sm text-good">{state.ok}</span>}
      </div>
    </form>
  );
}
