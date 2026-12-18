import { redirect } from "next/navigation";
import { asc, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, Role } from "@/db/schema";
import { createUser, resetUserPassword, setUserActive, updateUser } from "@/app/auth-actions";
import { ActionForm } from "@/components/ActionForm";
import { fmtDate } from "@/lib/format";
import { ViewAsPerson, ViewAsPicker } from "@/components/ViewAs";
import { ROLE_INFO, ROLE_NAME, ROLE_ORDER, can, homeFor, requireSession } from "@/lib/session";
import { emailsOnCrew } from "@/lib/crew-link";

const ROLES: Role[] = ROLE_ORDER;
const GROUP: Record<Role, string> = { owner: "Owners", manager: "Managers", staff: "Staff", crew: "Crew", provider: "Third parties" };

export default async function TeamPage() {
  const session = await requireSession();
  if (!can(session.user, "manage_team")) redirect(homeFor(session));
  const [people, access, crewEmails] = await Promise.all([
    db.select().from(schema.users).orderBy(sql`${schema.users.active} desc`, asc(schema.users.role), asc(schema.users.name)),
    db.select().from(schema.userBusinesses),
    emailsOnCrew(),
  ]);
  const onCrew = (email: string) => crewEmails.has(email.toLowerCase());
  const owner = session.user.role === "owner";
  const biz = session.businesses;
  const bizName = Object.fromEntries(biz.map((b) => [b.id, b]));
  // Everyone the owner can see Nucleus as: people with a login (not owners), then crew cards with an
  // email but no login yet (seen as crew).
  const logins = new Set(people.map((p) => p.email.toLowerCase()));
  const cards = owner
    ? await db.select({ id: schema.staffMembers.id, name: schema.staffMembers.name, email: schema.staffMembers.email, businessId: schema.staffMembers.businessId }).from(schema.staffMembers).where(sql`${schema.staffMembers.active} and ${schema.staffMembers.email} is not null`).orderBy(asc(schema.staffMembers.name))
    : [];
  const previewable = [
    ...people.filter((p) => p.active && p.role !== "owner" && access.some((a) => a.userId === p.id)).map((p) => ({ value: `user:${p.id}`, label: `${p.name} (${ROLE_NAME[p.role]})` })),
    ...cards.filter((c) => c.email && !logins.has(c.email.toLowerCase()) && biz.some((b) => b.id === c.businessId)).map((c) => ({ value: `staff:${c.id}`, label: `${c.name} (Crew card, no login yet · ${biz.find((b) => b.id === c.businessId)?.name ?? ""})` })),
  ];
  const accessOf = (userId: string) => access.filter((a) => a.userId === userId).map((a) => a.businessId);

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Team</h1>
        <p className="text-sm text-muted">Give each person their own login. Removing someone never affects anyone else.</p>
      </div>

      <section className="card">
        <div className="card-title">Roles</div>
        <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {ROLES.map((r) => (
            <div key={r}>
              <dt className="font-medium">{ROLE_NAME[r]}</dt>
              <dd className="text-muted">{ROLE_INFO[r]}</dd>
            </div>
          ))}
        </dl>
      </section>

      {owner && (
        <section className="card space-y-2">
          <h2 className="text-sm font-semibold">See Nucleus as someone else</h2>
          <p className="text-sm text-muted">Preview the menus, pages and permissions each role gets, across all your businesses. It&apos;s read-only, so nothing is saved or sent while you look around.</p>
          <ViewAsPicker />
          <div className="border-t border-line pt-3">
            <ViewAsPerson people={previewable} />
            <p className="mt-1 text-xs text-muted">See exactly what one person sees: their businesses, the jobs they&apos;re booked on and their tasks for the day.</p>
          </div>
        </section>
      )}

      <section className="card">
        <h2 className="text-sm font-semibold">Add a person</h2>
        <ActionForm action={createUser} submit="Add person" className="mt-4 grid gap-3 sm:grid-cols-2" resetOnSuccess>
          <label className="field">Name<input className="input" name="name" required /></label>
          <label className="field">Email (their login)<input className="input" type="email" name="email" required /></label>
          <RoleSelect defaultValue="staff" />
          <CrewCheck defaultChecked={false} />
          <label className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" name="canSendQuotes" defaultChecked={false} className="mt-1" /> <span>Can send quotes and change orders to customers<span className="block text-xs text-muted">Owners and managers: quotes and change orders. Staff: change orders only. Not for crew or third parties: their change orders are requests the office prices and sends.</span></span></label>
          <label className="field">Temporary password<input className="input" name="password" minLength={8} required autoComplete="new-password" placeholder="At least 8 characters" /></label>
          <BusinessChecks businesses={biz} checked={biz.length === 1 ? [biz[0].id] : []} />
        </ActionForm>
      </section>

      <section className="space-y-6">
        {ROLE_ORDER.map((r) => {
          const group = people.filter((p) => p.role === r);
          if (!group.length) return null;
          return (
            <div key={r} className="space-y-3" data-team-group={r}>
              <h2 className="flex items-baseline gap-2 font-semibold">{GROUP[r]} <span className="text-sm font-normal text-muted">{group.filter((p) => p.active).length} active</span></h2>
        {group.map((p) => {
          const mine = accessOf(p.id);
          const isMe = p.id === session.user.id;
          return (
            <details key={p.id} className={`card ${p.active ? "" : "opacity-60"}`}>
              <summary className="flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-1">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{p.name}</span>
                  {isMe && <span className="ml-1 text-xs text-muted">(you)</span>}
                  <span className="ml-2 text-xs text-muted">{p.email}</span>
                </span>
                <span className="pill bg-accent/15 text-accent">{ROLE_NAME[p.role]}</span>
                {p.role !== "crew" && p.role !== "provider" && onCrew(p.email) && <span className="pill bg-amber-500/15 text-amber-700 dark:text-amber-300" title="Also on the crew: can be put on site visits and jobs">+ Crew</span>}
                {p.canSendQuotes && <span className="pill bg-green-500/15 text-green-700 dark:text-green-300" title="Can send quotes and change orders to customers">{p.role === "staff" ? "Sends change orders" : "Sends quotes"}</span>}
                <span className="flex gap-1">
                  {p.role === "owner" ? (
                    <span className="text-xs text-muted">All businesses</span>
                  ) : (
                    mine.map((id) => bizName[id] && (
                      <span key={id} className="flex items-center gap-1 text-xs text-muted">
                        <span className="h-2 w-2 rounded-full" style={{ background: bizName[id].color }} />
                        {bizName[id].name}
                      </span>
                    ))
                  )}
                </span>
                <span className="text-xs text-muted">{p.active ? (p.lastLoginAt ? `Last sign-in ${fmtDate(p.lastLoginAt)}` : "Never signed in") : "Deactivated"}</span>
              </summary>

              <div className="mt-4 space-y-5 border-t border-line pt-4">
                <ActionForm action={updateUser.bind(null, p.id)} submit="Save changes" className="grid gap-3 sm:grid-cols-2">
                  <label className="field">Name<input className="input" name="name" defaultValue={p.name} required /></label>
                  <RoleSelect defaultValue={p.role} />
                  <CrewCheck defaultChecked={onCrew(p.email)} />
                  <BusinessChecks businesses={biz} checked={mine} />
                  <label className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" name="canSendQuotes" defaultChecked={p.canSendQuotes} className="mt-1" /> <span>Can send quotes and change orders to customers<span className="block text-xs text-muted">Owners and managers: quotes and change orders. Staff: change orders only. Not for crew or third parties: their change orders are requests the office prices and sends.</span></span></label>
                </ActionForm>

                <ActionForm action={resetUserPassword.bind(null, p.id)} submit="Set new password" className="grid gap-3 sm:grid-cols-2">
                  <label className="field">New password for {p.name}<input className="input" name="password" minLength={8} required autoComplete="new-password" /></label>
                  <p className="self-end text-xs text-muted">Signs them out of every device. Share the new password with them.</p>
                </ActionForm>


                {!isMe && (
                  <form action={setUserActive.bind(null, p.id, !p.active)}>
                    <button className="btn-ghost">{p.active ? "Deactivate (remove access)" : "Reactivate"}</button>
                    <span className="ml-3 text-xs text-muted">
                      {p.active ? "They're signed out immediately. Their records stay." : "They can sign in again with their existing password."}
                    </span>
                  </form>
                )}
              </div>
            </details>
          );
        })}
            </div>
          );
        })}
      </section>
    </div>
  );
}

