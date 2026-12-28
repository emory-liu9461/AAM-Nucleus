import Link from "next/link";
import { SearchButton } from "./SearchButton";
import type { Business, User } from "@/db/schema";
import { logout } from "@/app/auth-actions";
import { can, isCrew } from "@/lib/session";
import { label } from "@/lib/format";
import { NavLink } from "./NavLink";
import { Logo } from "./Logo";

export function Sidebar({ businesses, user, unread = 0, chatUnread = 0, fieldWaiting = 0, previewing = false }: { businesses: Business[]; user: User; unread?: number; chatUnread?: number; fieldWaiting?: number; previewing?: boolean }) {
  // While an owner is previewing someone ("View as"), signing out is replaced by leaving the preview.
  const exitPreview = (
    <form action="/view-as" method="post">
      <input type="hidden" name="role" value="exit" />
      <button className="px-2.5 py-1.5 text-sm text-muted hover:text-ink">Exit preview</button>
    </form>
  );
  const financials = can(user, "view_financials");
  const linkFor = (b: Business) => (financials ? `/b/${b.slug}` : `/b/${b.slug}/leads`);
  const crew = isCrew(user);
  const badge = (n: number, title: string) =>
    n > 0 && <span className="ml-auto rounded-full bg-accent px-1.5 text-[11px] font-semibold leading-5 text-white" title={title}>{n > 99 ? "99+" : n}</span>;
  const team = (
    <>
      <NavLink href="/field">
        <span className="w-2.5 text-center text-xs">⚒</span> Field app
        {badge(fieldWaiting, `${fieldWaiting} of your jobs with a customer reply waiting`)}
      </NavLink>
      <NavLink href="/chat">
        <span className="w-2.5 text-center text-xs">💬</span> Team chat
        {badge(chatUnread, `${chatUnread} with new messages`)}
      </NavLink>
      {!crew && (
        <NavLink href="/photos">
          <span className="w-2.5 text-center text-xs">📷</span> Photos
        </NavLink>
      )}
    </>
  );
  if (crew)
    return (
      <aside className="flex w-full shrink-0 flex-col gap-4 border-b border-line bg-panel p-3 md:sticky md:top-0 md:h-screen md:w-60 md:border-r md:border-b-0">
        <Link href="/field" className="px-2" aria-label="Nucleus home">
          <Logo className="h-9" />
        </Link>
        <nav className="flex flex-col gap-0.5">{team}</nav>
        <div className="flex flex-col gap-0.5 md:mt-auto">
          <NavLink href="/account">
            <span className="truncate">{user.name}</span>
            <span className="ml-auto text-xs text-muted">{label(user.role)}</span>
          </NavLink>
          {previewing ? exitPreview : (
            <form action={logout}>
              <button className="px-2.5 py-1.5 text-sm text-muted hover:text-ink">Sign out</button>
            </form>
          )}
        </div>
      </aside>
    );
  return (
    <aside className="flex w-full shrink-0 flex-col gap-4 border-b border-line bg-panel p-3 md:sticky md:top-0 md:h-screen md:w-60 md:border-r md:border-b-0">
      <Link href={financials ? "/" : businesses[0] ? linkFor(businesses[0]) : "/account"} className="px-2" aria-label="Nucleus home">
        <Logo className="h-9" />
      </Link>
      {!isCrew(user) && <SearchButton />}
      <nav className="flex flex-col gap-0.5">
        {financials && businesses.length > 1 && (
          <NavLink href="/" exact>
            <span className="h-2.5 w-2.5 rounded-sm bg-ink" /> All businesses
          </NavLink>
        )}
        <NavLink href="/messages">
          <span className="w-2.5 text-center text-xs">✉</span> Messages
          {unread > 0 && <span className="ml-auto rounded-full bg-accent px-1.5 text-[11px] font-semibold leading-5 text-white" title={`${unread} not replied yet`}>{unread > 99 ? "99+" : unread}</span>}
        </NavLink>
      </nav>
      <div className="flex flex-col gap-0.5">
        <div className="px-2.5 pb-1 text-xs font-medium uppercase tracking-wide text-muted">Businesses</div>
        {businesses.length === 0 && <p className="px-2.5 text-xs text-muted">No businesses assigned yet.</p>}
        {businesses.map((b) => (
          <NavLink key={b.id} href={`/b/${b.slug}`}>
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: b.color }} />
            <span className="truncate">{b.name}</span>
          </NavLink>
        ))}
        {can(user, "manage_business") && (
          <NavLink href="/businesses/new" className="mt-1">
            <span className="w-2.5 text-center">+</span> Add business
          </NavLink>
        )}
      </div>
      <div className="flex flex-col gap-0.5">
        <div className="px-2.5 pb-1 text-xs font-medium uppercase tracking-wide text-muted">Team</div>
        {team}
      </div>
      <div className="flex flex-col gap-0.5 md:mt-auto">
        {can(user, "manage_team") && <NavLink href="/team">Team</NavLink>}
        <NavLink href="/account">
          <span className="truncate">{user.name}</span>
          <span className="ml-auto text-xs text-muted">{label(user.role)}</span>
        </NavLink>
        {previewing ? exitPreview : (
          <form action={logout}>
            <button className="px-2.5 py-1.5 text-sm text-muted hover:text-ink">Sign out</button>
          </form>
        )}
      </div>
    </aside>
  );
}
