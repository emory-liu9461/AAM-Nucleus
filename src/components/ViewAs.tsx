import { and, asc, eq, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Role, User } from "@/db/schema";

const ROLE_LABEL: Record<Role, string> = { owner: "Owner", manager: "Manager", staff: "Staff", crew: "Crew" };
const ORDER: Role[] = ["manager", "staff", "crew"];

/** Active managers, staff and crew an owner can preview, grouped by role. */
export async function previewable() {
  const rows = await db
    .select({ id: schema.users.id, name: schema.users.name, role: schema.users.role })
    .from(schema.users)
    .where(and(ne(schema.users.role, "owner"), eq(schema.users.active, true)))
    .orderBy(asc(schema.users.name));
  return ORDER.map((role) => ({ role, people: rows.filter((r) => r.role === role) })).filter((g) => g.people.length);
}

type Groups = Awaited<ReturnType<typeof previewable>>;

/** A select of team members + "View as" button. Posts to /view-as. */
export function ViewAsPicker({ groups, current, compact }: { groups: Groups; current?: string; compact?: boolean }) {
  if (!groups.length) return <p className="text-sm text-muted">Add a manager, staff or crew member on this page to preview what they see.</p>;
  return (
    <form action="/view-as" method="post" className="flex flex-wrap items-center gap-2">
      <select name="user" className={compact ? "input h-8 w-auto py-0 text-sm" : "input w-auto"} defaultValue={current ?? groups[0].people[0].id} aria-label="Team member to view as">
        {groups.map((g) => (
          <optgroup key={g.role} label={ROLE_LABEL[g.role]}>
            {g.people.map((p) => (
              <option key={p.id} value={p.id}>{p.name} ({ROLE_LABEL[g.role]})</option>
            ))}
          </optgroup>
        ))}
      </select>
      <button className={compact ? "btn-ghost h-8 py-0 text-sm" : "btn"}>{compact ? "Switch" : "View as"}</button>
    </form>
  );
}

/** Shown across the top of every page while an owner is previewing someone. */
export async function ViewAsBanner({ user }: { user: User }) {
  const groups = await previewable();
  return (
    <div className="sticky top-0 z-40 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-amber-400/60 bg-amber-100 px-4 py-2 text-sm text-amber-950 dark:bg-amber-900/60 dark:text-amber-50">
      <span>
        <span aria-hidden>👁 </span>Viewing as <b>{user.name}</b> ({ROLE_LABEL[user.role]}). Read-only: nothing you click will be saved or sent.
      </span>
      <span className="flex flex-wrap items-center gap-2 md:ml-auto">
        <ViewAsPicker groups={groups} current={user.id} compact />
        <form action="/view-as" method="post">
          <input type="hidden" name="user" value="exit" />
          <button className="btn h-8 py-0 text-sm">Exit preview</button>
        </form>
      </span>
    </div>
  );
}
