import type { JobMaterial } from "@/db/schema";
import { ActionForm } from "./ActionForm";
import { addMaterial, removeMaterial, togglePicked, updateMaterial } from "@/app/material-actions";

/**
 * The job's materials pick-up list, separate from the task checklist: one line per material, ticked
 * off as it's picked up. The office or the job's manager edits the list; anyone on the job ticks.
 */
export function MaterialsList({ jobId, list, canEdit, canTick, who, when }: { jobId: string; list: JobMaterial[]; canEdit: boolean; canTick: boolean; who: Map<string, string>; when: (d: Date) => string }) {
  const picked = list.filter((m) => m.pickedAt).length;
  return (
    <section className="card min-w-0 space-y-3 text-sm" id="materials" data-materials={list.length} data-picked={picked}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="card-title mb-0">🛒 Materials to pick up</div>
          <p className="text-xs text-muted">Tick each one off as it&apos;s picked up or loaded. It starts from the quote&apos;s materials; add anything else the job needs.</p>
        </div>
        {list.length > 0 && <span className={`text-xs font-semibold ${picked === list.length ? "text-good" : "text-muted"}`} data-picked-count>{picked} of {list.length} picked up{picked === list.length ? " ✓" : ""}</span>}
      </div>
      {list.length === 0 && <p className="text-muted">No materials listed yet.</p>}
      {list.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {list.map((m) => (
            <li key={m.id} className="px-2.5 py-2" data-material={m.pickedAt ? "picked" : "open"}>
              <div className="flex items-start gap-2.5">
                {canTick ? (
                  <form action={togglePicked.bind(null, jobId, m.id)}>
                    <button className={`flex h-6 w-6 items-center justify-center rounded-md border-2 text-sm font-bold ${m.pickedAt ? "border-good bg-good text-white" : "border-line bg-panel hover:border-good"}`} aria-label={m.pickedAt ? `Mark ${m.name} not picked up` : `Mark ${m.name} picked up`} data-pick={m.id}>
                      {m.pickedAt ? "✓" : ""}
                    </button>
                  </form>
                ) : (
                  <span className={`flex h-6 w-6 items-center justify-center rounded-md border-2 text-sm ${m.pickedAt ? "border-good bg-good text-white" : "border-line"}`}>{m.pickedAt ? "✓" : ""}</span>
                )}
                <div className="min-w-0 flex-1">
                  <div className={m.pickedAt ? "text-muted line-through" : "font-medium"}>
                    {m.qty && <span className="mr-1 font-semibold">{m.qty}{m.unit ? ` ${m.unit}` : ""} ·</span>}{m.name}
                  </div>
                  {m.note && <div className="text-xs text-muted">{m.note}</div>}
                  {m.pickedAt && <div className="text-xs text-good">Picked up{m.pickedById && who.get(m.pickedById) ? ` by ${who.get(m.pickedById)}` : ""}, {when(m.pickedAt)}</div>}
                </div>
                {canEdit && (
                  <form action={removeMaterial.bind(null, jobId, m.id)}>
                    <button className="text-muted hover:text-bad" aria-label={`Remove ${m.name}`}>×</button>
                  </form>
                )}
              </div>
              {canEdit && (
                <details className="mt-1 pl-8 text-xs">
                  <summary className="cursor-pointer text-accent">Edit</summary>
                  <ActionForm action={updateMaterial.bind(null, jobId, m.id)} submit="Save" className="mt-2 grid gap-2 sm:grid-cols-[1fr_80px_90px]" closeDetails>
                    <input className="input" name="name" defaultValue={m.name} aria-label="Material" maxLength={200} required />
                    <input className="input" name="qty" defaultValue={m.qty ?? ""} aria-label="How many" placeholder="Qty" maxLength={20} />
                    <input className="input" name="unit" defaultValue={m.unit ?? ""} aria-label="Unit" placeholder="Unit" maxLength={30} />
                    <input className="input sm:col-span-3" name="note" defaultValue={m.note ?? ""} aria-label="Note" placeholder="Colour, size, store…" maxLength={300} />
                  </ActionForm>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <details className="text-xs" data-add-material>
          <summary className="cursor-pointer font-medium text-accent">+ Add a material</summary>
          <ActionForm action={addMaterial.bind(null, jobId)} submit="Add" className="mt-2 grid gap-2 sm:grid-cols-[1fr_80px_90px]" resetOnSuccess>
            <input className="input" name="name" aria-label="Material" placeholder="e.g. Hale Navy HC-154 eggshell" maxLength={200} required />
            <input className="input" name="qty" aria-label="How many" placeholder="Qty" maxLength={20} />
            <input className="input" name="unit" aria-label="Unit" placeholder="gal" maxLength={30} />
            <input className="input sm:col-span-3" name="note" aria-label="Note" placeholder="Colour, size, store… (optional)" maxLength={300} />
          </ActionForm>
        </details>
      )}
    </section>
  );
}
