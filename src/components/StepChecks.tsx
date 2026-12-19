"use client";

import { useEffect, useState } from "react";

/**
 * The steps under a checklist item (level 3): the crew ticks each one as they go. The ticks are kept
 * on this phone only; what's recorded is the item's check-off, which needs every step ticked.
 */
export function StepChecks({ itemId, steps, disabled = false }: { itemId: string; steps: string[]; disabled?: boolean }) {
  const key = `nucleus:steps:${itemId}`;
  const [ticked, setTicked] = useState<boolean[]>(() => steps.map(() => false));
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "null") as { steps: string[]; ticked: boolean[] } | null;
      // Kept only while the list is the same (the office may have changed the steps since).
      if (saved && saved.steps.join("\n") === steps.join("\n")) setTicked(steps.map((_, k) => Boolean(saved.ticked[k])));
    } catch {}
  }, [key, steps]);
  const set = (k: number, on: boolean) => {
    const next = ticked.map((v, j) => (j === k ? on : v));
    setTicked(next);
    try { localStorage.setItem(key, JSON.stringify({ steps, ticked: next })); } catch {}
  };
  const n = ticked.filter(Boolean).length;
  return (
    <div className="mt-1.5 rounded-md border border-line bg-bg/40 px-2 py-1.5" data-steps={itemId}>
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
        Steps · <span className={n === steps.length ? "text-good" : ""} data-steps-count>{n} of {steps.length}</span>
      </div>
      <ul className="space-y-1">
        {steps.map((s, k) => (
          <li key={k}>
            <label className="flex cursor-pointer items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-600" checked={ticked[k] ?? false} onChange={(e) => set(k, e.target.checked)} disabled={disabled} data-step-of={itemId} />
              <span className={ticked[k] ? "text-muted line-through" : ""}>{s}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Steps of an item left unticked on this page (0 when it has none). */
export function stepsLeft(itemId: string) {
  const boxes = [...document.querySelectorAll<HTMLInputElement>(`input[data-step-of="${itemId}"]`)];
  return { total: boxes.length, left: boxes.filter((b) => !b.checked), ticked: boxes.filter((b) => b.checked).length };
}

/** Forget the ticks once the item is checked off. */
export function clearSteps(itemId: string) {
  try { localStorage.removeItem(`nucleus:steps:${itemId}`); } catch {}
}
