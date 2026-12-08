import type { Metadata } from "next";
import { PageHero } from "@/components/Sections";
import { H, LegalPage, POLICY_DATE } from "@/components/Legal";
import { getSite, legalInfo } from "@/lib/site";

export const revalidate = 3600;
type Props = { params: Promise<{ site: string }> };

export async function generateMetadata(): Promise<Metadata> {
  return { title: "Accessibility", alternates: { canonical: "/accessibility" } };
}

/* Accessibility statement (WCAG 2.1 AA goal; Ontario AODA, the ADA in the US). */
export default async function Accessibility({ params }: Props) {
  const s = await getSite((await params).site);
  const b = s.business;
  const L = legalInfo(s);
  return (
    <>
      <PageHero title="Accessibility" intro={`${b.name} wants everyone to be able to use this website and reach us.`} />
      <LegalPage updated={POLICY_DATE}>
        <H>Our commitment</H>
        <p>We aim to meet the Web Content Accessibility Guidelines (WCAG) 2.1, level AA, in line with Ontario&apos;s Accessibility for Ontarians with Disabilities Act (AODA) and the Americans with Disabilities Act (ADA).</p>
        <H>What we&apos;ve done</H>
        <ul>
          <li>Text and buttons with sufficient colour contrast, and text that can be enlarged up to 200% without losing content.</li>
          <li>Every page works with a keyboard, with a &quot;Skip to content&quot; link and visible focus outlines.</li>
          <li>Descriptive text for images, labelled form fields, and clear error messages.</li>
          <li>Pages that adapt to phones, tablets and screen readers, and respect your device&apos;s reduced-motion setting.</li>
        </ul>
        <H>Known limits</H>
        <p>Some project photos come from our crews and may have short descriptions. Links to other websites (such as review sites or social media) are outside our control.</p>
        <H>Need help or another format?</H>
        <p>If anything on this site is hard to use, or you&apos;d like information in another format, contact us{b.phone ? <> at <a href={`tel:${b.phone.replace(/[^\d+]/g, "")}`}>{b.phone}</a></> : ""}{L.email ? <> or <a href={`mailto:${L.email}`}>{L.email}</a></> : ""}. We&apos;ll respond within 2 business days and provide what you need, at no cost. You can also request a quote by phone instead of the online form.</p>
        <p>We welcome feedback on how we can do better.</p>
      </LegalPage>
    </>
  );
}
