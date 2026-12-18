import { saveProvider } from "@/app/provider-actions";
import { ActionForm } from "@/components/ActionForm";
import type { WorkProvider } from "@/db/schema";

/* Staff page: outside companies who take whole jobs (they price them and bring their own crew). */

function ProviderForm({ slug, p }: { slug: string; p?: WorkProvider }) {
  return (
    <ActionForm action={saveProvider.bind(null, slug, p?.id ?? null)} submit={p ? "Save" : "Add work provider"} resetOnSuccess={!p} className="mt-3 grid gap-3 sm:grid-cols-2">
      <label className="field">Company *<input className="input" name="company" required maxLength={120} defaultValue={p?.company ?? ""} placeholder="Smith Roofing Ltd." /></label>
      <label className="field">Contact name<input className="input" name="contactName" maxLength={120} defaultValue={p?.contactName ?? ""} /></label>
      <label className="field">Trade<input className="input" name="trade" maxLength={80} defaultValue={p?.trade ?? ""} placeholder="Roofing, electrical, flooring…" /></label>
      <label className="field">Mobile phone<input className="input" name="phone" type="tel" maxLength={40} defaultValue={p?.phone ?? ""} /></label>
      <label className="field">Email<input className="input" name="email" type="email" maxLength={200} defaultValue={p?.email ?? ""} /></label>
      <label className="field">Notes (insurance, WSIB, rates…)<input className="input" name="notes" maxLength={1000} defaultValue={p?.notes ?? ""} /></label>
      {p && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={p.active} /> Active (can be asked for prices)</label>}
    </ActionForm>
  );
}

export function ProviderList({ slug, providers }: { slug: string; providers: WorkProvider[] }) {
  return (
    <section className="space-y-3" id="providers" data-providers>
      <div>
        <h2 className="font-semibold">Work providers ({providers.filter((p) => p.active).length})</h2>
        <p className="text-sm text-muted">Outside companies who take a whole job: they give one price, bring their own crew, and you pay them once the customer pays you. Ask one for a price from a quote.</p>
      </div>
      {providers.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2">
          {providers.map((p) => (
            <div key={p.id} className={`card space-y-2 ${p.active ? "" : "opacity-60"}`} data-provider={p.company}>
              <div>
                <div className="font-semibold">{p.company}{!p.active && <span className="pill ml-2 bg-gray-500/15 text-xs">Inactive</span>}</div>
                <div className="text-sm text-muted">{[p.contactName, p.trade].filter(Boolean).join(" · ")}</div>
              </div>
              <ul className="space-y-1 text-sm">
                {p.phone && <li><a className="hover:underline" href={`tel:${p.phone.replace(/[^\d+]/g, "")}`}>📞 {p.phone}</a></li>}
                {p.email && <li><a className="hover:underline" href={`mailto:${p.email}`}>✉️ {p.email}</a></li>}
                {p.notes && <li className="text-muted">{p.notes}</li>}
              </ul>
              <details>
                <summary className="cursor-pointer text-sm font-medium">Edit details</summary>
                <ProviderForm slug={slug} p={p} />
              </details>
            </div>
          ))}
        </div>
      )}
      <div className="card">
        <h3 className="text-sm font-semibold">Add work provider</h3>
        <ProviderForm slug={slug} />
      </div>
    </section>
  );
}
