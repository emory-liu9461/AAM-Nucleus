import type { QuoteCheck } from "@/lib/quote-check";
import { ActionForm } from "@/components/ActionForm";
import { fitPlan } from "@/app/checklist-actions";

/**
 * Checks with ✓ for each match and ⚠️ for each gap: the job plan against its quote ("plan"), or a
 * quote's margin and numbers before it's approved and sent ("quote").
 */
export function QuoteChecks({ checks, kind = "plan", fitJobId }: { checks: QuoteCheck[]; kind?: "plan" | "quote"; fitJobId?: string }) {
  if (!checks.length) return null;
  const off = checks.filter((c) => !c.ok).length;
  const blocked = checks.some((c) => !c.ok && c.blocks);
  // Days, crew hours or cost off the quote: offer to re-time the plan to the quoted hours.
  const canFit = kind === "plan" && fitJobId && checks.some((c) => !c.ok && ["days", "hours", "margin"].includes(c.key));
  const heading =
    kind === "quote"
      ? off ? `⚠️ ${off} thing${off === 1 ? "" : "s"} to check before this quote goes out` : "✓ The margin and numbers check out"
      : off ? `⚠️ The plan differs from the quote in ${off} place${off === 1 ? "" : "s"}` : "✓ The plan matches the quote";
  const hint =
    kind === "quote"
      ? blocked ? "Fix the price before approving: a quote can't go out below cost." : "Change the quote, or tick that you've checked it when you approve."
      : "Change the plan to match, or if the difference is right (the scope changed, a bigger crew), tick that you've checked it when you approve. A change to the price needs a new quote.";
  return (
    <div className={`space-y-1.5 rounded-lg border p-3 text-sm ${blocked ? "border-bad/50 bg-bad/10" : off ? "border-amber-500/50 bg-amber-500/10" : "border-good/40 bg-good/10"}`} id={kind === "quote" ? "send-checks" : "quote-checks"} data-quote-checks={off} data-checks-kind={kind} data-checks-blocked={blocked ? "1" : undefined}>
      <div className="font-semibold">{heading}</div>
      <ul className="space-y-1">
        {checks.map((c) => (
          <li key={c.key} className="flex gap-2" data-check={c.key} data-ok={c.ok ? "1" : "0"}>
            <span className={c.ok ? "text-good" : c.blocks ? "text-bad" : "text-amber-600 dark:text-amber-400"}>{c.ok ? "✓" : c.blocks ? "✕" : "⚠️"}</span>
            <span><b>{c.label}:</b> {c.detail}</span>
          </li>
        ))}
      </ul>
      {off > 0 && <p className="text-xs text-muted">{hint}</p>}
      {canFit && (
        <div data-fit-plan>
          <ActionForm action={fitPlan.bind(null, fitJobId)} submit="⚖️ Fit the plan to the quoted hours" pendingText="Fitting…" confirm="Re-time every open task to match the quote's hours? Times you set by hand are replaced.">{null}</ActionForm>
        </div>
      )}
    </div>
  );
}
