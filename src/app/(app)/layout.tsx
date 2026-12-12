import { Sidebar } from "@/components/Sidebar";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { CREW_PATHS, isCrew, requireSession } from "@/lib/session";
import { teamUnread } from "@/lib/team-chat";
import { customerWaiting } from "@/lib/field-alerts";
import { pendingMigrations } from "@/lib/db-health";
import { unreadCount } from "@/lib/messages";
import { ViewAsBanner } from "@/components/ViewAs";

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
  return (
    <>
      {viewer && <ViewAsBanner role={user.role} person={previewPerson} />}
      <div className="flex min-h-screen flex-col md:flex-row">
        <Sidebar businesses={businesses} user={user} unread={unread} chatUnread={chatUnread} fieldWaiting={fieldWaiting} previewing={Boolean(viewer)} />
        <main className="min-w-0 flex-1 p-4 md:p-6">{children}</main>
      </div>
    </>
  );
}
