"use client";

import type { GridSlot } from "@/lib/availability";

/** Chips per day; tick the walkthrough times someone can get to. "All"/"None" per day. */
export function WalkTimesPicker({ days }: { days: { label: string; slots: GridSlot[] }[] }) {
  const setDay = (e: React.MouseEvent<HTMLButtonElement>, on: boolean) => {
    e.preventDefault();
    e.currentTarget.closest("[data-walk-day]")?.querySelectorAll<HTMLInputElement>("input[name=t]:not(:disabled)").forEach((i) => (i.checked = on));
  };
  return (
    <div className="space-y-2">
      {days.map((d) => (
        <div key={d.label} className="flex flex-wrap items-center gap-1.5" data-walk-day>
          <span className="w-24 shrink-0 text-sm font-medium">{d.label}</span>
          {d.slots.map((s) => (
            <label
              key={s.start}
              title={s.state === "busy" ? "Something is already on the schedule then" : s.state === "soon" ? "Too soon for a customer to book (notice / after-hours rule)" : undefined}
              className={`cursor-pointer select-none rounded-md border px-2 py-0.5 text-xs has-[:checked]:border-accent has-[:checked]:bg-accent has-[:checked]:text-white ${
                s.state === "busy" ? "cursor-not-allowed border-line text-muted line-through opacity-60" : s.state === "soon" ? "border-dashed border-line text-muted" : "border-line hover:border-accent"
              }`}
            >
              <input type="checkbox" name="t" value={s.start} defaultChecked={s.picked} disabled={s.state === "busy"} className="sr-only" />
              {s.time}
            </label>
          ))}
          <button className="text-xs text-accent hover:underline" onClick={(e) => setDay(e, true)}>All</button>
          <button className="text-xs text-muted hover:underline" onClick={(e) => setDay(e, false)}>None</button>
        </div>
      ))}
    </div>
  );
}
