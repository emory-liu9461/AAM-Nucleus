import { giveProviderFieldAccess, saveProvider } from "@/app/provider-actions";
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

export function ProviderList({ slug, providers, onField, canGiveAccess }: { slug: string; providers: WorkProvider[]; onField: Set<string>; canGiveAccess: boolean }) {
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
              {/* One form in both states, so the sign-in details stay on screen once access is given. */}
              <div data-provider-field={onField.has(p.id) ? "on" : "off"} className="space-y-1">
                {onField.has(p.id) && <p className="text-sm text-good">✓ Field app: on the crew list. Pick them under Crew on a job, or on its tasks, like anyone on the crew.</p>}
                {canGiveAccess && p.active && (
                  <ActionForm action={giveProviderFieldAccess.bind(null, slug, p.id)} submit={onField.has(p.id) ? "Send new sign-in details" : "📱 Give field app access"} pendingText="Setting up…" buttonClassName={onField.has(p.id) ? "btn-ghost text-xs" : "btn"}>
                    <input type="hidden" name="reset" value={onField.has(p.id) ? "1" : ""} />
                    {!onField.has(p.id) && <p className="text-xs text-muted">{p.email ? `A crew sign-in for ${p.email}: they're added to the crew list, see the jobs they're on in the field app and plan them. The sign-in details go to them.` : "Add their email first: it's their sign-in."}</p>}
                  </ActionForm>
                )}
              </div>
              <details>
                <summary className="cursor-pointer text-sm font-medium">Edit details</summary>
                <ProviderForm slug={slug} p={p} />
              </details>
            </div>
          ))}
        </div>
      )}
      <details className="card">
        <summary className="cursor-pointer text-sm font-semibold">+ Add work provider</summary>
        <ProviderForm slug={slug} />
      </details>
    </section>
  );
}
