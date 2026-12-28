import Link from "next/link";
import type { SetupStep } from "@/lib/job-setup";

/** The manager's steps after the customer accepts the quote, as a progress bar with the next step. */
export function JobSetup({ steps, compact = false, quick }: { steps: SetupStep[]; compact?: boolean; quick?: string }) {
  const next = steps.findIndex((s) => !s.done);
  const current = next === -1 ? steps.length - 1 : next;
  const step = steps[current];
  const ready = steps.slice(0, -1).every((s) => s.done);
  if (compact) {
    return (
      <Link href={step.href} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-xs" data-setup-compact={step.key}>
        <span className="flex w-40 gap-0.5" aria-hidden>
          {steps.map((s, i) => <span key={s.key} className={`h-1.5 flex-1 rounded-full ${s.done ? "bg-accent" : i === current ? "bg-accent/40" : "bg-line"}`} />)}
        </span>
        <span className="text-muted">Job setup {steps.filter((s) => s.done).length}/{steps.length}</span>
        <span className="font-medium text-accent">{ready ? "✓ Ready to start" : `Next: ${step.title} →`}</span>
      </Link>
    );
  }
  return (
    <section className="card space-y-3" id="setup" data-setup={step.key}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="card-title mb-0">Job setup: the manager&apos;s steps</div>
        <span className="text-xs text-muted">{steps.filter((s) => s.done).length} of {steps.length} done</span>
      </div>
      <ol className="grid grid-cols-4 gap-1.5 sm:grid-cols-7" aria-label="Job setup">
        {steps.map((s, i) => (
          <li key={s.key} aria-current={i === current ? "step" : undefined} data-step={s.key} data-step-done={s.done}>
            <Link href={s.href} className="block">
              <span className={`block h-1.5 rounded-full ${s.done ? "bg-accent" : i === current ? "bg-accent/40" : "bg-line"}`} />
              <span className={`mt-1 block text-xs ${i === current ? "font-semibold" : s.done ? "" : "text-muted"}`}>{s.done ? "✓ " : `${i + 1}. `}{s.title}</span>
            </Link>
          </li>
        ))}
      </ol>
      <div className={`flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm ${ready ? "border-good/50 bg-good/10" : "border-accent/50 bg-accent/10"}`} data-setup-next>
        <span className={`font-semibold ${ready ? "text-good" : "text-accent"}`}>{ready ? "✓ Ready to start" : `Next: ${step.title}`}</span>
        <span className="min-w-0 flex-1 text-muted">{step.hint}</span>
        {!ready && <a href={step.href} className="btn-ghost text-xs">Go →</a>}
        {quick && (step.key === "approve" || (step.key === "confirm" && !step.hint.startsWith("The schedule was sent"))) && <a href={quick} className="btn text-xs" data-setup-quick>✅ Approve and send in one go</a>}
      </div>
    </section>
  );
}
