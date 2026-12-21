import Link from "@/components/SiteLink";
import type { Site } from "@/lib/site";
import { SOCIAL_NAMES, legalInfo, logoSrc, smsHref, telHref, textNumber, trackers } from "@/lib/site";
import { CookieSettingsLink } from "./CookieConsent";
import { Icon } from "./Icon";

export function Footer({ site }: { site: Site }) {
  const { business: b, content: c } = site;
  const year = new Date().getFullYear();
  const L = legalInfo(site);
  const t = trackers(site);
  return (
    <footer className="site-footer border-t border-line bg-surface pb-24 pt-14 sm:pb-10">
      <div className="wrap grid gap-10 md:grid-cols-4">
        <div className="md:col-span-2">
          {b.logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoSrc(b, c.theme === "bold" ? "-white" : "")} alt={b.name} className="h-11 w-auto max-w-full object-contain object-left" />
          ) : (
            <div className="text-lg font-bold">{b.name}</div>
          )}
          <p className="mt-2 max-w-sm text-sm text-muted">{c.tagline}</p>
          <ul className="mt-4 space-y-2 text-sm">
            {b.phone && <li><a className="flex items-center gap-2 hover:text-brand" href={telHref(b.phone)}><Icon name="phone" className="h-4 w-4 text-brand" />Call {b.phone}</a></li>}
            {textNumber(b) && <li><a className="flex items-center gap-2 hover:text-brand" href={smsHref(textNumber(b))}><Icon name="chat" className="h-4 w-4 text-brand" />Text {textNumber(b)}</a></li>}
            {b.email && <li><a className="flex items-center gap-2 hover:text-brand" href={`mailto:${b.email}`}><Icon name="doc" className="h-4 w-4 text-brand" />{b.email}</a></li>}
            {c.hours && <li className="flex items-center gap-2 text-muted"><Icon name="clock" className="h-4 w-4 text-brand" />{c.hours}</li>}
            {c.license && <li className="flex items-center gap-2 text-muted"><Icon name="badge" className="h-4 w-4 text-brand" />License {c.license}</li>}
          </ul>
        </div>
        <div>
          <div className="text-sm font-semibold">Services</div>
          <ul className="mt-3 space-y-2 text-sm text-muted">
            {c.services.slice(0, 8).map((s) => <li key={s.slug}><Link className="hover:text-ink" href={`/services/${s.slug}`}>{s.name}</Link></li>)}
          </ul>
        </div>
        <div>
          <div className="text-sm font-semibold">Company</div>
          <ul className="mt-3 space-y-2 text-sm text-muted">
            <li><Link className="hover:text-ink" href="/about">About us</Link></li>
            <li><Link className="hover:text-ink" href="/projects">Our work</Link></li>
            {c.serviceAreas.length > 0 && <li><Link className="hover:text-ink" href="/areas">Service areas</Link></li>}
            {c.reviews.length > 0 && <li><Link className="hover:text-ink" href="/reviews">Reviews</Link></li>}
            <li><Link className="hover:text-ink" href="/quote">Get a free quote</Link></li>
          </ul>
          {SOCIAL_NAMES.some(([k]) => c.social[k]) && (
            <div className="mt-4">
              <div className="text-sm font-semibold">Find us on</div>
              <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm">
                {SOCIAL_NAMES.filter(([k]) => c.social[k]).map(([k, name]) => (
                  <li key={k}><a className="text-muted hover:text-brand" href={c.social[k]} rel="noopener" target="_blank">{name}</a></li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
      <div className="wrap mt-10 flex flex-col gap-3 border-t border-line pt-6 text-xs text-muted md:flex-row md:items-start md:justify-between">
        <div>
          © {year} {L.name}. All rights reserved.
          {L.address && <span className="block">{L.address}</span>}
          {L.taxNumber && <span className="block">GST/HST {L.taxNumber}</span>}
        </div>
        <nav aria-label="Legal" className="flex flex-wrap gap-x-4 gap-y-1">
          <Link className="hover:text-ink" href="/privacy">Privacy policy</Link>
          <Link className="hover:text-ink" href="/cookies">Cookie policy</Link>
          <Link className="hover:text-ink" href="/terms">Terms of use</Link>
          <Link className="hover:text-ink" href="/accessibility">Accessibility</Link>
          {(t.analytics || t.ads) && <CookieSettingsLink className="hover:text-ink" />}
          {t.ads && <CookieSettingsLink className="hover:text-ink" label="Your privacy choices" />}
        </nav>
      </div>
    </footer>
  );
}

/** Call / text / quote bar pinned to the bottom of the screen: most contractor leads come from phones. */
export function MobileBar({ site }: { site: Site }) {
  return (
    <div className={`fixed inset-x-0 bottom-0 z-40 grid gap-2 border-t border-line bg-raised p-2 sm:hidden ${site.business.phone ? "grid-cols-3" : textNumber(site.business) ? "grid-cols-2" : "grid-cols-1"}`} data-mobile-bar>
      {site.business.phone && <a href={telHref(site.business.phone)} className="btn-outline whitespace-nowrap !px-2 py-2.5"><Icon name="phone" className="h-4 w-4" />Call</a>}
      {textNumber(site.business) && <a href={smsHref(textNumber(site.business))} className="btn-outline whitespace-nowrap !px-2 py-2.5" data-text-us><Icon name="chat" className="h-4 w-4" />Text</a>}
      <Link href="/quote" className="btn-primary whitespace-nowrap !px-2 py-2.5">Free quote</Link>
    </div>
  );
}
