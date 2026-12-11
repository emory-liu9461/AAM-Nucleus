"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { signOffItem } from "@/app/checklist-actions";
import { resize } from "./PhotoUploader";

/**
 * Sign off one checklist item: photos of the finished work (taken with the phone's camera or picked),
 * when it was finished and a note. Photos upload first, then the item is ticked with them.
 */
export function SignOffForm({ slug, jobId, itemId, label, at, done }: { slug: string; jobId: string; itemId: string; label: string; at: string; done: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<{ busy: boolean; msg?: string; ok?: string; error?: string }>({ busy: false });

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const files = Array.from((form.elements.namedItem("photos") as HTMLInputElement).files ?? []).slice(0, 6);
    const ids: string[] = [];
    try {
      for (const [k, f] of files.entries()) {
        setState({ busy: true, msg: `Uploading photo ${k + 1} of ${files.length}…` });
        const { blob, width, height } = await resize(f);
        const fd = new FormData();
        fd.set("b", slug);
        fd.set("job", jobId);
        fd.set("kind", "signoff");
        fd.set("file", new File([blob], "photo.jpg", { type: "image/jpeg" }));
        fd.set("width", String(width));
        fd.set("height", String(height));
        const res = await fetch("/api/job-photos", { method: "POST", body: fd });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error ?? "Upload failed");
        ids.push(json.id);
      }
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
    <form onSubmit={onSubmit} className="mt-2 grid min-w-0 gap-2 sm:grid-cols-2" aria-label={`Sign off ${label}`}>
      <label className="field min-w-0">Finished at
        <input className="input w-full min-w-0" type="datetime-local" name="finishedAt" defaultValue={at} step={60} required />
      </label>
      <label className="field min-w-0">Photos of the finished work
        <input className="w-full min-w-0 text-sm" type="file" name="photos" accept="image/jpeg,image/png,image/webp,image/heic" capture="environment" multiple />
      </label>
      <label className="field min-w-0 sm:col-span-2">Note (optional)
        <input className="input w-full min-w-0" name="note" maxLength={500} placeholder="e.g. Customer approved the colour on the east wall" />
      </label>
      <div className="flex items-center gap-3 sm:col-span-2">
        <button className="btn" disabled={state.busy}>{state.busy ? state.msg : done ? "Update sign-off" : "✓ Sign off"}</button>
        {state.error && <span className="text-sm text-bad" role="alert">{state.error}</span>}
        {state.ok && <span className="text-sm text-good">{state.ok}</span>}
      </div>
    </form>
  );
}
