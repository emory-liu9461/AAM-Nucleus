import { Sidebar } from "@/components/Sidebar";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { CREW_PATHS, isCrew, requireSession } from "@/lib/session";
import { teamUnread } from "@/lib/team-chat";
import { customerWaiting } from "@/lib/field-alerts";
import { pendingMigrations } from "@/lib/db-health";
import { unreadCount } from "@/lib/messages";
import { ViewAsBanner } from "@/components/ViewAs";
import { upcomingErase } from "@/lib/photo-archive";
import { businessTz } from "@/lib/calendar";
import Link from "next/link";
import { CommandPalette } from "@/components/CommandPalette";
import { searchEverything } from "@/app/search-actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // A database that's missing updates would otherwise fail with a blank "Application error".
  const help = await pendingMigrations();
  if (help) {
    return (
      <main className="flex min-h-screen items-center justify-center p-4">
        <div className="card w-full max-w-lg space-y-3 p-6">
          <h1 className="text-xl font-semibold">Nucleus needs a quick fix</h1>
          <p className="text-sm">{help}</p>
          <p className="text-xs text-muted">This message only appears while the database isn&apos;t ready.</p>
        </div>
      </main>
    );
  }
  const { user, businesses, viewer, previewPerson } = await requireSession();
  if (isCrew(user)) {
    const path = (await headers()).get("x-nucleus-path") ?? "/";
    if (!CREW_PATHS.some((p) => path === p || path.startsWith(p + "/"))) redirect("/field");
  }
  const [unread, chatUnread, fieldWaiting] = await Promise.all([
    isCrew(user) ? 0 : unreadCount(user.id, businesses).catch(() => 0),
    teamUnread(user, businesses).catch(() => 0),
    customerWaiting(user, businesses).then((x) => x.size).catch(() => 0),
  ]);
  // Owners: a reminder in the 30 days before old photos are erased.
  const erase = user.role === "owner" && !viewer ? await upcomingErase(businesses[0] ? businessTz(businesses[0]) : "America/Toronto").catch(() => null) : null;
  return (
    <>
      {viewer && <ViewAsBanner role={user.role} person={previewPerson} />}
      {erase && (
        <div className="border-b border-amber-400/60 bg-amber-50 px-4 py-2 text-sm text-amber-950 dark:bg-amber-900/40 dark:text-amber-50" data-erase-banner>
          🗑️ Yearly photo clean-up on <b>{erase.label}</b> ({erase.daysLeft === 0 ? "today" : `in ${erase.daysLeft} day${erase.daysLeft === 1 ? "" : "s"}`}): exported job photos taken before {erase.cutoff} will be erased.{" "}
          <Link href="/photos#export" className="font-semibold underline">Export your photos first →</Link>
        </div>
      )}
      <div className="flex min-h-screen flex-col md:flex-row">
        <Sidebar businesses={businesses} user={user} unread={unread} chatUnread={chatUnread} fieldWaiting={fieldWaiting} previewing={Boolean(viewer)} />
        <main className="min-w-0 flex-1 p-4 md:p-6">{children}</main>
      </div>
      {!isCrew(user) && <CommandPalette businesses={businesses.map((b) => ({ slug: b.slug, name: b.name }))} search={searchEverything} />}
    </>
  );
}
