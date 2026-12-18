"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/*
 * Light page motion, with no animation library:
 *   - the sticky header tightens once you scroll (html[data-scrolled]),
 *   - sections below the fold fade up as they come into view, their cards one after another.
 * Visitors who ask their device for less motion get none, and the page reads fine with
 * JavaScript off: nothing is hidden until this script has run.
 */
export function Motion() {
  const path = usePathname();

  useEffect(() => {
    const root = document.documentElement;
    // Two thresholds, so the header doesn't flicker when its own change in height moves the page.
    const onScroll = () => {
      const y = window.scrollY;
      if (y > 80) root.dataset.scrolled = "";
      else if (y < 8) delete root.dataset.scrolled;
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
    // Only sections that start below the fold: anything already on screen stays put.
    const els = [...document.querySelectorAll<HTMLElement>("main section")].filter((el) => !el.classList.contains("reveal") && el.getBoundingClientRect().top > window.innerHeight * 0.9);
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
      },
      { rootMargin: "0px 0px -10% 0px" },
    );
    document.documentElement.classList.add("js");
    for (const el of els) { el.classList.add("reveal"); io.observe(el); }
    return () => io.disconnect();
  }, [path]);

  return null;
}
