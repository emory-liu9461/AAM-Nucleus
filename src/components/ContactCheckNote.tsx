import type { ContactCheck } from "@/db/schema";
import { checkBadge } from "@/lib/contact-check";

const TONE = {
  good: "border-good/40 bg-good/5",
  warn: "border-amber-400/50 bg-amber-500/5",
  bad: "border-red-500/50 bg-red-500/5",
};
const ICON = { good: "✓", warn: "!", bad: "✕" };

/** Anti-prank status of a web request: did the person at that number/email confirm it was them? */
export function ContactCheckNote({ check, confirm, resend, compact }: { check: ContactCheck | null | undefined; confirm?: () => Promise<void>; resend?: () => Promise<void>; compact?: boolean }) {
  const badge = checkBadge(check);
  if (!badge) return null;
  if (compact && badge.tone === "good") return <div className="text-xs text-good" data-contact-check="confirmed">✓ {badge.label}</div>;
  return (
    <section className={`card flex flex-wrap items-start gap-3 ${TONE[badge.tone]} ${compact ? "p-3" : ""}`} data-contact-check={check?.status}>
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{ICON[badge.tone]} {badge.label}</div>
        <p className="text-sm text-muted">{badge.detail}</p>
      </div>
      {badge.tone !== "good" && (
        <div className="flex flex-wrap gap-2">
          {confirm && <form action={confirm}><button className="btn-ghost text-xs" data-confirm-contact>I spoke with them: it&apos;s them</button></form>}
          {resend && check?.status !== "denied" && <form action={resend}><button className="btn-ghost text-xs">Ask again</button></form>}
        </div>
      )}
    </section>
  );
}
