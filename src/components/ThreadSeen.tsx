"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * The page marks the thread read while the sidebar is drawn alongside it, so the sidebar's Team chat
 * badge can still count it: refresh once so the badge catches up.
 */
export function ThreadSeen({ stale }: { stale: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (stale) router.refresh();
  }, [stale, router]);
  return null;
}
