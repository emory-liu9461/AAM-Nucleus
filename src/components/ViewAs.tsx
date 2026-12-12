import type { Role } from "@/db/schema";
import { PREVIEW_ROLES, ROLE_INFO } from "@/lib/session";

const ROLE_LABEL: Record<Role, string> = { owner: "Owner", manager: "Manager", staff: "Staff", crew: "Crew" };

/** One button per role. Posts to /view-as. */
export function ViewAsPicker({ current, compact }: { current?: Role; compact?: boolean }) {
  return (
    <div className={compact ? "flex flex-wrap items-center gap-1" : "grid gap-2 sm:grid-cols-3"}>
      {PREVIEW_ROLES.map((r) => (
        <form key={r} action="/view-as" method="post" className={compact ? "" : "flex"}>
          <input type="hidden" name="role" value={r} />
          {compact ? (
            <button className={`h-8 rounded-md px-2.5 text-sm ${r === current ? "bg-amber-950/10 font-semibold dark:bg-white/15" : "hover:bg-amber-950/5 dark:hover:bg-white/10"}`} aria-pressed={r === current}>
              {ROLE_LABEL[r]}
            </button>
          ) : (
            <button className="w-full rounded-lg border border-line p-3 text-left hover:border-accent hover:bg-bg">
              <span className="block font-medium">View as {ROLE_LABEL[r]}</span>
              <span className="block text-xs text-muted">{ROLE_INFO[r]}</span>
            </button>
          )}
        </form>
      ))}
    </div>
  );
}

/** Shown across the top of every page while an owner is previewing a role. */
export function ViewAsBanner({ role, person }: { role: Role; person?: string }) {
  return (
    <div className="sticky top-0 z-40 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-amber-400/60 bg-amber-100 px-4 py-2 text-sm text-amber-950 dark:bg-amber-900/60 dark:text-amber-50">
      <span>
        <span aria-hidden>👁 </span>Viewing as {person ? <><b data-preview-person>{person}</b> ({ROLE_LABEL[role]}), exactly what they see</> : <><b>{ROLE_LABEL[role]}</b>{role === "crew" ? " (showing every crew's jobs)" : ""}</>}. Read-only: nothing you click will be saved or sent.
      </span>
      <span className="flex flex-wrap items-center gap-2 md:ml-auto">
        <ViewAsPicker current={person ? undefined : role} compact />
        <form action="/view-as" method="post">
          <input type="hidden" name="role" value="exit" />
          <button className="btn h-8 py-0 text-sm">Exit preview</button>
        </form>
      </span>
    </div>
  );
}

/** Pick one person to see Nucleus exactly as they do: their businesses, jobs, tasks and permissions. */
export function ViewAsPerson({ people }: { people: { value: string; label: string }[] }) {
  if (!people.length) return null;
  return (
    <form action="/view-as" method="post" className="flex flex-wrap items-end gap-2" data-view-as-person>
      <label className="field min-w-0 flex-1">View as a person
        <select className="input" name="person" required defaultValue="">
          <option value="" disabled>Pick someone…</option>
          {people.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
      </label>
      <button className="btn">👁 View as them</button>
    </form>
  );
}
