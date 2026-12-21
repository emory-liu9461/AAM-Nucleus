"use client";

import Link from "@/components/SiteLink";
import { useEffect, useState } from "react";
import { Analytics } from "./Tracking";

/*
 * Cookie consent (opt-in, as Quebec's Law 25 requires and PIPEDA expects for tracking):
 * analytics and advertising tags load only after the visitor allows them. Essential storage
 * (the quote form's "how you found us" note, the chat history) needs no consent.
 * Choices are kept in this browser; "Cookie settings" in the footer reopens them.
 * A Global Privacy Control signal turns advertising off by default.
 */

type Choice = { v: 1; analytics: boolean; ads: boolean; at: string };
const KEY = "cookie_consent";
export const OPEN_EVENT = "open-cookie-settings";

function read(): Choice | null {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) || "null");
    return c?.v === 1 ? c : null;
  } catch {
    return null;
  }
}

export function CookieConsent({ analytics, ads, ids, businessName }: { analytics: boolean; ads: boolean; ids: { ga4?: string; googleAds?: string; metaPixel?: string }; businessName: string }) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState(false);
  const [a, setA] = useState(false);
  const [d, setD] = useState(false);

  useEffect(() => {
    const c = read();
    setChoice(c);
    setA(c?.analytics ?? false);
    setD(c?.ads ?? false);
    setReady(true);
    if (!c && (analytics || ads)) setOpen(true);
    const reopen = () => { setDetails(true); setOpen(true); };
    window.addEventListener(OPEN_EVENT, reopen);
    return () => window.removeEventListener(OPEN_EVENT, reopen);
  }, [analytics, ads]);

  const save = (next: { analytics: boolean; ads: boolean }) => {
    const gpc = (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
    const c: Choice = { v: 1, analytics: next.analytics, ads: next.ads && !(gpc && !details), at: new Date().toISOString() };
    try { localStorage.setItem(KEY, JSON.stringify(c)); } catch {}
    const revoked = (choice?.analytics && !c.analytics) || (choice?.ads && !c.ads);
    setChoice(c);
    setOpen(false);
    // Tags that already loaded can't be unloaded: reload so they're gone.
    if (revoked) location.reload();
  };

  if (!ready) return null;
  return (
    <>
      {(choice?.analytics || choice?.ads) && <Analytics ga4={choice.analytics ? ids.ga4 : undefined} googleAds={choice.ads ? ids.googleAds : undefined} metaPixel={choice.ads ? ids.metaPixel : undefined} />}
      {open && (
        <div role="dialog" aria-modal="false" aria-labelledby="cookie-title" className="fixed inset-x-2 bottom-20 z-50 mx-auto max-w-2xl rounded-xl border border-line bg-raised p-4 text-sm text-ink shadow-2xl sm:bottom-4 sm:p-5">
          <h2 id="cookie-title" className="font-bold">Cookies on this site</h2>
          <p className="mt-1 text-muted">
            {businessName} uses essential storage to make the quote form and chat work. With your permission, we&apos;d also use
            {analytics && ads ? " analytics cookies to see how the site is used, and advertising cookies to measure our ads" : analytics ? " analytics cookies to see how the site is used" : " advertising cookies to measure our ads"}.
            You can change your mind any time with &quot;Cookie settings&quot; at the bottom of the page. <Link href="/cookies" className="font-semibold text-brand underline">Cookie policy</Link>
          </p>
          {details && (
            <div className="mt-3 space-y-2 rounded-lg bg-surface p-3">
              <label className="flex items-start gap-2"><input type="checkbox" checked disabled className="mt-1" /><span><strong>Essential</strong> <span className="text-muted">Always on: remembers how you found us for your quote request, and your chat. No tracking.</span></span></label>
              {analytics && <label className="flex items-start gap-2"><input type="checkbox" checked={a} onChange={(e) => setA(e.target.checked)} className="mt-1" /><span><strong>Analytics</strong> <span className="text-muted">Google Analytics: which pages are visited, so we can improve the site.</span></span></label>}
              {ads && <label className="flex items-start gap-2"><input type="checkbox" checked={d} onChange={(e) => setD(e.target.checked)} className="mt-1" /><span><strong>Advertising</strong> <span className="text-muted">{[ids.googleAds && "Google Ads", ids.metaPixel && "Meta (Facebook) Pixel"].filter(Boolean).join(" and ")}: whether our ads lead to quote requests.</span></span></label>}
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn-primary px-4 py-2 text-sm" onClick={() => save({ analytics, ads })}>Accept all</button>
            <button type="button" className="btn-primary px-4 py-2 text-sm" onClick={() => save({ analytics: false, ads: false })}>Reject non-essential</button>
            {details
              ? <button type="button" className="btn-outline px-4 py-2 text-sm" onClick={() => save({ analytics: a, ads: d })}>Save my choices</button>
              : <button type="button" className="px-2 py-2 text-sm font-semibold text-brand underline" onClick={() => setDetails(true)}>Choose</button>}
          </div>
        </div>
      )}
    </>
  );
}

/** Footer link that reopens the cookie choices. */
export function CookieSettingsLink({ className, label = "Cookie settings" }: { className?: string; label?: string }) {
  return <button type="button" className={className} onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))}>{label}</button>;
}
