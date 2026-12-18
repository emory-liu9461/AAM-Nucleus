import type { Site } from "@/lib/site";
import { photoImg, photoPairs } from "@/lib/site";
import { BeforeAfter } from "./BeforeAfter";
import { Stars } from "./Icon";

/*
 * Sections every theme shares. Each one draws only on what the owner entered in Nucleus, and
 * hides itself when there's nothing true to say.
 */

/* ----------------------------- Before and after ----------------------------- */

/** Before/after sliders for photos the owner paired in Nucleus. Nothing shows without a pair. */
export function BeforeAfterSection({ site, service, area, dark, center, rounded, limit = 4 }: { site: Site; service?: string; area?: string; dark?: boolean; center?: boolean; rounded?: string; limit?: number }) {
  const pairs = photoPairs(site).filter(([b, a]) => (!service || b.service === service || a.service === service) && (!area || b.area === area || a.area === area)).slice(0, limit);
  if (!pairs.length) return null;
  const name = (slug: string | null) => site.content.services.find((x) => x.slug === slug)?.name;
  const one = pairs.length === 1;
  return (
    <section className={`py-16 sm:py-20 ${dark ? "bg-[#0f1115] text-white" : ""}`}>
      <div className="wrap">
        <div className={center ? "mx-auto max-w-2xl text-center" : ""}>
          <p className="eyebrow" style={dark ? { color: "color-mix(in oklab, var(--brand) 55%, white)" } : undefined}>Before and after</p>
          <h2 className={`h2 mt-2 ${dark ? "text-white" : ""}`}>{one ? "See the difference" : "Same spot, before and after"}</h2>
          <p className={`mt-3 text-lg ${dark ? "text-white/70" : "text-muted"}`}>Drag the handle to compare.</p>
        </div>
        <ul className={`mt-10 grid gap-6 ${one ? "mx-auto max-w-3xl" : "md:grid-cols-2"}`}>
          {pairs.map(([b, a]) => {
            const caption = a.caption ?? b.caption ?? name(a.service ?? b.service) ?? null;
            const alt = caption ?? `${site.business.trade} project`;
            const sizes = one ? "(min-width: 768px) 768px, 100vw" : "(min-width: 768px) 50vw, 100vw";
            return (
              <li key={b.id}>
                <figure>
                  <BeforeAfter label={alt} rounded={rounded}
                    before={{ ...photoImg(b, sizes), alt: `Before: ${alt}` }}
                    after={{ ...photoImg(a, sizes), alt: `After: ${alt}` }} />
                  {caption && <figcaption className={`mt-3 text-sm font-medium ${center ? "text-center" : ""}`}>{caption}</figcaption>}
                </figure>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

/* --------------------------------- Reviews --------------------------------- */

/** Average rating and count from the reviews on the site, plus a link to the Google profile if set. */
export function ReviewSummary({ site, light, className = "" }: { site: Site; light?: boolean; className?: string }) {
  const r = site.content.reviews;
  if (r.length < 2) return null; // one review isn't an average
  const avg = r.reduce((n, x) => n + x.rating, 0) / r.length;
  const google = site.content.social?.google;
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-sm ${light ? "text-white/80" : "text-muted"} ${className}`}>
      <Stars n={Math.round(avg)} />
      <span><strong className={light ? "text-white" : "text-ink"}>{avg.toFixed(1)}</strong> out of 5 from {r.length} reviews</span>
      {google && <a href={google} target="_blank" rel="noopener noreferrer" className={`font-semibold underline-offset-4 hover:underline ${light ? "text-white" : "text-brand"}`}>Read them on Google</a>}
    </div>
  );
}

/* ----------------------------------- FAQ ----------------------------------- */

const list = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** Questions answered from the owner's own settings. A question with no answer on file is left out. */
export function faqs(site: Site): { q: string; a: string }[] {
  const { business: b, content: c } = site;
  const contact = b.phone ? `call ${b.phone}` : "send us a message";
  const areas = c.serviceAreas.map((a) => a.name);
  const out: { q: string; a: string }[] = [];
  out.push({ q: "How much does a quote cost?", a: `Nothing. Tell us about the job through the quote form or ${contact}, and we'll get back to you with a written price.` });
  if (areas.length || c.primaryCity) {
    out.push({ q: "Which areas do you work in?", a: areas.length ? `${list(areas)}${c.primaryCity && !areas.includes(c.primaryCity) ? `, around ${c.primaryCity}` : ""}. If you're close by but not listed, ask: we may still be able to help.` : `${c.primaryCity} and nearby. If you're not sure we cover you, ask.` });
  }
  if (c.services.length > 1) out.push({ q: "What work do you take on?", a: `${list(c.services.map((s) => s.name))}.` });
  if (c.hours) out.push({ q: "When can I reach you?", a: `${c.hours}. Quote requests can be sent any time.` });
  if (c.license || c.insured) {
    const parts = [c.license ? `licensed (licence ${c.license})` : "", c.insured ? "insured" : ""].filter(Boolean);
    out.push({ q: c.license && c.insured ? "Are you licensed and insured?" : c.license ? "Are you licensed?" : "Are you insured?", a: `Yes: we're ${parts.join(" and ")}.` });
  }
  if (c.warranty) out.push({ q: "Is the work guaranteed?", a: c.warranty.endsWith(".") ? c.warranty : `${c.warranty}.` });
  if (c.yearsInBusiness) out.push({ q: "How long have you been doing this?", a: `${c.yearsInBusiness} years.` });
  if (c.financing) out.push({ q: "Do you offer financing?", a: c.financing });
  if (site.features?.cardPayments) out.push({ q: "How do I pay?", a: "By card online, using the link on your invoice." });
  return out;
}

/** Common questions as an accordion, with FAQPage structured data for search results. */
export function Faq({ site, dark, center }: { site: Site; dark?: boolean; center?: boolean }) {
  const qs = faqs(site);
  if (qs.length < 3) return null;
  const ld = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: qs.map((x) => ({ "@type": "Question", name: x.q, acceptedAnswer: { "@type": "Answer", text: x.a } })) };
  return (
    <section className={`py-16 sm:py-20 ${dark ? "bg-[#0f1115] text-white" : ""}`}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }} />
      <div className="wrap grid gap-10 lg:grid-cols-[1fr_2fr]">
        <div className={center ? "lg:text-left" : ""}>
          <p className="eyebrow" style={dark ? { color: "color-mix(in oklab, var(--brand) 55%, white)" } : undefined}>Questions</p>
          <h2 className={`h2 mt-2 ${dark ? "text-white" : ""}`}>Before you ask</h2>
          <p className={`mt-3 ${dark ? "text-white/70" : "text-muted"}`}>Something else on your mind? {site.business.phone ? <>Call <a href={`tel:${site.business.phone.replace(/[^\d+]/g, "")}`} className="whitespace-nowrap font-semibold underline-offset-4 hover:underline">{site.business.phone}</a>.</> : "Ask in the quote form."}</p>
        </div>
        <div className={`divide-y border-y ${dark ? "divide-white/15 border-white/15" : "divide-line border-line"}`}>
          {qs.map((x) => (
            <details key={x.q} className="faq group py-1">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 font-semibold">
                {x.q}
                <span aria-hidden className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-lg leading-none transition group-open:rotate-45 ${dark ? "border-white/25" : "border-line text-brand"}`}>+</span>
              </summary>
              <p className={`pb-5 pr-10 ${dark ? "text-white/70" : "text-muted"}`}>{x.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------- Illustrations ------------------------------ */

/*
 * Simple line drawings, one per trade, for sites that have no photos yet. Drawn in the brand
 * colour with a soft fill, so they sit in any theme. They illustrate the trade; they don't
 * pretend to be the business's own work.
 */
const ART: Record<string, React.ReactNode> = {
  paint: (
    <>
      <rect x="34" y="58" width="132" height="92" rx="4" className="art-fill" />
      <path d="M34 58h132v92H34z" />
      <path d="M34 92c30 8 52-10 80-2s38 8 52 2" />
      <rect x="120" y="22" width="78" height="22" rx="6" />
      <path d="M198 33h10v26h-48v14" />
      <path d="M160 73v52" strokeWidth="6" />
    </>
  ),
  roof: (
    <>
      <path d="M30 96 120 30l90 66" />
      <path d="M50 82v68h140V82" className="art-fill" />
      <path d="M50 82v68h140V82" />
      <path d="M58 76 120 31l62 45M66 70l54-39 54 39" opacity=".5" />
      <rect x="104" y="108" width="32" height="42" />
      <path d="M160 50V28h16v34" />
    </>
  ),
  plumb: (
    <>
      <path d="M30 60h70a20 20 0 0 1 20 20v70" strokeWidth="14" className="art-pipe" />
      <path d="M30 60h70a20 20 0 0 1 20 20v70" />
      <path d="M100 52v16M126 130h-12M126 110h-12" />
      <path d="M150 40l40 40-14 14-12-12-30 30-14-14 30-30-12-12z" className="art-fill" />
      <path d="M150 40l40 40-14 14-12-12-30 30-14-14 30-30-12-12z" />
      <circle cx="120" cy="160" r="4" />
    </>
  ),
  electric: (
    <>
      <rect x="40" y="40" width="80" height="110" rx="8" className="art-fill" />
      <rect x="40" y="40" width="80" height="110" rx="8" />
      <rect x="62" y="64" width="36" height="62" rx="4" />
      <path d="M72 82h16M72 100h16" />
      <path d="M170 30l-26 52h24l-20 48 48-62h-26l20-38z" />
    </>
  ),
  clean: (
    <>
      <path d="M70 70h44l10 80H60z" className="art-fill" />
      <path d="M70 70h44l10 80H60z" />
      <path d="M78 70V52h28v18M106 56h22l8-10" />
      <path d="M148 52l12-4M150 64h14M148 76l12 4" />
      <circle cx="170" cy="120" r="10" /><circle cx="190" cy="98" r="6" /><circle cx="158" cy="146" r="5" />
    </>
  ),
  landscape: (
    <>
      <path d="M20 150h200" />
      <circle cx="80" cy="86" r="38" className="art-fill" />
      <circle cx="80" cy="86" r="38" />
      <path d="M80 124v26M80 104l-14-12M80 112l16-14" />
      <path d="M140 150v-30l20-14 20 14v30" />
      <path d="M150 150c0-16 20-16 20 0" opacity=".5" />
      <circle cx="180" cy="44" r="12" />
    </>
  ),
  general: (
    <>
      <path d="M40 150V84l60-44 60 44v66z" className="art-fill" />
      <path d="M40 150V84l60-44 60 44v66" />
      <path d="M84 150v-36h32v36M20 150h200" />
      <path d="M186 150l22-58" strokeWidth="5" />
      <path d="M194 84l28 11-5 13-28-11z" className="art-fill" />
      <path d="M194 84l28 11-5 13-28-11z" />
    </>
  ),
};

function artFor(trade: string) {
  const t = trade.toLowerCase();
  if (/paint|stain|decor/.test(t)) return "paint";
  if (/roof|gutter|siding/.test(t)) return "roof";
  if (/plumb|drain|hvac|heat/.test(t)) return "plumb";
  if (/electric/.test(t)) return "electric";
  if (/clean|maid|janitor|wash/.test(t)) return "clean";
  if (/landscap|lawn|garden|tree|snow/.test(t)) return "landscape";
  return "general";
}

/** A line drawing of the trade. Decorative: hidden from screen readers. */
export function TradeArt({ trade, className = "", light }: { trade: string; className?: string; light?: boolean }) {
  return (
    <svg viewBox="0 0 240 180" aria-hidden className={`trade-art ${light ? "trade-art-light" : ""} ${className}`} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
      {ART[artFor(trade)]}
    </svg>
  );
}
