"use client";

import { useState } from "react";
import { SignOffForm } from "./SignOffForm";
import { StepChecks } from "./StepChecks";

type Task = { id: string; label: string; detail: string | null; steps?: string[]; time: string | null; done: string | null };

/**
 * The checklist tasks on one Field schedule card, each with a check-off button that opens the three
 * check-off steps (picture, note, completion time) right there.
 */
export function BlockTasks({ slug, jobId, tasks, at, canCheck, waiting = false }: { slug: string; jobId: string; tasks: Task[]; at: string; canCheck: boolean; waiting?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="space-y-1.5 border-t border-line pt-2" data-block-tasks={tasks.length}>
      {waiting && <li className="text-xs font-semibold text-amber-600 dark:text-amber-400" data-awaiting-approval>🔒 Waiting for the office to approve the task list before work starts.</li>}
      {tasks.map((t) => (
        <li key={t.id} className="text-sm" data-block-task={t.done ? "done" : "open"}>
          <div className="flex items-start gap-2">
            <span className={`mt-0.5 ${t.done ? "text-good" : "text-muted"}`}>{t.done ? "✓" : "○"}</span>
            <div className="min-w-0 flex-1">
              <div className={t.done ? "text-muted line-through" : "font-medium"}>{t.time && <span className="mr-1 font-semibold">{t.time} ·</span>}{t.label}</div>
              {t.detail && <div className="text-xs text-muted">{t.detail}</div>}
              {!t.done && (t.steps ?? []).length > 0 && <StepChecks itemId={t.id} steps={t.steps!} disabled={!canCheck} />}
              {t.done && <div className="text-xs text-good">Done {t.done}</div>}
            </div>
            {canCheck && !t.done && (
              <button type="button" className={open === t.id ? "btn-ghost shrink-0 px-2 py-1 text-xs" : "btn shrink-0 px-2.5 py-1 text-xs"} onClick={() => setOpen(open === t.id ? null : t.id)} data-check-off={t.id}>
                {open === t.id ? "Cancel" : "☑️ Check off"}
              </button>
            )}
          </div>
          {open === t.id && <SignOffForm slug={slug} jobId={jobId} itemId={t.id} label={t.label} at={at} done={false} />}
        </li>
      ))}
    </ul>
  );
}
