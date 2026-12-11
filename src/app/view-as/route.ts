import { NextResponse, type NextRequest } from "next/server";
import { VIEW_AS_COOKIE, getRealUser, isPreviewRole } from "@/lib/session";

/**
 * Owner-only "View as": POST role=manager|staff|crew starts (or switches) a read-only preview of
 * that role's view; POST role=exit (or nothing) ends it. A form POST, so a link can't start one.
 */
export async function POST(req: NextRequest) {
  const owner = await getRealUser();
  const to = (path: string) => NextResponse.redirect(new URL(path, req.url), 303);
  if (!owner) return to("/login");
  if (owner.role !== "owner") return new NextResponse("Only owners can view as another role", { status: 403 });
  const role = String((await req.formData()).get("role") ?? "");
  if (!isPreviewRole(role)) {
    const back = to("/team");
    back.cookies.delete(VIEW_AS_COOKIE);
    return back;
  }
  const res = to(role === "crew" ? "/field" : role === "manager" ? "/" : "/messages");
  res.cookies.set(VIEW_AS_COOKIE, role, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 8 });
  return res;
}
