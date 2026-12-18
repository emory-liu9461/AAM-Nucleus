# 007 Border or shadow, not both

**Blocking status:** none.

## Problem
DEC-4, KR-5 (hard), detector E-3. Surfaces carry a hairline border and a wide soft shadow at once:
- `site/src/app/s/[site]/quote/page.tsx:25`: `rounded-2xl border border-line bg-white p-6 shadow-xl shadow-slate-900/5`
- `site/src/app/s/[site]/services/[service]/page.tsx:65`: `<aside className="h-fit rounded-2xl border border-line bg-white … shadow-xl …">`
- `site/src/app/s/[site]/areas/[area]/page.tsx:67`: same aside recipe
- `site/src/components/Sections.tsx:103` (classic hero form): `rounded-2xl border border-line bg-white p-6 text-ink shadow-xl …`
- `site/src/components/ChatWidget.tsx:101` (teaser bubble) and `:131` (chat panel): `border border-line … shadow-xl`

The in-page form cards sit in the page flow. They are not layers, so they keep the border (an input-group boundary) and lose the shadow. The chat teaser and panel are fixed layers above the page, so they keep the shadow and lose the border.

## Target
- quote page, service aside, area aside, classic hero form: remove `shadow-xl` and any `shadow-slate-900/…` / `shadow-black/…` from those class strings.
- `ChatWidget.tsx:101` and `:131`: remove `border border-line` from those class strings.

If plan 002 ran first, the shadow colour classes read `shadow-ink/…` / `shadow-night/…`; remove those instead.

## Steps
1. Edit the six class strings above exactly as described. Nothing else.

## Scope bounds
Do not touch the modern layout's floating cards (`HomeLayouts.tsx:706`, `:712`): they overlap the hero and are a real layer. Do not change radius or padding.

## Verification
The detector reports no E-3 in these files. On the Arcus service page the quote form reads as a bordered panel without a halo. The chat teaser floats with a shadow and no outline.
