"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { addJobCost } from "@/app/cost-actions";
import { uploadJobPhotos } from "./upload-photos";

/** Add a receipt or invoice to a job: a photo of it (phone camera), the total, the store and what it was for. */
export function ReceiptForm({ slug, jobId, today }: { slug: string; jobId: string; today: string }) {
  const router = useRouter();
  const [state, setState] = useState<{ busy: boolean; msg?: string; ok?: string; error?: string }>({ busy: false });

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const files = Array.from((form.elements.namedItem("photos") as HTMLInputElement).files ?? []).slice(0, 6);
    try {
      const photoIds = await uploadJobPhotos(slug, jobId, files, "receipt", (msg) => setState({ busy: true, msg }));
      setState({ busy: true, msg: "Saving…" });
      const g = (k: string) => String(data.get(k) ?? "");
      const r = await addJobCost(jobId, { kind: g("kind"), vendor: g("vendor"), amount: g("amount"), spentOn: g("spentOn"), note: g("note"), photoIds });
      if (r?.error) return setState({ busy: false, error: r.error });
      form.reset();
      setState({ busy: false, ok: r?.ok });
      router.refresh();
    } catch (err) {
      setState({ busy: false, error: err instanceof Error ? err.message : "Something went wrong" });
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid min-w-0 gap-2 sm:grid-cols-2" aria-label="Add a receipt">
      <label className="field min-w-0 sm:col-span-2">Photo of the receipt or invoice
        <input className="w-full min-w-0 text-sm" type="file" name="photos" accept="image/jpeg,image/png,image/webp,image/heic" capture="environment" multiple />
      </label>
      <label className="field min-w-0">Total ($, with tax)
        <input className="input w-full min-w-0" name="amount" inputMode="decimal" required placeholder="123.45" />
      </label>
      <label className="field min-w-0">Store or supplier
        <input className="input w-full min-w-0" name="vendor" maxLength={100} placeholder="e.g. Home Depot" />
      </label>
      <label className="field min-w-0">For
        <select className="input w-full min-w-0" name="kind" defaultValue="material">
          <option value="material">Materials</option>
          <option value="other">Other (equipment rental, dump fee, parking…)</option>
        </select>
      </label>
      <label className="field min-w-0">Date
        <input className="input w-full min-w-0" type="date" name="spentOn" defaultValue={today} />
      </label>
      <label className="field min-w-0 sm:col-span-2">Note (optional)
        <input className="input w-full min-w-0" name="note" maxLength={500} placeholder="e.g. 4 gal Hale Navy eggshell, tape, rollers" />
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button className="btn" disabled={state.busy}>{state.busy ? state.msg : "🧾 Add receipt"}</button>
        {state.error && <span className="text-sm text-bad" role="alert">{state.error}</span>}
        {state.ok && <span className="text-sm text-good">{state.ok}</span>}
      </div>
    </form>
  );
}
