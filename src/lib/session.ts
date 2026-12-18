import { cache } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, Role, User } from "@/db/schema";
import { SESSION_COOKIE, verifySession } from "./auth";

const { users, businesses, userBusinesses, staffMembers } = schema;

/*
 * What each role can do. Owners: everything. Managers: full access to their
 * assigned businesses except team + business settings. Staff: leads, contacts,
 * jobs (no costs/margins) and schedule for their assigned businesses.
 */
export type Permission =
  | "view_financials" // dashboards, revenue, margins, job costs
  | "manage_invoices" // invoices + payments
  | "manage_business" // business settings, add/archive businesses
  | "manage_team" // users + access
  | "manage_staff" // crew directory (contact details, calendar links)
  | "manage_social"; // social media posts: draft, approve, publish

const ROLE_PERMS: Record<Role, Permission[]> = {
  owner: ["view_financials", "manage_invoices", "manage_business", "manage_team", "manage_staff", "manage_social"],
  manager: ["view_financials", "manage_invoices", "manage_staff", "manage_social"],
  staff: [],
  crew: [],
  provider: [],
};

export const can = (user: Pick<User, "role">, perm: Permission) => ROLE_PERMS[user.role].includes(perm);

export const ROLE_INFO: Record<Role, string> = {
  owner: "Everything, across all businesses, including team and settings",
  manager: "Full access to assigned businesses, including revenue and invoices; no team or business settings",
  staff: "Leads, contacts, jobs and schedule for assigned businesses; no revenue, costs or invoices",
  crew: "Field app only: the jobs they're scheduled on (progress, photos, texting the customer) and team chat",
  provider: "Outside companies (work providers): the field app for the jobs they're put on, like crew; you pay them per job",
};

/** What each role is called on screen. */
export const ROLE_NAME: Record<Role, string> = { owner: "Owner", manager: "Manager", staff: "Staff", crew: "Crew", provider: "Third party" };
/** The order roles are listed in (Team page sections). */
export const ROLE_ORDER: Role[] = ["owner", "manager", "staff", "crew", "provider"];

/** Field crew only see the field app (/field), team chat (/chat) and their account. */
/** Field-app-only logins: crew, and third parties (outside work providers), who work the same way. */
export const isCrew = (user: Pick<User, "role">) => user.role === "crew" || user.role === "provider";
export const CREW_PATHS = ["/field", "/chat", "/account"];

/**
 * "View as": an owner can see the app as a manager, staff member or crew member would, across all
 * their businesses. The cookie only names the role; it's honoured only for a signed-in owner, and
 * the middleware refuses every change (anything but GET/HEAD) while it's set.
 */
export const VIEW_AS_COOKIE = "nucleus_view_as";
export const PREVIEW_ROLES = ["manager", "staff", "crew", "provider"] as const;
export type PreviewRole = (typeof PREVIEW_ROLES)[number];
export const isPreviewRole = (r: unknown): r is PreviewRole => PREVIEW_ROLES.includes(r as PreviewRole);

/**
 * `viewer` is set while an owner previews a role: it's the owner, and `user` is the owner with that
 * role (so it sees that role's menus and permissions over all the owner's businesses).
 */
export type Session = { user: User; businesses: Business[]; viewer?: User; previewPerson?: string };

/**
 * "View as" one person: the cookie holds `user:<id>` (someone with a login) or `staff:<id>` (a crew
 * card with no login yet, seen as crew). Returns who to show, or null if it doesn't check out.
 */
export const PERSON_PREVIEW = /^(user|staff):([0-9a-f-]{36})$/;
async function previewOf(cookie: string): Promise<{ user: User; businesses: Business[] } | null> {
  const m = cookie.match(PERSON_PREVIEW);
  if (!m) return null;
  if (m[1] === "user") {
    const [u] = await db.select().from(users).where(eq(users.id, m[2]));
    if (!u || !u.active || u.role === "owner") return null;
    const bs = await businessesFor(u);
    return bs.length ? { user: u, businesses: bs } : null;
  }
  const [row] = await db
    .select({ st: staffMembers, b: businesses })
    .from(staffMembers)
    .innerJoin(businesses, eq(businesses.id, staffMembers.businessId))
    .where(and(eq(staffMembers.id, m[2]), eq(staffMembers.active, true), eq(businesses.archived, false)));
  if (!row?.st.email) return null;
  // A crew card without a login: shown as crew, matched to their bookings by email (as they would be).
  const now = new Date();
  const u = { id: row.st.id, name: row.st.name, email: row.st.email, passwordHash: "", role: "crew", active: true, sessionVersion: 0, createdAt: now, canSendQuotes: false } as unknown as User;
  return { user: u, businesses: [row.b] };
}

