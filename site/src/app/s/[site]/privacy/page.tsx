import type { Metadata } from "next";
import Link from "@/components/SiteLink";
import { PageHero } from "@/components/Sections";
import { H, LegalPage, POLICY_DATE } from "@/components/Legal";
import { CookieSettingsLink } from "@/components/CookieConsent";
import { getSite, legalInfo, trackers } from "@/lib/site";

export const revalidate = 3600;
type Props = { params: Promise<{ site: string }> };

export async function generateMetadata(): Promise<Metadata> {
  return { title: "Privacy policy", alternates: { canonical: "/privacy" } };
}

/*
 * Written for Canada (PIPEDA, Quebec Law 25, CASL) and the US state privacy laws (California CCPA/CPRA and
 * the others with similar rights), in plain language. Sections only appear for the tools the business uses.
 * Have it reviewed by a lawyer for your situation.
 */
export default async function Privacy({ params }: Props) {
  const s = await getSite((await params).site);
  const b = s.business;
  const f = s.features ?? {};
  const t = trackers(s);
  const L = legalInfo(s);
  const contact = (
    <>
      {L.email ? <a href={`mailto:${L.email}`}>{L.email}</a> : null}
      {L.email && b.phone ? " or " : ""}
      {b.phone ? <a href={`tel:${b.phone.replace(/[^\d+]/g, "")}`}>{b.phone}</a> : null}
      {L.address ? <>, or by mail at {L.address}</> : null}
    </>
  );
  const providers: [string, string][] = [
    ["Nucleus and Vercel", "host this website and our customer records (servers in the United States and Canada)"],
    ...(f.texting || f.calls ? [["Twilio", "texts and phone calls, including voicemail recordings"] as [string, string]] : []),
    ...(f.email ? [["Postmark", "email delivery"] as [string, string]] : []),
    ...(f.chat ? [f.aiProvider === "deepseek"
      ? (["DeepSeek", "the AI that answers website chat and messages (its servers are in China)"] as [string, string])
      : (["Anthropic", "the AI that answers website chat and messages (it doesn't use your messages to train its models)"] as [string, string])] : []),
    ...(f.cardPayments ? [["Stripe", "card payments (we never see or store your full card number)"] as [string, string]] : []),
    ...(f.social ? [["Meta (Facebook and Instagram)", "messages you send us on Facebook or Instagram"] as [string, string]] : []),
    ...(s.content.analytics?.ga4 || s.content.analytics?.googleAds ? [["Google", "website analytics and ad measurement, only if you accept those cookies"] as [string, string]] : []),
    ...(s.content.analytics?.metaPixel ? [["Meta", "ad measurement (Meta Pixel), only if you accept advertising cookies"] as [string, string]] : []),
  ];

  return (
    <>
      <PageHero title="Privacy policy" intro={`How ${L.name} collects, uses and protects your personal information.`} />
      <LegalPage updated={POLICY_DATE}>
        <p>This policy explains what personal information {L.name} (&quot;we&quot;, &quot;us&quot;) collects through this website, our forms, chat, phone, text and email, how we use it, who we share it with, and your rights. By using this website or contacting us, you agree to this policy. If you don&apos;t agree, please don&apos;t use the site or send us information.</p>

        <H id="officer">Who is responsible</H>
        <p>{L.name} is responsible for the personal information it collects. Our privacy officer is {L.officer}. You can reach them at {contact}.</p>

        <H id="collect">What we collect</H>
        <ul>
          <li><strong>What you give us:</strong> your name, phone number, email, project address and postal code, details and photos of your project, your budget and timing, and your messages to us.</li>
          <li><strong>Through our work together:</strong> quotes, appointments, job notes and photos, invoices and payment records.</li>
          {(f.texting || f.calls) && <li><strong>Calls and texts:</strong> the phone number you use, the time and length of calls, the text of messages, and voicemail recordings if you leave one.</li>}
          {f.chat && <li><strong>Website chat:</strong> the conversation, which is also kept in your browser so you can pick it up later.</li>}
          <li><strong>Automatically:</strong> the pages you view, the website or ad that brought you here, and basic device information. Our own visit counter uses no cookies.{t.analytics || t.ads ? " Analytics and advertising cookies are only used if you accept them (see our cookie policy)." : ""}</li>
        </ul>
        <p>We don&apos;t collect sensitive information such as health, financial account or government ID numbers through this website, and we don&apos;t make decisions about you by automated means alone.</p>

        <H id="use">Why we use it</H>
        <ul>
          <li>To reply to you, prepare estimates, book visits, do the work, send updates and invoices, and take payment.</li>
          <li>To provide customer service, honour our guarantee and warranty, and keep records the law requires (for example tax records).</li>
          <li>To understand which marketing brings us customers and improve our website (with your consent where needed).</li>
          <li>To send you offers and tips, only if you ticked the box to agree. You can unsubscribe any time.</li>
          <li>To protect our business and customers, prevent fraud and spam, and meet legal obligations.</li>
        </ul>
        <p>We only collect what we need for these purposes. If we want to use your information for something new, we&apos;ll ask first.</p>

        <H id="consent">Consent</H>
        <p>When you send a form, chat, call, text or email us, you consent to us using your information to respond and to provide our services. You can withdraw consent at any time by contacting us, subject to legal or contract limits; if you do, we may not be able to provide some services.</p>

        {(f.texting || f.calls) && (
          <>
            <H id="texts">Text messages and calls</H>
            <p>If you give us your mobile number, we may text or call you about your request, appointments, your job and invoices. Message frequency varies. Message and data rates may apply. Reply STOP to stop texts and HELP for help. We don&apos;t send marketing texts unless you agreed to receive them, and agreeing is never a condition of buying from us. We don&apos;t sell or share mobile numbers or text-messaging consent with anyone for their own marketing.</p>
          </>
        )}

        <H id="email-marketing">Email and marketing</H>
        <p>We follow Canada&apos;s Anti-Spam Legislation (CASL) and the US CAN-SPAM Act. Marketing messages identify us, include our contact details and have an unsubscribe link that works within 10 business days. Messages about a quote or job you asked for aren&apos;t marketing.</p>

        <H id="share">Who we share it with</H>
        <p>We don&apos;t sell your personal information. We share it only with service providers who help us run our business, under contracts that require them to protect it and use it only for us:</p>
        <ul>{providers.map(([who, why]) => <li key={who}><strong>{who}</strong>: {why}.</li>)}</ul>
        <p>We may also share information if the law requires it, to protect rights and safety, or as part of selling or reorganizing our business (the new owner must protect it the same way). Subcontractors who do work on your project get only what they need, such as the address and job details.</p>
        {t.ads && <p>Advertising cookies (if you accept them) let Google or Meta measure our ads. Under some US state laws this can count as &quot;sharing&quot; for targeted advertising. You can opt out at any time with <CookieSettingsLink className="font-semibold text-brand underline" /> (&quot;Your privacy choices&quot;), and we honour Global Privacy Control browser signals as an opt-out.</p>}

        <H id="where">Where it&apos;s stored</H>
        <p>Your information is stored by our service providers in Canada and the United States{f.chat && f.aiProvider === "deepseek" ? ", and chat messages are processed by our AI provider in China" : ""}, so it may be accessible to courts and authorities there under their laws. We assess providers before using them and require them to protect your information.</p>

        <H id="keep">How long we keep it</H>
        <p>We keep quote requests that don&apos;t become jobs for up to 3 years, and customer, job and payment records for as long as needed for warranty and guarantee claims and as tax law requires (usually 7 years). Chat kept in your browser stays there until you clear it. When we no longer need information, we delete or anonymize it.</p>

        <H id="security">How we protect it</H>
        <p>We use encrypted connections (HTTPS), access controls so only people who need information can see it, encrypted storage of sensitive keys, and providers with strong security. No system is perfectly secure. If a breach creates a real risk of significant harm, we&apos;ll notify you and the privacy commissioner as the law requires.</p>

        <H id="rights">Your rights</H>
        <p>You can ask us to:</p>
        <ul>
          <li>tell you what personal information we have about you and how we&apos;ve used and shared it, and give you a copy (in a structured format where the law provides);</li>
          <li>correct information that&apos;s wrong or incomplete;</li>
          <li>delete your information, unless we must keep it (for example for tax or warranty records);</li>
          <li>stop using it for marketing, and opt out of &quot;sale&quot;, &quot;sharing&quot; or targeted advertising (we don&apos;t sell your information);</li>
          <li>withdraw consent, or limit use of sensitive information (we don&apos;t collect any through this site).</li>
        </ul>
        <p>Contact our privacy officer at {contact}. We&apos;ll confirm who you are, then answer within 30 days (45 days where US state law allows, and we&apos;ll tell you if we need longer). It&apos;s free, and we won&apos;t treat you differently for using your rights. You can have an authorized agent ask for you with your written permission. If we say no, we&apos;ll explain why and how to appeal: reply to our answer and ask us to reconsider.</p>
        <p>If you&apos;re not satisfied, you can complain to the Office of the Privacy Commissioner of Canada (priv.gc.ca), your provincial commissioner (for example the Commission d&apos;accès à l&apos;information in Quebec), or, in the US, your state attorney general.</p>

        <H id="children">Children</H>
        <p>This website is for adults. We don&apos;t knowingly collect information from children under 16. If you believe a child has sent us information, contact us and we&apos;ll delete it.</p>

        <H id="cookies">Cookies</H>
        <p>See our <Link href="/cookies">cookie policy</Link> for what we store in your browser and how to change your choices.</p>

        <H id="changes">Changes</H>
        <p>We may update this policy. We&apos;ll change the date below and, for important changes, tell customers we&apos;re working with.</p>
      </LegalPage>
    </>
  );
}