/** Any role can also work in the field: crew cards (Schedule → Crew) with their login email. */
function CrewCheck({ defaultChecked }: { defaultChecked: boolean }) {
  return (
    <label className="flex items-start gap-2 self-end pb-2 text-sm">
      <input type="checkbox" name="onCrew" defaultChecked={defaultChecked} className="mt-1" />
      <span>
        Also on the crew
        <span className="block text-xs text-muted">Can be put on site visits and jobs, and sees them under My jobs in the field app. Crew and third-party logins are always on the crew.</span>
      </span>
    </label>
  );
}

function RoleSelect({ defaultValue }: { defaultValue: Role }) {
  return (
    <label className="field">
      Role
      <select className="input" name="role" defaultValue={defaultValue}>
        {ROLES.map((r) => <option key={r} value={r}>{ROLE_NAME[r]}</option>)}
      </select>
    </label>
  );
}

function BusinessChecks({ businesses, checked }: { businesses: Business[]; checked: string[] }) {
  return (
    <fieldset className="field sm:col-span-2">
      <legend className="mb-1">Business access <span className="font-normal">(owners automatically see all)</span></legend>
      <div className="flex flex-wrap gap-3">
        {businesses.map((b) => (
          <label key={b.id} className="flex items-center gap-2 text-sm font-normal text-ink">
            <input type="checkbox" name="businessIds" value={b.id} defaultChecked={checked.includes(b.id)} />
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: b.color }} />
            {b.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
