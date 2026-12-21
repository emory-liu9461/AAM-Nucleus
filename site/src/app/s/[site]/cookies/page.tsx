import type { Metadata } from "next";
import Link from "@/components/SiteLink";
import { PageHero } from "@/components/Sections";
import { H, LegalPage, POLICY_DATE } from "@/components/Legal";
import { CookieSettingsLink } from "@/components/CookieConsent";
import { getSite, legalInfo } from "@/lib/site";

export const revalidate = 3600;
type Props = { params: Promise<{ site: string }> };

export async function generateMetadata(): Promise<Metadata> {
  return { title: "Cookie policy", alternates: { canonical: "/cookies" } };
}

/* Exactly what this website stores in the browser, by category. Lists only the tools the business uses. */
export default async function Cookies({ params }: Props) {
  const s = await getSite((await params).site);
  const a = s.content.analytics ?? {};
  const f = s.features ?? {};
  const L = legalInfo(s);
  const rows: [string, string, string, string][] = [
    ["site_attr", "Essential", "Remembers the ad, search or page that brought you here, sent with your quote request.", "Until you close the tab"],
    ["site_session", "Essential", "Counts one visit per tab for our own visitor numbers. Not a cookie; no tracking across sites.", "Until you close the tab"],
    ["cookie_consent", "Essential", "Remembers your cookie choices.", "Until you change them or clear your browser"],
    ...(f.chat ? [["nucleus_chat:*", "Essential", "Keeps your chat with us so you can continue it.", "Until you clear your browser"] as [string, string, string, string]] : []),
    ...(a.ga4 ? [["_ga, _ga_*", "Analytics", "Google Analytics: counts visits and which pages are viewed.", "Up to 2 years"] as [string, string, string, string]] : []),
    ...(a.googleAds ? [["_gcl_au, _gcl_aw", "Advertising", "Google Ads: whether a click on our ad led to a quote request.", "90 days"] as [string, string, string, string]] : []),
    ...(a.metaPixel ? [["_fbp, _fbc", "Advertising", "Meta Pixel: whether our Facebook or Instagram ads led to a quote request.", "90 days"] as [string, string, string, string]] : []),
  ];
  const optional = Boolean(a.ga4 || a.googleAds || a.metaPixel);
  return (
    <>
      <PageHero title="Cookie policy" intro="What this website stores in your browser, and your choices." />
      <LegalPage updated={POLICY_DATE}>
        <p>Cookies and similar technologies (like browser storage) are small pieces of data a website keeps in your browser. {L.name} uses them as described below.</p>
        <H>What we use</H>
        <div className="overflow-x-auto">
          <table>
            <thead><tr><th>Name</th><th>Type</th><th>Purpose</th><th>How long</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r[0]}>{r.map((c, i) => <td key={i}>{i === 0 ? <code>{c}</code> : c}</td>)}</tr>)}</tbody>
          </table>
        </div>
        <p><strong>Essential</strong> storage is needed for the site to work and is always on. {optional ? <><strong>Analytics</strong> and <strong>advertising</strong> cookies are off until you allow them in the cookie banner.</> : "We don't use analytics or advertising cookies on this site."}</p>
        <H>Your choices</H>
        {optional && <p>Change your choices any time: <CookieSettingsLink className="font-semibold text-brand underline" />. We treat a Global Privacy Control (GPC) signal from your browser as a request to opt out of advertising cookies.</p>}
        <p>You can also block or delete cookies in your browser settings. Blocking essential storage may stop the quote form or chat from working properly.</p>
        {optional && <p>To learn more about how Google and Meta use data: <a href="https://policies.google.com/technologies/partner-sites" target="_blank" rel="noopener noreferrer">How Google uses information from sites that use its services</a> and <a href="https://www.facebook.com/privacy/policy" target="_blank" rel="noopener noreferrer">Meta Privacy Policy</a>.</p>}
        <p>More about how we handle your information: <Link href="/privacy">Privacy policy</Link>.</p>
      </LegalPage>
    </>
  );
}
