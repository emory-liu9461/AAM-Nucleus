import { NextResponse, type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { PERSON_PREVIEW, VIEW_AS_COOKIE, getRealUser, isPreviewRole } from "@/lib/session";

/**
 * Owner-only "View as": POST role=manager|staff|crew starts (or switches) a read-only preview of
 * that role's view; POST person=user:<id> or staff:<id> shows one person's own view; POST role=exit
 * (or nothing) ends it. A form POST, so a link can't start one.
 */
export async function POST(req: NextRequest) {
  const owner = await getRealUser();
  const to = (path: string) => NextResponse.redirect(new URL(path, req.url), 303);
  if (!owner) return to("/login");
  if (owner.role !== "owner") return new NextResponse("Only owners can view as another role", { status: 403 });
  const form = await req.formData();
  const role = String(form.get("role") ?? "");
  const person = String(form.get("person") ?? "");
  const m = person.match(PERSON_PREVIEW);
  if (m && role !== "exit") {
    // Who they are decides where they land: crew in the Field app, the office on their inbox.
    let crew = m[1] === "staff";
    if (m[1] === "user") {
      const [u] = await db.select({ role: schema.users.role, active: schema.users.active }).from(schema.users).where(eq(schema.users.id, m[2]));
      if (!u || !u.active || u.role === "owner") return to("/team");
      crew = u.role === "crew" || u.role === "provider";
    } else {
      const [st] = await db.select({ id: schema.staffMembers.id }).from(schema.staffMembers).where(and(eq(schema.staffMembers.id, m[2]), eq(schema.staffMembers.active, true)));
      if (!st) return to("/team");
    }
    const res = to(crew ? "/field" : "/messages");
    res.cookies.set(VIEW_AS_COOKIE, person, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 8 });
    return res;
  }
  if (!isPreviewRole(role)) {
    const back = to("/team");
    back.cookies.delete(VIEW_AS_COOKIE);
    return back;
  }
  const res = to(role === "crew" || role === "provider" ? "/field" : role === "manager" ? "/" : "/messages");
  res.cookies.set(VIEW_AS_COOKIE, role, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 8 });
  return res;
}
