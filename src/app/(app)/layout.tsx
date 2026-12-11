import { Sidebar } from "@/components/Sidebar";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { CREW_PATHS, isCrew, requireSession } from "@/lib/session";
import { teamUnread } from "@/lib/team-chat";
import { pendingMigrations } from "@/lib/db-health";
import { unreadCount } from "@/lib/messages";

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
  const { user, businesses } = await requireSession();
  if (isCrew(user)) {
    const path = (await headers()).get("x-nucleus-path") ?? "/";
    if (!CREW_PATHS.some((p) => path === p || path.startsWith(p + "/"))) redirect("/field");
  }
  const [unread, chatUnread] = await Promise.all([
    isCrew(user) ? 0 : unreadCount(user.id, businesses).catch(() => 0),
    teamUnread(user, businesses).catch(() => 0),
  ]);
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <Sidebar businesses={businesses} user={user} unread={unread} chatUnread={chatUnread} />
      <main className="min-w-0 flex-1 p-4 md:p-6">{children}</main>
    </div>
  );
}
