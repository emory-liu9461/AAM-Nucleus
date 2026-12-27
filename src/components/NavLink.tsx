"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** `match`: highlight for this path and everything under it (defaults to href). */
export function NavLink({ href, exact, match, children, className = "" }: { href: string; exact?: boolean; match?: string; children: React.ReactNode; className?: string }) {
  const path = usePathname();
  const m = match ?? href;
  const active = exact ? path === href : path === m || path.startsWith(m + "/");
  return (
    <Link
      href={href}
      className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm ${active ? "bg-bg font-semibold text-ink" : "text-muted hover:text-ink"} ${className}`}
    >
      {children}
    </Link>
  );
}
