# 001 Icons come from the one set

**Blocking status:** TOUCHES-DS (`site/src/components/Icon.tsx`, the icon set). No owner decision.

## Problem
ST-1 (hard) and KR-11. The template's icon set is `site/src/components/Icon.tsx` (outline paths, `strokeWidth={1.6}`). Five icons are drawn inline instead, at stroke widths 1.8 and 2:

- `site/src/components/Lightbox.tsx`: four chevron `<svg>`s in the previous/next buttons (lines ~47, ~48, ~155, ~156), `strokeWidth={2}`, paths `m15 6-6 6 6 6` and `m9 6 6 6-6 6`.
- `site/src/components/ChatWidget.tsx:103` and `:141`: close cross, `strokeWidth={2}`, path `M6 6l12 12M18 6 6 18`.
- `site/src/components/ChatWidget.tsx:119`: chat bubble, `strokeWidth={1.8}`.
- `site/src/components/BeforeAfter.tsx:24`: two-way arrow on the slider handle, `strokeWidth={2}`.

## Target
Every one of these uses `<Icon name="…" className="…" />` at the set's 1.6 stroke.

## Repo conventions
Icons are added as entries in `PATHS` in `Icon.tsx` and used as `<Icon name="phone" className="h-4 w-4" />` (see `site/src/components/Sections.tsx`, the CTA band phone button).

## Steps
1. In `site/src/components/Icon.tsx`, add to `PATHS`:
   - `"chevron-left": "M15.75 19.5 8.25 12l7.5-7.5"`
   - `"chevron-right": "m8.25 4.5 7.5 7.5-7.5 7.5"`
   - `close: "M6 18 18 6M6 6l12 12"`
   - `"chevrons-h": "M8.25 7.5 3.75 12l4.5 4.5M15.75 7.5l4.5 4.5-4.5 4.5"`
   The existing `chat` entry covers the bubble.
2. In `Lightbox.tsx`, replace each inline chevron `<svg …>…</svg>` with `<Icon name="chevron-left" className="h-6 w-6" />` or `<Icon name="chevron-right" className="h-6 w-6" />`. Import `Icon` from `./Icon` if it is not imported yet.
3. In `ChatWidget.tsx`, replace both close `<svg>`s with `<Icon name="close" className="h-4 w-4" />` (line ~103) and `<Icon name="close" className="h-5 w-5" />` (line ~141). Replace the bubble `<svg>` at ~119 with `<Icon name="chat" className="h-5 w-5" />`.
4. In `BeforeAfter.tsx:24`, replace the `<svg>` with `<Icon name="chevrons-h" className="h-5 w-5" />`.

## Scope bounds
Do not touch the decorative SVGs: `Extras.tsx:214` (trade illustration) and `HomeLayouts.tsx:338` (wave divider). Do not change button sizes, aria-labels or handlers.

## Verification
- `grep -n "<svg" site/src/components/{Lightbox,ChatWidget,BeforeAfter}.tsx` returns nothing.
- Build passes. Open a project photo in the lightbox and the chat widget on the Arcus preview: the chevrons and cross match the stroke weight of the phone and pin icons next to them.
