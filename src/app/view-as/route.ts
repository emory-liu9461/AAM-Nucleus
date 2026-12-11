import { and, eq, ne } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db, schema } from "@/db";
import { VIEW_AS_COOKIE, getRealUser } from "@/lib/session";

/**
 * Owner-only "View as": POST user=<id> starts (or switches) a read-only preview of that team
 * member's view; POST user=exit (or nothing) ends it. A form POST, so a link can't start one.
 */
export async function POST(req: NextRequest) {
  const owner = await getRealUser();
  const to = (path: string) => NextResponse.redirect(new URL(path, req.url), 303);
  if (!owner) return to("/login");
  if (owner.role !== "owner") return new NextResponse("Only owners can view as someone else", { status: 403 });
  const id = String((await req.formData()).get("user") ?? "");
  const back = to("/team");
  if (!id || id === "exit") {
    back.cookies.delete(VIEW_AS_COOKIE);
    return back;
  }
  const [target] = /^[0-9a-f-]{36}$/i.test(id)
    ? await db.select().from(schema.users).where(and(eq(schema.users.id, id), ne(schema.users.role, "owner"), eq(schema.users.active, true)))
    : [];
  if (!target) return back;
  const res = to(target.role === "crew" ? "/field" : "/");
  res.cookies.set(VIEW_AS_COOKIE, target.id, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 8 });
  return res;
}
