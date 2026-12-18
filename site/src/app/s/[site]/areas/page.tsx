import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { CtaBand, PageHero, Section } from "@/components/Sections";
import { getSite } from "@/lib/site";

export const revalidate = 60;
type Props = { params: Promise<{ site: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const s = await getSite((await params).site);
  return { title: "Service areas", description: `${s.business.name} serves ${s.content.serviceAreas.map((a) => a.name).join(", ")}.`, alternates: { canonical: "/areas" } };
}

export default async function AreasPage({ params }: Props) {
  const s = await getSite((await params).site);
  if (!s.content.serviceAreas.length) notFound();
  const c = s.content;
  // What we can show for each area: photos tagged with it and reviews from it.
  const counts = (slug: string, name: string) => {
    const photos = (s.photos ?? []).filter((p) => p.area === slug).length;
    const reviews = c.reviews.filter((r) => r.city && name.toLowerCase().startsWith(r.city.toLowerCase())).length;
    return [photos ? `${photos} project photo${photos === 1 ? "" : "s"}` : "", reviews ? `${reviews} review${reviews === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ");
  };
  return (
    <>
      <PageHero eyebrow="Service areas" title={`Where ${s.business.name} works`} intro={`${c.primaryCity ? `Based in ${c.primaryCity}. ` : ""}Don't see your town? Call us: we may still be able to help.`} />
      <Section title="Cities and towns we serve">
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {c.serviceAreas.map((a) => {
            const extra = counts(a.slug, a.name);
            return (
              <li key={a.slug}>
                <Link href={`/areas/${a.slug}`} className="group flex h-full items-start gap-3 rounded-xl border border-line bg-white p-5 transition hover:-translate-y-0.5 hover:border-brand hover:shadow-lg hover:shadow-slate-900/5">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand"><Icon name="pin" className="h-5 w-5" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold group-hover:text-brand">{a.name}</span>
                    <span className="block text-sm text-muted">{extra || `${s.business.trade} in ${a.name}`}</span>
                  </span>
                  <Icon name="arrow" className="mt-1 h-4 w-4 text-muted transition group-hover:translate-x-0.5 group-hover:text-brand" />
                </Link>
              </li>
            );
          })}
        </ul>
      </Section>
      <CtaBand site={s} />
    </>
  );
}
