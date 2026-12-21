import type { Metadata } from "next";
import Link from "@/components/SiteLink";
import { PageHero } from "@/components/Sections";
import { H, LegalPage, POLICY_DATE } from "@/components/Legal";
import { getSite, legalInfo } from "@/lib/site";

export const revalidate = 3600;
type Props = { params: Promise<{ site: string }> };

export async function generateMetadata(): Promise<Metadata> {
  return { title: "Terms of use", alternates: { canonical: "/terms" } };
}

const within = (d: number) => (d % 7 === 0 ? `${d / 7} week${d === 7 ? "" : "s"}` : `${d} day${d === 1 ? "" : "s"}`);

/*
 * Website terms plus the disclosures customers should see before hiring us: estimates, guarantee and
 * warranty terms, financing, texts, reviews, the AI chat, licensing. A starting point; have a lawyer review it.
 */
export default async function Terms({ params }: Props) {
  const s = await getSite((await params).site);
  const b = s.business;
  const c = s.content;
  const f = s.features ?? {};
  const L = legalInfo(s);
  const days = c.guaranteeDays ?? 14;
  const year = new Date().getFullYear();
  return (
    <>
      <PageHero title="Terms of use" intro={`The terms for using this website and requesting work from ${b.name}.`} />
      <LegalPage updated={POLICY_DATE}>
        <p>This website is operated by {L.name}{L.address ? `, ${L.address}` : ""}. By using it, you agree to these terms and our <Link href="/privacy">privacy policy</Link>. If you don&apos;t agree, please don&apos;t use the site.</p>

        <H>Information on this site</H>
        <p>We work to keep the information here accurate and current, but it&apos;s general information, not professional advice for your specific property. Photos show past projects; results vary with each home and the materials chosen. Services, availability and service areas can change without notice.</p>

        <H>Quotes and estimates</H>
        <p>Requesting a quote is free and doesn&apos;t commit you to anything. Prices are set only in a written quote after we&apos;ve seen the job, and each quote says how long it&apos;s valid. Anything you approve becomes part of a written agreement that covers the scope, price, taxes, payment schedule and timing; if it differs from this website, the written agreement wins. Unforeseen conditions (for example hidden damage) may need a written change order before we continue.</p>

        <H>Our guarantee and warranty</H>
        {days > 0 && <p><strong>Satisfaction guarantee:</strong> if you&apos;re not satisfied with our workmanship, tell us within {within(days)} of completion and we&apos;ll come back and make it right at no charge. It covers our workmanship on the work in your agreement; it doesn&apos;t cover damage from misuse, accidents, weather events, other trades, or normal wear, and it isn&apos;t a refund guarantee unless your agreement says so.</p>}
        <p><strong>Warranty:</strong> {c.warranty || "Any warranty on the work is set out in your written agreement."} Manufacturer warranties on materials are passed on to you and handled under the manufacturer&apos;s terms. To make a claim, contact us{b.phone ? ` at ${b.phone}` : ""}{b.email ? ` or ${b.email}` : ""} with a description and photos. Your full warranty terms are in your written agreement, and we&apos;ll provide them before you sign. Nothing here limits rights you have under consumer protection laws where you live.</p>

        {c.license && <><H>Licensing and insurance</H><p>{L.name} holds license {c.license}{c.insured ? " and carries liability insurance; proof is available on request" : ""}.</p></>}
        {!c.license && c.insured && <><H>Insurance</H><p>{L.name} carries liability insurance; proof is available on request.</p></>}

        {c.financing && <><H>Financing</H><p>{c.financing} Financing is offered by third-party lenders, subject to credit approval and the lender&apos;s terms, rates and fees. We aren&apos;t a lender and don&apos;t make credit decisions.</p></>}

        {(f.texting || f.calls) && (
          <>
            <H id="sms">Text message terms</H>
            <p>By giving us your mobile number in a form or by texting us, you agree that {b.name} may send you texts about your request, appointments, your job and invoices. Message frequency varies. Message and data rates may apply. Reply <strong>STOP</strong> to cancel and <strong>HELP</strong> for help{b.phone ? `, or call ${b.phone}` : ""}. Marketing texts are only sent if you separately agreed to them, and agreeing isn&apos;t a condition of any purchase. Carriers aren&apos;t liable for delayed or undelivered messages. See our <Link href="/privacy#texts">privacy policy</Link>.</p>
          </>
        )}

        {f.chat && (
          <>
            <H id="ai">Website chat (AI assistant)</H>
            <p>The chat on this site is an automated AI assistant, not a person. It can answer common questions and book visits, but it can make mistakes, so please confirm anything important (prices, dates, what&apos;s included) with our team. Nothing it says is a binding quote. Conversations are saved and shared with our team so we can follow up.</p>
          </>
        )}

        <H>Reviews and testimonials</H>
        <p>Reviews shown on this site are from real customers, shown with their permission, and lightly edited only for length. We don&apos;t pay for reviews or post fake ones, and we don&apos;t hide reviews because they&apos;re negative. Individual experiences may vary.</p>

        <H>Acceptable use</H>
        <p>Please don&apos;t misuse the site: no false information, spam, attempts to break or overload it, automated scraping, or uploading anything unlawful or harmful.</p>

        <H>Copyright and trademarks</H>
        <p>© {year} {L.name}. The text, photos, logos and design on this site belong to us or are used with permission, and may not be copied without our written consent. If you believe something here infringes your rights, contact us{L.email ? ` at ${L.email}` : ""} with the details and we&apos;ll review it promptly.</p>

        <H>Links to other sites</H>
        <p>Links to other websites (for example review sites, social media, financing partners or Google Maps) are for convenience. We aren&apos;t responsible for their content or privacy practices.</p>

        <H>Limitation of liability</H>
        <p>The website is provided &quot;as is&quot;. To the extent the law allows, we aren&apos;t liable for indirect or consequential losses from using it, or for it being unavailable. This doesn&apos;t affect our responsibilities under your written agreement or any rights you have under consumer protection laws that can&apos;t be excluded.</p>

        <H>Governing law</H>
        <p>These terms are governed by the laws of the province or state where our business is located, and the federal laws that apply there, unless the consumer protection laws where you live say otherwise.</p>

        <H>Changes and contact</H>
        <p>We may update these terms; the date below shows the latest version. Questions? Contact us{b.phone ? ` at ${b.phone}` : ""}{b.email ? ` or ${b.email}` : ""}.</p>
      </LegalPage>
    </>
  );
}
