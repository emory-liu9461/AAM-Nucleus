import type { Metadata } from "next";
import { TrackAttribution, TrackVisit } from "@/components/Tracking";
import { CookieConsent } from "@/components/CookieConsent";
import { Footer, MobileBar } from "@/components/Footer";
import { Header } from "@/components/Header";
import { ChatWidget } from "@/components/ChatWidget";
import { Motion } from "@/components/Motion";
import { SiteBase } from "@/components/SiteLink";
import { getSite, logoSrc, nucleusUrl, schemaType, siteUrl, trackers } from "@/lib/site";

type Props = { params: Promise<{ site: string }> };

/** The font each theme's headings use, loaded early so the hero headline doesn't swap fonts. */
const THEME_FONT: Record<string, string> = {
  bold: "/fonts/barlow-condensed-700.woff2",
  fresh: "/fonts/outfit-var.woff2",
  elegant: "/fonts/dm-serif-display-400.woff2",
  modern: "/fonts/montserrat-var.woff2",
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const s = await getSite((await params).site);
  const base = siteUrl(s);
  return {
    metadataBase: base ? new URL(base) : undefined,
    title: { default: s.content.seo?.title || `${s.business.name} | ${s.content.tagline}`, template: `%s | ${s.business.name}` },
    description: s.content.seo?.description || s.content.heroSubheadline,
    openGraph: { siteName: s.business.name, type: "website" },
    // Preview addresses (no domain yet) shouldn't appear in Google.
    robots: base ? undefined : { index: false, follow: false },
    icons: s.business.logo ? { icon: logoSrc(s.business, "-mark"), apple: logoSrc(s.business, "-mark") } : undefined,
  };
}

export default async function SiteLayout({ children, params }: Props & { children: React.ReactNode }) {
  const s = await getSite((await params).site);
  const base = siteUrl(s);
  const ld = {
    "@context": "https://schema.org",
    "@type": schemaType(s.business.trade),
    name: s.business.name,
    description: s.content.seo?.description || s.content.heroSubheadline,
    url: base || undefined,
    address: s.content.legal?.address ? { "@type": "PostalAddress", streetAddress: s.content.legal.address, addressLocality: s.content.primaryCity || undefined } : undefined,
    telephone: s.business.phone || undefined,
    email: s.business.email || undefined,
    areaServed: s.content.serviceAreas.length ? s.content.serviceAreas.map((a) => ({ "@type": "City", name: a.name })) : s.content.primaryCity || undefined,
    openingHours: undefined,
    sameAs: Object.values(s.content.social).filter(Boolean),
    logo: s.business.logo && base ? `${base}${logoSrc(s.business)}` : undefined,
  };
  return (
    <div style={{ ["--brand" as string]: s.business.color }} data-theme={s.content.theme ?? "classic"} className={`site-theme theme-${s.content.theme ?? "classic"} flex min-h-screen flex-col`}>
      {THEME_FONT[s.content.theme ?? ""] && <link rel="preload" href={THEME_FONT[s.content.theme ?? ""]} as="font" type="font/woff2" crossOrigin="" />}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }} />
      <a href="#main" className="sr-only z-[60] rounded-lg bg-raised px-4 py-2 font-semibold text-ink shadow-lg focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Skip to content</a>
      <SiteBase base={s.business.basePath ?? ""}>
      <Header site={s} />
      <main id="main" tabIndex={-1} className="flex-1 outline-none">{children}</main>
      <Footer site={s} />
      <MobileBar site={s} />
      {s.business.assistant && s.business.formKey && (
        <ChatWidget endpoint={`${nucleusUrl()}/api/public/chat/${s.business.formKey}`} businessName={s.business.name} phone={s.business.phone} textPhone={s.business.textPhone} logo={s.business.logo ? logoSrc(s.business, "-mark") : null} />
      )}
      <Motion />
      <TrackAttribution />
      {s.business.formKey && <TrackVisit endpoint={`${nucleusUrl()}/api/public/track/${s.business.formKey}`} />}
      <CookieConsent {...trackers(s)} ids={s.content.analytics ?? {}} businessName={s.business.name} />
      </SiteBase>
    </div>
  );
}
