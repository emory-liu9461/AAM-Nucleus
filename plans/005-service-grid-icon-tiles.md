# 005 Service grids without identical icon tiles

**Blocking status:** REQUIRES-APPROVAL. Choose route A or route B before Step 1. Not TOUCHES-DS: the grids are page sections, not shared tokens.

## Decision for the owner
Every business's services show as identical cards: an icon in a coloured circle, a heading and a line. The icon comes from `serviceIcon()` (`site/src/components/Sections.tsx:112`), which returns `brush` for almost every painting service, so on Arcus 5 of 6 tiles show the same brush.
- **Route A (recommended, smallest):** remove the icon tiles. The cards keep their heading, summary and link. Every site changes the same way, and nothing new is needed.
- **Route B:** where a business has a project photo tagged with that service (`photos[].service === slug`), show the photo at the top of the card instead of the icon, and show no icon when there is none. Each card then carries real information, but businesses with few photos get a mixed grid, and the page loads more images.

## Problem
DEC-8 (hard). Occurrences:
- `site/src/components/Sections.tsx:150-152` (`ServicesGrid`, used by the classic home, `/services`, area pages): `<span className="flex h-11 w-11 items-center justify-center rounded-lg bg-brand-soft text-brand"><Icon name={serviceIcon(s.name, site.business.trade)} className="h-6 w-6" /></span>`
- `site/src/components/HomeLayouts.tsx:348-349` (fresh home, Arcus): `<span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-white text-brand shadow-md …"><Icon name={serviceIcon(sv.name, b.trade)} className="h-7 w-7" /></span>`
- `site/src/components/HomeLayouts.tsx:~740` (modern home, bento): `<span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-brand shadow-sm"><Icon …/></span>`

## Steps (route A)
1. Delete the three `<span …><Icon name={serviceIcon(…)} … /></span>` elements listed above.
2. In each card, change the heading's top margin to `mt-0` (`ServicesGrid`: `mt-4` → `mt-0`; fresh: `mt-5` → `mt-0`; modern: `mt-4` → `mt-0`).
3. If `serviceIcon` is then unused anywhere (`grep -rn serviceIcon site/src`), leave it exported. It is a public helper, and the large decorative icon on the modern bento's first card (`HomeLayouts.tsx:~732`) still uses it.

## Steps (route B)
Write these as a new plan after approval: they need a photo lookup helper and image sizes, which this plan does not specify.

## Scope bounds
Do not change card links, summaries, grid columns or the bold and elegant layouts' service lists. They are not icon-tile grids.

## Verification
The Arcus home page and `/services` show the six services without icons. Heading levels are unchanged. Build passes.