/** The signed-in person themselves, ignoring any "View as" preview. */
export const getRealUser = cache(async (): Promise<User | null> => {
  const claims = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!claims) return null;
  const [user] = await db.select().from(users).where(eq(users.id, claims.userId));
  if (!user || !user.active || user.sessionVersion !== claims.version) return null;
  return user;
});

/** Current signed-in user + the businesses they can see, or null. Cached per request. */
export const getSession = cache(async (): Promise<Session | null> => {
  const real = await getRealUser();
  if (!real) return null;
  const all = await businessesFor(real);
  const as = real.role === "owner" ? (await cookies()).get(VIEW_AS_COOKIE)?.value : undefined;
  if (as && PERSON_PREVIEW.test(as)) {
    const p = await previewOf(as);
    if (p) return { ...p, viewer: real, previewPerson: p.user.name };
  }
  if (isPreviewRole(as)) {
    const name = ROLE_NAME[as];
    return { user: { ...real, role: as, name: `${name} preview`, canSendQuotes: as === "manager" }, businesses: all, viewer: real };
  }
  return { user: real, businesses: all };
});

async function businessesFor(user: User): Promise<Business[]> {
  return user.role === "owner"
      ? await db.select().from(businesses).where(eq(businesses.archived, false)).orderBy(asc(businesses.createdAt))
      : (
          await db
            .select({ b: businesses })
            .from(userBusinesses)
            .innerJoin(businesses, eq(businesses.id, userBusinesses.businessId))
            .where(and(eq(userBusinesses.userId, user.id), eq(businesses.archived, false)))
            .orderBy(asc(businesses.createdAt))
        ).map((r) => r.b);
}

export async function requireSession(): Promise<Session> {
  const s = await getSession();
  if (!s) redirect("/login");
  return s;
}

/** Signed in and not field crew (back-office pages and actions). */
export async function requireOffice(): Promise<Session> {
  const s = await requireSession();
  if (isCrew(s.user)) notFound();
  return s;
}

export async function requirePermission(perm: Permission): Promise<Session> {
  const s = await requireOffice();
  if (!can(s.user, perm)) throw new Error("You don't have permission to do that");
  return s;
}

/**
 * Resolve a business by slug and check the current user may access it.
 * Owners can also open archived businesses (to restore them).
 */
export async function requireBusiness(slug: string, perm?: Permission, opts?: { field?: boolean }) {
  const s = await requireSession();
  // Field crew reach a business only through the field app, which also checks they're on the job.
  if (isCrew(s.user) && !opts?.field) notFound();
  let business = s.businesses.find((b) => b.slug === slug);
  if (!business && s.user.role === "owner") {
    [business] = await db.select().from(businesses).where(eq(businesses.slug, slug));
  }
  if (!business) notFound();
  if (perm && !can(s.user, perm)) throw new Error("You don't have permission to do that");
  return { ...s, business };
}

/** Where to send a user who lands somewhere they can't see. */
export function homeFor(s: Session) {
  if (isCrew(s.user)) return "/field";
  if (can(s.user, "view_financials")) return "/";
  return s.businesses[0] ? `/b/${s.businesses[0].slug}/leads` : "/account";
}

/** For pages: like requireBusiness, but sends users without the permission to Leads instead of erroring. */
export async function requireBusinessPage(slug: string, perm?: Permission) {
  const ctx = await requireBusiness(slug);
  if (perm && !can(ctx.user, perm)) redirect(`/b/${ctx.business.slug}/leads`);
  return ctx;
}
