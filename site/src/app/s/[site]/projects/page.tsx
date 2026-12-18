import type { Metadata } from "next";
import Link from "next/link";
import { CtaBand, PageHero, Reviews, Section } from "@/components/Sections";
import { WorkGallery } from "@/components/WorkGallery";
import { BeforeAfterSection, TradeArt } from "@/components/Extras";
import { getSite, photoUrl } from "@/lib/site";

export const revalidate = 60;
type Props = { params: Promise<{ site: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const s = await getSite((await params).site);
  return { title: "Our work", description: `Photos of recent ${s.business.trade.toLowerCase()} projects by ${s.business.name}.`, alternates: { canonical: "/projects" } };
}

/** "Our work": the company's past projects, always in the menu (with a friendly page before photos are added). */
export default async function OurWork({ params }: Props) {
  const s = await getSite((await params).site);
  const photos = s.photos ?? [];
  const trade = s.business.trade.toLowerCase();
  const serviceName = (slug: string | null) => s.content.services.find((x) => x.slug === slug)?.name;
  const areaName = (slug: string | null) => s.content.serviceAreas.find((a) => a.slug === slug)?.name;
  const items = photos.map((p) => ({
    ...p,
    src: photoUrl(p.id),
    alt: p.caption ?? `${serviceName(p.service) ?? s.business.trade} project by ${s.business.name}`,
    meta: [serviceName(p.service), areaName(p.area)].filter(Boolean).join(" · "),
  }));
  return (
    <>
      <PageHero eyebrow="Our work" title="Recent projects" intro={`A look at ${trade} work we've done for homeowners${s.content.primaryCity ? ` around ${s.content.primaryCity}` : ""}.`} />
      <BeforeAfterSection site={s} limit={12} />
      {items.length ? (
        <Section title={`${items.length} photo${items.length === 1 ? "" : "s"} of our work`} intro="Tap any photo to see it full size.">
          <WorkGallery photos={items} services={s.content.services.map((x) => ({ slug: x.slug, name: x.name }))} />
        </Section>
      ) : (
        <Section title="Photos are on the way" intro={`We're adding photos of recent ${trade} projects here. In the meantime, ${s.content.reviews.length ? "here's what customers say about working with us, or " : ""}ask us for examples of work like yours when we visit.`}>
          <div className="grid items-center gap-10 md:grid-cols-[1fr_320px]">
            <div className="flex flex-wrap gap-3">
              <Link href="/quote" className="btn-primary">Get a free quote</Link>
              <Link href="/services" className="btn-outline">See our services</Link>
            </div>
            <TradeArt trade={s.business.trade} className="hidden w-full md:block" />
          </div>
        </Section>
      )}
      {!items.length && s.content.reviews.length > 0 && (
        <Section eyebrow="Reviews" title="What customers say"><Reviews site={s} limit={6} /></Section>
      )}
      <CtaBand site={s} title={items.length ? "Want results like these?" : undefined} />
    </>
  );
}
