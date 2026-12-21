import { ActionForm } from "./ActionForm";
import { ScopeBuilder } from "./ScopeBuilder";
import { saveJobScope } from "@/app/field-actions";
import type { JobScope, WalkTemplate } from "@/db/schema";
import { CUSTOMER_ID, SCOPE_UNITS, canQuote, scopeFilled, taskCount } from "@/lib/job-scope";

/**
 * The job description, built before quoting by whoever sees the job (worker, third party or office):
 * area by area what's to be done and how much, finishes, site conditions, what's not included.
 */
export function JobScopeBox({ id, scope, templates, template, tz, startOpen = false, readNow }: { id: string; scope: JobScope | null; templates: WalkTemplate[]; template: WalkTemplate; tz: string; startOpen?: boolean; readNow?: React.ReactNode }) {
  const fromCustomer = scope?.byId === CUSTOMER_ID;
  const filled = scopeFilled(scope);
  const standard = !scope?.ready && canQuote(scope);
  const n = taskCount(scope);
  const when = scope ? new Date(scope.updatedAt).toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
  const tone = scope?.ready || standard ? "border-good/40 bg-good/5" : filled ? "border-warn/50 bg-warn/5" : "border-accent/40 bg-accent/5";
  return (
    <div className={`space-y-2 rounded-lg border p-3 text-sm ${tone}`} id="job-scope" data-job-scope={scope?.ready ? "ready" : standard ? "standard" : filled ? "draft" : "none"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold">{scope?.ready ? "📝 Job description: ready to quote" : standard ? "📝 Standard job: ready to quote from the customer's answers" : fromCustomer ? "📝 Job description: what the customer told us" : filled ? "📝 Job description: in progress" : "📝 Build the job description"}</div>
        {scope && <span className="text-xs text-muted">{fromCustomer ? `From ${scope.sources?.join(", ") || "the customer"}` : scope.byName} · {when}{n ? ` · ${scope.areas.length} area${scope.areas.length === 1 ? "" : "s"}, ${n} item${n === 1 ? "" : "s"}` : ""}</span>}
      </div>
      {scope?.templateName && templates.length > 1 && <p className="text-xs text-muted">Walkthrough: {scope.templateName}</p>}
      {standard && <p className="text-xs" data-scope-standard>{template.name} is a standard job: it can be quoted on your default rates from what the customer told us, without a walkthrough. Book one only if something needs a look.</p>}
      {fromCustomer && !standard && <p className="text-xs text-muted" data-scope-from-customer>Filled in from what the customer said. Check it with them on the walkthrough, measure, and save it as yours.</p>}
      {readNow}
      {!filled && <p className="text-xs text-muted">Before anyone prices the job, go through each area with the customer and answer the walkthrough questions (set up in Settings → Walkthrough). The quote starts from it: the scope for the customer and a labour line per task.</p>}
      {filled && scope && (
        <div className="space-y-1.5 text-xs" data-scope-summary>
          {scope.summary && <p className="whitespace-pre-wrap">{scope.summary}</p>}
          {scope.areas.map((a, i) => (
            <div key={i}>
              <span className="font-semibold">{a.name}</span>
              <ul className="ml-4 list-disc">{(a.measures ?? []).map((m) => <li key={m.key}>{m.label}: {m.value}{m.factor ? <span className="text-muted"> (×{m.factor})</span> : null}</li>)}{a.tasks.map((t, j) => <li key={j}>{t.task}{t.qty ? ` · ${t.qty} ${t.unit ?? ""}` : ""}{t.notes ? <span className="text-muted"> · {t.notes}</span> : null}</li>)}</ul>
            </div>
          ))}
          {scope.finishes && <p><span className="font-semibold">Finishes:</span> {scope.finishes}</p>}
          {scope.conditions && <p><span className="font-semibold">Site conditions:</span> {scope.conditions}</p>}
          {scope.exclusions && <p><span className="font-semibold">Not included:</span> {scope.exclusions}</p>}
        </div>
      )}
      <details open={startOpen && !scope?.ready && !standard}>
        <summary className="cursor-pointer font-medium text-accent" data-scope-open>{filled ? "Edit the job description" : "Start the job description"}</summary>
        <ActionForm action={saveJobScope.bind(null, id)} submit="Save job description" pendingText="Saving…" className="mt-2 grid gap-3">
          <label className="field">What the customer wants<textarea className="input" name="summary" rows={2} maxLength={1000} defaultValue={scope?.summary} placeholder="e.g. Repaint the main floor before they move in on March 3. Same colours, refresh trim." /></label>
          <div className="field"><span>Areas and tasks</span>
            <ScopeBuilder templates={templates} current={template.key} initial={scope?.areas ?? []} units={SCOPE_UNITS} />
          </div>
          <label className="field">Materials and finishes the customer chose<textarea className="input" name="finishes" rows={2} maxLength={2000} defaultValue={scope?.finishes} placeholder="Products, colours, sheen, brands, who supplies what" /></label>
          <label className="field">Site conditions<textarea className="input" name="conditions" rows={2} maxLength={2000} defaultValue={scope?.conditions} placeholder="Access, parking, power and water, repairs found, furniture, pets, risks" /></label>
          <label className="field">Not included<input className="input" name="exclusions" maxLength={1000} defaultValue={scope?.exclusions} placeholder="e.g. Closets, exterior, moving heavy furniture" /></label>
          <label className="flex items-center gap-2 font-medium"><input type="checkbox" name="ready" defaultChecked={Boolean(scope?.ready)} data-scope-ready /> Ready for the quote (tells the office)</label>
        </ActionForm>
      </details>
    </div>
  );
}
