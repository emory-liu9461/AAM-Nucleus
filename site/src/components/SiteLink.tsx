"use client";
import NextLink from "next/link";
import { createContext, useContext, type ComponentProps } from "react";

/*
 * On a preview address each business lives under its own path (/arcuscleaning/quote).
 * Links and redirects inside the site use this so they keep that prefix.
 */
const BaseContext = createContext("");

export function SiteBase({ base, children }: { base: string; children: React.ReactNode }) {
  return <BaseContext.Provider value={base}>{children}</BaseContext.Provider>;
}

export function useSitePath() {
  const base = useContext(BaseContext);
  return (href: string) => (base && href.startsWith("/") ? (href === "/" ? base : `${base}${href}`) : href);
}

/** next/link with the site's path prefix added to internal hrefs. */
export default function Link({ href, ...rest }: ComponentProps<typeof NextLink>) {
  const withBase = useSitePath();
  return <NextLink href={typeof href === "string" ? withBase(href) : href} {...rest} />;
}
