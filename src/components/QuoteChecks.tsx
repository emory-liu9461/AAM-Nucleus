import type { QuoteCheck } from "@/lib/quote-check";

/** The plan checked against the quote and the customer's wishes: ✓ for each match, ⚠️ for each difference. */
export function QuoteChecks({ checks }: { checks: QuoteCheck[] }) {
  if (!checks.length) return null;
  const off = checks.filter((c) => !c.ok).length;
  return (
    <div className={`space-y-1.5 rounded-lg border p-3 text-sm ${off ? "border-amber-500/50 bg-amber-500/10" : "border-good/40 bg-good/10"}`} id="quote-checks" data-quote-checks={off}>
      <div className="font-semibold">{off ? `⚠️ The plan differs from the quote in ${off} place${off === 1 ? "" : "s"}` : "✓ The plan matches the quote"}</div>
      <ul className="space-y-1">
        {checks.map((c) => (
          <li key={c.key} className="flex gap-2" data-check={c.key} data-ok={c.ok ? "1" : "0"}>
            <span className={c.ok ? "text-good" : "text-amber-600 dark:text-amber-400"}>{c.ok ? "✓" : "⚠️"}</span>
            <span><b>{c.label}:</b> {c.detail}</span>
          </li>
        ))}
      </ul>
      {off > 0 && <p className="text-xs text-muted">Change the plan to match, or if the difference is right (the scope changed, a bigger crew), tick that you&apos;ve checked it when you approve. A change to the price needs a new quote.</p>}
    </div>
  );
}
