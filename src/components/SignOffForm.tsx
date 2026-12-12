"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { signOffItem } from "@/app/checklist-actions";
import { uploadJobPhotos } from "./upload-photos";

/**
 * Check off one checklist item in three steps: a picture of the finished work (the phone's camera or
 * a picked photo), a note, and the completion time; then confirm. Photos upload first, then the item is ticked with them.
 */
export function SignOffForm({ slug, jobId, itemId, label, at, done }: { slug: string; jobId: string; itemId: string; label: string; at: string; done: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<{ busy: boolean; msg?: string; ok?: string; error?: string }>({ busy: false });

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const files = Array.from((form.elements.namedItem("photos") as HTMLInputElement).files ?? []).slice(0, 6);
    try {
      const ids = await uploadJobPhotos(slug, jobId, files, "signoff", (msg) => setState({ busy: true, msg }));
      setState({ busy: true, msg: "Signing off…" });
      const r = await signOffItem(jobId, itemId, { finishedAt: String(data.get("finishedAt") ?? ""), photoIds: ids, note: String(data.get("note") ?? "") });
      if (r?.error) return setState({ busy: false, error: r.error });
      form.reset();
      setState({ busy: false, ok: r?.ok });
      router.refresh();
    } catch (err) {
      setState({ busy: false, error: err instanceof Error ? err.message : "Something went wrong" });
    }
  }

  return (
    <form onSubmit={onSubmit} className="mt-2 min-w-0 space-y-2.5 rounded-lg border border-line bg-bg/40 p-2.5" aria-label={`Sign off ${label}`} data-signoff-steps>
      <label className="field min-w-0" data-signoff-step="photo">
        <span className="font-semibold"><span className="mr-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-accent text-[11px] text-white">1</span>📷 Take a picture of the finished work</span>
        <input className="w-full min-w-0 text-sm" type="file" name="photos" accept="image/jpeg,image/png,image/webp,image/heic" capture="environment" multiple />
      </label>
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
