# 006 Priorities: no card inside a card

**Blocking status:** none.

## Problem
DEC-3 and DEC-2 (hard). On the fresh home (Arcus, "What we stand for"), a tinted rounded box holds three white rounded cards. `site/src/components/HomeLayouts.tsx:438-447`:
```tsx
<div className="rounded-[2rem] bg-surface p-6 sm:p-8">
  …
  <ul className="mt-5 space-y-3">
    {priorities(s).map((p, i) => (
      <li key={i} className="flex gap-3 rounded-2xl bg-white p-4">
```
The inner items are not objects: they aren't clicked, dragged and have no state.

## Target
Keep the outer tinted box as the one container. Inner items lose their surface and are separated by space:
```tsx
      <li key={i} className="flex gap-3">
```
and the list spacing becomes `mt-5 space-y-5`.

## Repo conventions
The classic layout's `Priorities` (`site/src/components/Sections.tsx:48-58`) already does this: one bordered box, plain list items.

## Steps
1. In `HomeLayouts.tsx` at the `<ul className="mt-5 space-y-3">` inside the priorities box, change it to `mt-5 space-y-5`.
2. On the `<li>` directly below, change `className="flex gap-3 rounded-2xl bg-white p-4"` to `className="flex gap-3"`.

## Scope bounds
Only these two class strings. Do not touch the check icon or the text.

## Verification
The Arcus home page "What we stand for" shows one tinted box with three items separated by space. Build passes.
